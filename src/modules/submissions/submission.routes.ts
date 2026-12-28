import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import { ApiError } from '../../utils/ApiError.js';
import { validate } from '../../utils/validate.js';
import { isMailConfigured, sendMail, trySendMail } from '../mail/mailer.js';
import { encryptSecret, putSetting } from '../settings/setting.model.js';
import { deliver, sendWebhook, webhookPayload, type DeliveryTarget } from './delivery.js';
import { renderTemplate, replyEmail, SAMPLE_SUBMISSION, siteInfo } from './form-mail.js';
import {
  DEFAULT_TEMPLATES,
  FORMS_SETTING,
  loadFormSettings,
  loadFormsStatus,
  newWebhookId,
  PLACEHOLDERS,
  recordDeliveries,
  recordTeamTest,
  webhookSecret,
  type FormSettings,
  type WebhookConfig,
} from './form-settings.js';
import { SUBMISSION_STATUSES, SubmissionModel, type SubmissionRecord } from './submission.model.js';

const str = (max: number) => z.string().trim().max(max);
const emailList = z.array(z.string().trim().toLowerCase().email('Enter valid email addresses')).max(20);

// ───────── Public: the website contact form ─────────

const submitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { message: 'Too many submissions. Please try again in a few minutes.' } },
});

const submitBody = z.object({
  form: z.enum(['contact']).default('contact'),
  name: str(120).min(1, 'Please enter your name'),
  email: z.string().trim().toLowerCase().email('Please enter a valid email').max(200),
  company: str(160).default(''),
  message: str(5000).min(1, 'Please tell us about your challenge'),
  services: z.array(str(80)).max(20).default([]),
  pageUrl: str(500).default(''),
  /** Honeypot: hidden from people, filled in by bots. */
  website: z.string().max(500).optional(),
});

export const publicSubmissionRouter = Router();

publicSubmissionRouter.post('/', submitLimiter, async (req, res) => {
  const body = validate(submitBody, req.body);
  const spam = Boolean(body.website?.trim());
  const doc = await SubmissionModel.create({
    form: body.form,
    name: body.name,
    email: body.email,
    company: body.company,
    message: body.message,
    services: body.services,
    status: spam ? 'spam' : 'new',
    meta: {
      ip: req.ip ?? '',
      userAgent: String(req.headers['user-agent'] ?? '').slice(0, 400),
      referrer: String(req.headers.referer ?? '').slice(0, 500),
      pageUrl: body.pageUrl,
    },
  });
  // Notifications go out after responding, so the visitor isn't kept waiting on SMTP / webhooks.
  if (!spam) setImmediate(() => void deliver(String(doc._id)));
  res.status(201).json({ ok: true, id: String(doc._id) });
});

// ───────── Admin (behind requirePermission('submissions')) ─────────

export const submissionRouter = Router();

function serialize(s: SubmissionRecord) {
  return {
    id: String(s._id),
    form: s.form,
    name: s.name,
    email: s.email,
    company: s.company ?? '',
    message: s.message ?? '',
    services: s.services ?? [],
    meta: s.meta ?? {},
    status: s.status,
    starred: Boolean(s.starred),
    notes: s.notes ?? '',
    readAt: s.readAt ?? null,
    replies: (s.replies ?? []).map((r) => ({
      id: String((r as { _id?: unknown })._id ?? ''),
      subject: r.subject,
      message: r.message,
      sentByName: r.sentByName ?? '',
      emailed: Boolean(r.emailed),
      error: r.error ?? '',
      createdAt: (r as { createdAt?: Date }).createdAt ?? null,
    })),
    deliveries: s.deliveries,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

async function serializeSettings(s: Awaited<ReturnType<typeof loadFormSettings>>) {
  const status = await loadFormsStatus();
  return {
    notifications: s.notifications,
    autoReply: s.autoReply,
    templates: s.templates,
    webhooks: s.webhooks.map(({ secretEncrypted, ...w }) => ({ ...w, hasSecret: Boolean(webhookSecret({ ...w, secretEncrypted })), lastDelivery: status.webhooks?.[w.id] ?? null })),
    lastTeamTest: status.teamTest ?? null,
    /** What a webhook receives, built by the same code that sends it. */
    samplePayload: webhookPayload(SAMPLE_SUBMISSION),
    updatedAt: s.updatedAt ?? null,
    placeholders: PLACEHOLDERS,
    defaults: DEFAULT_TEMPLATES,
  };
}

const listQuery = z.object({
  status: z.enum([...SUBMISSION_STATUSES, 'all', 'inbox', 'starred']).default('inbox'),
  q: str(120).default(''),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

function filterFor(status: string, q: string) {
  const filter: Record<string, unknown> = {};
  if (status === 'inbox') filter.status = { $in: ['new', 'read', 'replied'] };
  else if (status === 'starred') filter.starred = true;
  else if (status !== 'all') filter.status = status;
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: rx }, { email: rx }, { company: rx }, { message: rx }];
  }
  return filter;
}

submissionRouter.get('/', async (req, res) => {
  const { status, q, page, limit } = validate(listQuery, req.query);
  const filter = filterFor(status, q);
  const [items, total, counts, starred] = await Promise.all([
    SubmissionModel.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean<SubmissionRecord[]>(),
    SubmissionModel.countDocuments(filter),
    SubmissionModel.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    SubmissionModel.countDocuments({ starred: true }),
  ]);
  const byStatus = Object.fromEntries(SUBMISSION_STATUSES.map((st) => [st, counts.find((c) => c._id === st)?.n ?? 0]));
  res.json({
    items: items.map(serialize),
    page,
    limit,
    total,
    pages: Math.max(1, Math.ceil(total / limit)),
    counts: { ...byStatus, inbox: byStatus.new + byStatus.read + byStatus.replied, starred, all: Object.values(byStatus).reduce((a, b) => a + b, 0) },
    mailConfigured: await isMailConfigured(),
  });
});

submissionRouter.get('/stats', async (_req, res) => {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const [unread, last30, daily] = await Promise.all([
    SubmissionModel.countDocuments({ status: 'new' }),
    SubmissionModel.countDocuments({ createdAt: { $gte: since }, status: { $ne: 'spam' } }),
    SubmissionModel.aggregate<{ _id: string; n: number }>([
      { $match: { createdAt: { $gte: since }, status: { $ne: 'spam' } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, n: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
  ]);
  res.json({ unread, last30, daily: daily.map((d) => ({ date: d._id, count: d.n })) });
});

function csvCell(v: unknown): string {
  let s = Array.isArray(v) ? v.join('; ') : v instanceof Date ? v.toISOString() : String(v ?? '');
  // Neutralise spreadsheet formulas.
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

submissionRouter.get('/export.csv', async (req, res) => {
  const { status, q } = validate(listQuery.pick({ status: true, q: true }), req.query);
  const rows = await SubmissionModel.find(filterFor(status, q)).sort({ createdAt: -1 }).limit(10_000).lean<SubmissionRecord[]>();
  const header = ['Date', 'Status', 'Name', 'Email', 'Company', 'Services', 'Message', 'Page'];
  const lines = rows.map((r) => [r.createdAt, r.status, r.name, r.email, r.company, r.services, r.message, r.meta?.pageUrl].map(csvCell).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="submissions-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(`﻿${[header.map(csvCell).join(','), ...lines].join('\r\n')}`);
});

// ───────── Settings: recipients, auto-reply, templates, webhooks ─────────

const templateBody = z.object({
  subject: str(250).min(1, 'Subject is required'),
  heading: str(200),
  body: str(10_000).min(1, 'Email body is required'),
  ctaLabel: str(60),
  ctaUrl: str(600),
});

const webhookBody = z.object({
  id: z.string().max(64).optional(),
  name: str(80).min(1, 'Give each webhook a name'),
  url: z.string().trim().url('Webhook URL must be a full URL (https://…)').max(600),
  enabled: z.boolean(),
  /** Omit to keep the saved secret, '' to remove it. */
  secret: z.string().max(200).optional(),
});

/** Send only the part that changed: each Settings tab saves its own, the rest is kept. */
const settingsBody = z.object({
  notifications: z.object({ enabled: z.boolean(), to: emailList, cc: emailList, bcc: emailList }).partial().optional(),
  autoReply: z.object({ enabled: z.boolean() }).optional(),
  templates: z.object({ admin: templateBody, customer: templateBody }).partial().optional(),
  webhooks: z.array(webhookBody).max(10).optional(),
});

submissionRouter.get('/settings', async (_req, res) => {
  res.json({ item: await serializeSettings(await loadFormSettings()), mailConfigured: await isMailConfigured() });
});

submissionRouter.put('/settings', async (req, res) => {
  const body = validate(settingsBody, req.body);
  const { updatedAt: _updatedAt, ...existing } = await loadFormSettings();
  void _updatedAt;
  const notifications = { ...existing.notifications, ...body.notifications };
  if (body.notifications && notifications.enabled && !notifications.to.length) throw ApiError.badRequest('Add at least one recipient, or turn team notifications off');
  const webhooks: WebhookConfig[] | undefined = body.webhooks?.map((w) => {
    const prev = existing.webhooks.find((p) => p.id === w.id);
    const secretEncrypted = w.secret === undefined ? prev?.secretEncrypted : w.secret ? encryptSecret(w.secret) : undefined;
    return { id: prev?.id ?? newWebhookId(), name: w.name, url: w.url, enabled: w.enabled, secretEncrypted };
  });
  const next: FormSettings = {
    notifications,
    autoReply: body.autoReply ?? existing.autoReply,
    templates: { ...existing.templates, ...body.templates },
    webhooks: webhooks ?? existing.webhooks,
  };
  await putSetting(FORMS_SETTING, next, req.admin?._id);
  res.json({ item: await serializeSettings({ ...next, updatedAt: new Date() }) });
});

/** Sends the saved team email to the saved recipients, with sample data. */
submissionRouter.post('/settings/test-team', async (_req, res) => {
  const { notifications: n, templates } = await loadFormSettings();
  if (!n.to.length) throw ApiError.badRequest('Add and save at least one recipient first');
  const r = renderTemplate(templates.admin, SAMPLE_SUBMISSION, await siteInfo());
  try {
    await sendMail({ to: n.to, cc: n.cc, bcc: n.bcc, ...r, subject: `[Test] ${r.subject}` });
  } catch (err) {
    await recordTeamTest(false, (err as Error).message);
    throw err;
  }
  await recordTeamTest(true);
  res.json({ ok: true, to: [...n.to, ...n.cc, ...n.bcc] });
});

submissionRouter.post('/settings/preview', async (req, res) => {
  const { template } = validate(z.object({ template: templateBody }), req.body);
  const r = renderTemplate(template, SAMPLE_SUBMISSION, await siteInfo());
  res.json({ subject: r.subject, html: r.html });
});

submissionRouter.post('/settings/test-email', async (req, res) => {
  const { template, to } = validate(z.object({ template: templateBody, to: z.string().trim().toLowerCase().email().optional() }), req.body);
  const r = renderTemplate(template, SAMPLE_SUBMISSION, await siteInfo());
  const recipient = to ?? req.admin!.email;
  await sendMail({ to: recipient, ...r, subject: `[Test] ${r.subject}` });
  res.json({ ok: true, to: recipient });
});

submissionRouter.post('/settings/test-webhook', async (req, res) => {
  const body = validate(z.object({ id: z.string().optional(), url: z.string().trim().url('Enter a full webhook URL').max(600), name: str(80).default('Test'), secret: z.string().max(200).optional() }), req.body);
  const saved = body.id ? (await loadFormSettings()).webhooks.find((w) => w.id === body.id) : undefined;
  const secret = body.secret === undefined ? (saved ? webhookSecret(saved) : null) : body.secret || null;
  const payload = webhookPayload({ ...SAMPLE_SUBMISSION, id: 'test' }, 'submission.test');
  const result = await sendWebhook({ id: saved?.id ?? 'test', name: body.name, url: body.url, secret }, payload);
  if (saved) await recordDeliveries([result], true);
  res.json({ result });
});

// ───────── One submission ─────────

async function findOr404(id: string) {
  if (!isValidObjectId(id)) throw ApiError.notFound('Submission not found');
  const doc = await SubmissionModel.findById(id);
  if (!doc) throw ApiError.notFound('Submission not found');
  return doc;
}

submissionRouter.get('/:id', async (req, res) => {
  const doc = await findOr404(req.params.id as string);
  if (doc.status === 'new') {
    doc.status = 'read';
    doc.readAt = new Date();
    await doc.save();
  }
  res.json({ item: serialize(doc.toObject() as SubmissionRecord) });
});

submissionRouter.patch('/:id', async (req, res) => {
  const body = validate(z.object({ status: z.enum(SUBMISSION_STATUSES).optional(), starred: z.boolean().optional(), notes: str(5000).optional() }), req.body);
  const doc = await findOr404(req.params.id as string);
  Object.assign(doc, body);
  if (body.status && body.status !== 'new' && !doc.readAt) doc.readAt = new Date();
  await doc.save();
  res.json({ item: serialize(doc.toObject() as SubmissionRecord) });
});

submissionRouter.delete('/:id', async (req, res) => {
  const doc = await findOr404(req.params.id as string);
  await doc.deleteOne();
  res.json({ ok: true });
});

submissionRouter.post('/bulk', async (req, res) => {
  const body = validate(
    z.object({ action: z.enum(['status', 'delete', 'star', 'unstar']), ids: z.array(z.string().refine(isValidObjectId)).min(1).max(500), status: z.enum(SUBMISSION_STATUSES).optional() }),
    req.body,
  );
  const where = { _id: { $in: body.ids } };
  if (body.action === 'delete') {
    const r = await SubmissionModel.deleteMany(where);
    res.json({ count: r.deletedCount });
    return;
  }
  if (body.action === 'status' && !body.status) throw ApiError.badRequest('Choose a status');
  const set = body.action === 'status' ? { status: body.status } : { starred: body.action === 'star' };
  const r = await SubmissionModel.updateMany(where, { $set: set });
  res.json({ count: r.modifiedCount });
});

submissionRouter.post('/:id/reply', async (req, res) => {
  const body = validate(z.object({ subject: str(250).min(1, 'Add a subject'), message: str(20_000).min(1, 'Write a message'), includeOriginal: z.boolean().default(true) }), req.body);
  const doc = await findOr404(req.params.id as string);
  const mail = replyEmail({
    to: doc.email,
    subject: body.subject,
    message: body.message,
    site: await siteInfo(),
    quote: body.includeOriginal ? { at: doc.createdAt, text: doc.message ?? '' } : undefined,
  });
  const sent = await trySendMail(mail);
  doc.replies.push({ subject: body.subject, message: body.message, sentBy: req.admin?._id, sentByName: req.admin?.name, emailed: sent.sent, error: sent.error ?? '' });
  if (sent.sent) doc.status = 'replied';
  await doc.save();
  if (!sent.sent) throw ApiError.badRequest(sent.error ?? 'The reply could not be emailed', { item: serialize(doc.toObject() as SubmissionRecord) });
  res.json({ item: serialize(doc.toObject() as SubmissionRecord) });
});

submissionRouter.post('/:id/resend', async (req, res) => {
  const { targets } = validate(z.object({ targets: z.array(z.enum(['admin', 'customer', 'webhooks'])).min(1) }), req.body);
  const doc = await findOr404(req.params.id as string);
  await deliver(String(doc._id), targets as DeliveryTarget[]);
  const fresh = await SubmissionModel.findById(doc._id).lean<SubmissionRecord>();
  res.json({ item: serialize(fresh!) });
});
