import { env } from '../../config/env.js';
import { esc } from '../mail/templates.js';
import type { MailMessage } from '../mail/mailer.js';
import { SeoModel } from '../seo/seo.model.js';
import type { EmailTemplate } from './form-settings.js';

export interface SubmissionLike {
  id: string;
  name: string;
  email: string;
  company: string;
  message: string;
  services: string[];
  createdAt: Date;
}

export interface SiteInfo {
  siteName: string;
  siteUrl: string;
}

export async function siteInfo(): Promise<SiteInfo> {
  const g = await SeoModel.findOne({ key: 'global' }).lean();
  const url = (g?.siteUrl || env.appUrl).replace(/\/+$/, '');
  return { siteName: g?.siteName || 'SaaSX', siteUrl: url };
}

export const SAMPLE_SUBMISSION: SubmissionLike = {
  id: 'sample',
  name: 'Alex Morgan',
  email: 'alex@example.com',
  company: 'Northwind Analytics',
  message: 'We have a B2B analytics dashboard that customers find hard to navigate. We’d like to simplify onboarding and redesign the main reporting views.',
  services: ['SaaS & Dashboard Design', 'UX Research & Audit'],
  createdAt: new Date(),
};

function values(s: SubmissionLike, site: SiteInfo): Record<string, string> {
  return {
    name: s.name,
    firstName: s.name.trim().split(/\s+/)[0] ?? s.name,
    email: s.email,
    company: s.company || '—',
    message: s.message,
    services: s.services.join(', ') || '—',
    submittedAt: s.createdAt.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
    siteName: site.siteName,
    siteUrl: site.siteUrl,
    adminUrl: `${env.appUrl}/admin/submissions?id=${s.id}`,
  };
}

/** Replace `{{key}}` with plain values (subjects, plain-text bodies, URLs). Unknown keys are left as-is. */
function fillText(template: string, v: Record<string, string>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => (k in v ? v[k] : m));
}

function detailsHtml(s: SubmissionLike): string {
  const rows: [string, string][] = [
    ['Name', s.name],
    ['Email', s.email],
    ['Company', s.company || '—'],
    ['Services', s.services.join(', ') || '—'],
    ['Message', s.message],
  ];
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:4px 0 20px;border:1px solid #e7e5dc;border-radius:12px;border-collapse:separate;overflow:hidden">${rows
    .map(
      ([k, val], i) =>
        `<tr><td style="padding:12px 16px;${i ? 'border-top:1px solid #efede4;' : ''}background:#faf9f4;width:110px;vertical-align:top;font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:#797873">${k}</td><td style="padding:12px 16px;${i ? 'border-top:1px solid #efede4;' : ''}font-size:14px;line-height:22px;color:#1a1a1a;white-space:pre-wrap">${esc(val)}</td></tr>`,
    )
    .join('')}</table>`;
}

function detailsText(s: SubmissionLike): string {
  return [`Name: ${s.name}`, `Email: ${s.email}`, `Company: ${s.company || '—'}`, `Services: ${s.services.join(', ') || '—'}`, `Message:\n${s.message}`].join('\n');
}

/** Body text → HTML: blank line = new paragraph, newline = line break, `{{details}}` = the details table. */
function bodyHtml(body: string, v: Record<string, string>, s: SubmissionLike): string {
  return body
    .split(/\n{2,}/)
    .map((block) => {
      if (block.trim() === '{{details}}') return detailsHtml(s);
      const html = esc(block.trim())
        .replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => (k === 'details' ? '' : k in v ? esc(v[k]) : m))
        .replace(/\n/g, '<br>');
      return html ? `<p style="margin:0 0 16px;font-size:15px;line-height:24px;color:#3f3f3a">${html}</p>` : '';
    })
    .join('');
}

/** Site-branded email (cream page, lime accent) for form notifications, auto-replies and admin replies. */
export function brandedLayout(o: { site: SiteInfo; heading: string; html: string; cta?: { label: string; url: string } | null; preheader?: string }): string {
  const button =
    o.cta && o.cta.label && /^https?:\/\//.test(o.cta.url)
      ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:8px 0 8px"><tr><td style="background:#b4d32f;border-radius:8px">
          <a href="${esc(o.cta.url)}" style="display:inline-block;padding:13px 24px;font-size:15px;font-weight:600;color:#1a1a1a;text-decoration:none">${esc(o.cta.label)} &rarr;</a>
        </td></tr></table>`
      : '';
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#eeede5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif">
  ${o.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(o.preheader)}</div>` : ''}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#eeede5;padding:32px 16px"><tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px">
      <tr><td style="padding:0 4px 16px">
        <span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#b4d32f;margin-right:8px"></span>
        <span style="font-size:17px;font-weight:700;letter-spacing:-.01em;color:#1a1a1a">${esc(o.site.siteName)}</span>
      </td></tr>
      <tr><td style="background:#ffffff;border-radius:16px;padding:36px 32px">
        <h1 style="margin:0 0 20px;font-size:24px;line-height:32px;letter-spacing:-.02em;color:#1a1a1a">${esc(o.heading)}</h1>
        ${o.html}${button}
      </td></tr>
      <tr><td style="padding:20px 4px 0;font-size:12px;line-height:18px;color:#8b8a83">
        &copy; ${new Date().getFullYear()} ${esc(o.site.siteName)} · <a href="${esc(o.site.siteUrl)}" style="color:#8b8a83">${esc(o.site.siteUrl.replace(/^https?:\/\//, ''))}</a>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}

/** Renders an admin-edited template for one submission. */
export function renderTemplate(t: EmailTemplate, s: SubmissionLike, site: SiteInfo): { subject: string; html: string; text: string } {
  const v = values(s, site);
  const subject = fillText(t.subject, v).replace(/[\r\n]+/g, ' ').slice(0, 250);
  const heading = fillText(t.heading, v);
  const ctaUrl = fillText(t.ctaUrl, v);
  const cta = t.ctaLabel && ctaUrl ? { label: fillText(t.ctaLabel, v), url: ctaUrl } : null;
  const html = brandedLayout({ site, heading, html: bodyHtml(t.body, v, s), cta, preheader: subject });
  const text = [heading, fillText(t.body.replace(/\{\{\s*details\s*\}\}/g, detailsText(s)), v), cta ? `${cta.label}: ${cta.url}` : ''].filter(Boolean).join('\n\n');
  return { subject, html, text };
}

/** An admin's reply from the Submissions screen. */
export function replyEmail(o: { to: string; subject: string; message: string; site: SiteInfo; quote?: { at: Date; text: string } }): MailMessage {
  const paragraphs = o.message
    .split(/\n{2,}/)
    .map((b) => `<p style="margin:0 0 16px;font-size:15px;line-height:24px;color:#3f3f3a">${esc(b.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('');
  const quote = o.quote
    ? `<div style="margin-top:24px;padding:12px 16px;border-left:3px solid #b4d32f;background:#faf9f4;font-size:13px;line-height:20px;color:#797873"><strong style="color:#3f3f3a">On ${esc(o.quote.at.toLocaleDateString('en-US', { dateStyle: 'medium' }))} you wrote:</strong><br>${esc(o.quote.text.slice(0, 1200)).replace(/\n/g, '<br>')}</div>`
    : '';
  return {
    to: o.to,
    subject: o.subject,
    html: brandedLayout({ site: o.site, heading: o.subject, html: paragraphs + quote, preheader: o.message.slice(0, 120) }),
    text: o.message + (o.quote ? `\n\n---\nOn ${o.quote.at.toDateString()} you wrote:\n${o.quote.text}` : ''),
  };
}
