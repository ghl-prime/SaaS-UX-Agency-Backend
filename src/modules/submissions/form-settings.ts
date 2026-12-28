import crypto from 'node:crypto';
import { decryptSecret, getSetting, patchSetting } from '../settings/setting.model.js';

export const FORMS_SETTING = 'forms';

export interface EmailTemplate {
  subject: string;
  heading: string;
  body: string;
  ctaLabel: string;
  ctaUrl: string;
}

export interface WebhookConfig {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  /** HMAC-SHA256 signing secret, stored encrypted. */
  secretEncrypted?: string;
}

export interface FormSettings {
  notifications: { enabled: boolean; to: string[]; cc: string[]; bcc: string[] };
  autoReply: { enabled: boolean };
  templates: { admin: EmailTemplate; customer: EmailTemplate };
  webhooks: WebhookConfig[];
}

/** Placeholders an admin can use in subjects, headings, bodies and button links. */
export const PLACEHOLDERS = [
  { key: 'name', description: 'Full name' },
  { key: 'firstName', description: 'First name' },
  { key: 'email', description: 'Email address' },
  { key: 'company', description: 'Company or product' },
  { key: 'message', description: 'Their message' },
  { key: 'services', description: 'Services they picked' },
  { key: 'submittedAt', description: 'Date and time sent' },
  { key: 'details', description: 'Table of every field (body only)' },
  { key: 'siteName', description: 'Website name' },
  { key: 'siteUrl', description: 'Website address' },
  { key: 'adminUrl', description: 'Link to the submission in the admin' },
] as const;

export const DEFAULT_TEMPLATES: FormSettings['templates'] = {
  admin: {
    subject: 'New enquiry from {{name}} — {{company}}',
    heading: 'New project enquiry',
    body: '{{name}} just sent a project brief through the {{siteName}} contact form.\n\n{{details}}\n\nReply to this email to answer {{firstName}} directly.',
    ctaLabel: 'Open in admin',
    ctaUrl: '{{adminUrl}}',
  },
  customer: {
    subject: 'Thanks for reaching out, {{firstName}}',
    heading: 'We’ve got your message',
    body: 'Hi {{firstName}},\n\nThanks for telling us about {{company}}. We’ve received your details and will review your challenge shortly — expect a reply within one to two business days.\n\nHere’s a copy of what you sent:\n\n{{details}}\n\nWant to move faster? Pick a time for a first conversation.',
    ctaLabel: 'Book a Schedule',
    ctaUrl: '{{siteUrl}}/book',
  },
};

export const DEFAULT_FORM_SETTINGS: FormSettings = {
  notifications: { enabled: true, to: [], cc: [], bcc: [] },
  autoReply: { enabled: true },
  templates: DEFAULT_TEMPLATES,
  webhooks: [],
};

export async function loadFormSettings(): Promise<FormSettings & { updatedAt?: Date }> {
  const s = await getSetting<Partial<FormSettings>>(FORMS_SETTING);
  return {
    notifications: { ...DEFAULT_FORM_SETTINGS.notifications, ...s?.notifications },
    autoReply: { ...DEFAULT_FORM_SETTINGS.autoReply, ...s?.autoReply },
    templates: {
      admin: { ...DEFAULT_TEMPLATES.admin, ...s?.templates?.admin },
      customer: { ...DEFAULT_TEMPLATES.customer, ...s?.templates?.customer },
    },
    webhooks: s?.webhooks ?? [],
    updatedAt: s?.updatedAt,
  };
}

export function webhookSecret(w: WebhookConfig): string | null {
  return decryptSecret(w.secretEncrypted);
}

export function newWebhookId(): string {
  return crypto.randomUUID();
}

// ───────── Last results, shown in Settings ─────────

/** Kept apart from the settings themselves, so saving a form never wipes them. */
const FORMS_STATUS = 'formsStatus';

export interface LastDelivery {
  at: Date;
  ok: boolean;
  statusCode?: number;
  error: string;
  /** true = "Send test", false = a real submission. */
  test: boolean;
}

export interface FormsStatus {
  teamTest?: { at: Date; ok: boolean; error: string };
  webhooks?: Record<string, LastDelivery>;
}

export async function loadFormsStatus(): Promise<FormsStatus> {
  return (await getSetting<FormsStatus>(FORMS_STATUS)) ?? {};
}

export const recordTeamTest = (ok: boolean, error = '') => patchSetting(FORMS_STATUS, { teamTest: { at: new Date(), ok, error } });

/** Never throws: a delivery must not fail because its log line could not be saved. */
export async function recordDeliveries(results: { webhookId: string; ok: boolean; statusCode?: number; error: string; at: Date }[], test: boolean) {
  const safe = results.filter((r) => /^[\w-]{1,64}$/.test(r.webhookId));
  if (!safe.length) return;
  await patchSetting(
    FORMS_STATUS,
    Object.fromEntries(safe.map((r) => [`webhooks.${r.webhookId}`, { at: r.at, ok: r.ok, ...(r.statusCode ? { statusCode: r.statusCode } : {}), error: r.error, test } satisfies LastDelivery])),
  ).catch((err) => console.error('[submissions] could not save webhook status', err));
}
