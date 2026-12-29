import crypto from 'node:crypto';
import { trySendMail } from '../mail/mailer.js';
import { siteInfo, renderTemplate, type SubmissionLike } from './form-mail.js';
import { loadFormSettings, recordDeliveries, webhookSecret, type FormSettings, type WebhookConfig } from './form-settings.js';
import { SubmissionModel, type SubmissionRecord } from './submission.model.js';

export interface WebhookResult {
  webhookId: string;
  name: string;
  url: string;
  ok: boolean;
  statusCode?: number;
  error: string;
  durationMs: number;
  at: Date;
}

export function toLike(s: Pick<SubmissionRecord, '_id' | 'name' | 'email' | 'company' | 'message' | 'services' | 'createdAt'>): SubmissionLike {
  return { id: String(s._id), name: s.name, email: s.email, company: s.company ?? '', message: s.message ?? '', services: s.services ?? [], createdAt: s.createdAt };
}

export function webhookPayload(s: SubmissionRecord | (SubmissionLike & { form?: string; pageUrl?: string }), event = 'submission.created') {
  const like = '_id' in s ? toLike(s as SubmissionRecord) : (s as SubmissionLike);
  const rec = s as Partial<SubmissionRecord>;
  return {
    event,
    id: like.id,
    createdAt: like.createdAt.toISOString(),
    data: {
      form: rec.form ?? 'contact',
      name: like.name,
      email: like.email,
      company: like.company,
      message: like.message,
      services: like.services,
      pageUrl: rec.meta?.pageUrl ?? '',
    },
  };
}

/** POSTs JSON to one webhook, signed with `X-SaaSX-Signature: sha256=<hmac>` when it has a secret. */
export async function sendWebhook(w: Pick<WebhookConfig, 'id' | 'name' | 'url'> & { secret?: string | null }, payload: unknown): Promise<WebhookResult> {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'SaaSX-Webhooks/1.0',
    'X-SaaSX-Event': (payload as { event?: string }).event ?? 'submission.created',
    'X-SaaSX-Delivery': crypto.randomUUID(),
  };
  if (w.secret) headers['X-SaaSX-Signature'] = `sha256=${crypto.createHmac('sha256', w.secret).update(body).digest('hex')}`;

  const started = Date.now();
  try {
    const res = await fetch(w.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(10_000), redirect: 'follow' });
    return { webhookId: w.id, name: w.name, url: w.url, ok: res.ok, statusCode: res.status, error: res.ok ? '' : `HTTP ${res.status} ${res.statusText}`.trim(), durationMs: Date.now() - started, at: new Date() };
  } catch (err) {
    const e = err as Error & { cause?: { code?: string; message?: string } };
    const code = e.cause?.code;
    const error =
      e.name === 'TimeoutError'
        ? 'Timed out after 10 seconds'
        : code === 'ECONNREFUSED'
          ? 'Connection refused — nothing is listening at that address'
          : code === 'ENOTFOUND'
            ? 'Host not found — check the domain in the URL'
            : code === 'CERT_HAS_EXPIRED' || code?.startsWith('ERR_TLS') || code?.includes('CERT')
              ? `TLS/certificate problem (${code})`
              : e.cause?.message || e.message || 'Request failed';
    return { webhookId: w.id, name: w.name, url: w.url, ok: false, error, durationMs: Date.now() - started, at: new Date() };
  }
}

async function runWebhooks(settings: FormSettings, s: SubmissionRecord): Promise<WebhookResult[]> {
  const payload = webhookPayload(s);
  return Promise.all(settings.webhooks.filter((w) => w.enabled && w.url).map((w) => sendWebhook({ ...w, secret: webhookSecret(w) }, payload)));
}

async function sendAdminEmail(settings: FormSettings, s: SubmissionRecord) {
  const { to, cc, bcc, enabled } = settings.notifications;
  if (!enabled || !to.length) return { status: 'skipped' as const, error: enabled ? 'No recipients set' : 'Notifications are off', at: new Date() };
  const r = renderTemplate(settings.templates.admin, toLike(s), await siteInfo());
  const sent = await trySendMail({ to, cc, bcc, replyTo: s.email, ...r });
  return { status: sent.sent ? ('sent' as const) : ('failed' as const), error: sent.error ?? '', at: new Date() };
}

async function sendAutoReply(settings: FormSettings, s: SubmissionRecord) {
  if (!settings.autoReply.enabled) return { status: 'skipped' as const, error: 'Auto-reply is off', at: new Date() };
  const r = renderTemplate(settings.templates.customer, toLike(s), await siteInfo());
  const replyTo = settings.notifications.to[0];
  const sent = await trySendMail({ to: s.email, replyTo, ...r });
  return { status: sent.sent ? ('sent' as const) : ('failed' as const), error: sent.error ?? '', at: new Date() };
}

export type DeliveryTarget = 'admin' | 'customer' | 'webhooks';

/** Sends the notifications for a submission and records the outcome on it. Never throws. */
export async function deliver(id: string, targets: DeliveryTarget[] = ['admin', 'customer', 'webhooks']): Promise<void> {
  try {
    const s = await SubmissionModel.findById(id).lean<SubmissionRecord>();
    if (!s) return;
    const settings = await loadFormSettings();
    const [admin, customer, hooks] = await Promise.all([
      targets.includes('admin') ? sendAdminEmail(settings, s) : null,
      targets.includes('customer') ? sendAutoReply(settings, s) : null,
      targets.includes('webhooks') ? runWebhooks(settings, s) : null,
    ]);
    const set: Record<string, unknown> = {};
    if (admin) set['deliveries.adminEmail'] = admin;
    if (customer) set['deliveries.autoReply'] = customer;
    if (hooks) set['deliveries.webhooks'] = hooks;
    if (hooks) await recordDeliveries(hooks, false);
    await SubmissionModel.updateOne({ _id: id }, { $set: set });
  } catch (err) {
    console.error('[submissions] delivery failed', err);
  }
}
