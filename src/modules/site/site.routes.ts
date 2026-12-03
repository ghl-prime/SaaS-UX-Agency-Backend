import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../utils/validate.js';
import { getSetting, putSetting } from '../settings/setting.model.js';

export const SITE_SETTING = 'site';

export const SOCIAL_PLATFORMS = ['linkedin', 'x', 'facebook', 'instagram', 'youtube', 'pinterest', 'behance', 'dribbble', 'github', 'website'] as const;

export interface SocialLink {
  id: string;
  platform: (typeof SOCIAL_PLATFORMS)[number];
  label: string;
  url: string;
  enabled: boolean;
}

export interface SiteSettings {
  brand: { logo: string; logoAlt: string };
  footer: { heading: string; description: string; copyright: string; creditPrefix: string };
  credit: { label: string; url: string; logo: string; showBadge: boolean };
  social: SocialLink[];
}

/** What the website shipped with. Empty logo fields mean "use the image set in Page Images". */
export const DEFAULT_SITE: SiteSettings = {
  brand: { logo: '', logoAlt: 'SaaSX — Design meets business' },
  footer: {
    heading: 'Complex products. Clear experiences.',
    description: 'We design intuitive digital products, clear interfaces, and consistent user journeys that help people get more from the products they use.',
    copyright: 'Copyright © {year} SaaSX',
    creditPrefix: 'Another Concern By',
  },
  credit: { label: 'Octopi Digital LLC', url: '', logo: '', showBadge: true },
  social: [
    { id: 'linkedin', platform: 'linkedin', label: 'LinkedIn', url: 'https://www.linkedin.com', enabled: true },
    { id: 'pinterest', platform: 'pinterest', label: 'Pinterest', url: 'https://www.pinterest.com', enabled: true },
    { id: 'behance', platform: 'behance', label: 'Behance', url: 'https://www.behance.net', enabled: true },
    { id: 'dribbble', platform: 'dribbble', label: 'Dribbble', url: 'https://dribbble.com', enabled: true },
    { id: 'github', platform: 'github', label: 'GitHub', url: 'https://github.com', enabled: true },
  ],
};

export async function loadSite(): Promise<SiteSettings & { updatedAt: Date | null }> {
  const s = await getSetting<Partial<SiteSettings>>(SITE_SETTING);
  return {
    brand: { ...DEFAULT_SITE.brand, ...s?.brand },
    footer: { ...DEFAULT_SITE.footer, ...s?.footer },
    credit: { ...DEFAULT_SITE.credit, ...s?.credit },
    social: s?.social ?? DEFAULT_SITE.social,
    updatedAt: s?.updatedAt ?? null,
  };
}

const str = (max: number) => z.string().trim().max(max);
const optionalUrl = z.union([z.string().trim().url('Links must be full URLs (https://…)').max(600), z.literal('')]);
/** Image fields hold a media library URL (/uploads/…), which next/image can serve. */
const imageUrl = z.union([z.string().trim().regex(/^\/uploads\//, 'Pick an image from the media library').max(600), z.literal('')]);

const body = z.object({
  brand: z.object({ logo: imageUrl, logoAlt: str(160) }),
  footer: z.object({ heading: str(200), description: str(600), copyright: str(200), creditPrefix: str(80) }),
  credit: z.object({ label: str(120), url: optionalUrl, logo: imageUrl, showBadge: z.boolean() }),
  social: z
    .array(
      z.object({
        id: z.string().max(64).optional(),
        platform: z.enum(SOCIAL_PLATFORMS),
        label: str(60).min(1, 'Each social link needs a label'),
        url: z.string().trim().url('Social links must be full URLs (https://…)').max(600),
        enabled: z.boolean(),
      }),
    )
    .max(15),
});

/** Admin (behind requirePermission('site')). */
export const siteRouter = Router();

siteRouter.get('/', async (_req, res) => {
  res.json({ item: await loadSite(), platforms: SOCIAL_PLATFORMS, defaults: DEFAULT_SITE });
});

siteRouter.put('/', async (req, res) => {
  const b = validate(body, req.body);
  const next: SiteSettings = { ...b, social: b.social.map((s) => ({ ...s, id: s.id || crypto.randomUUID() })) };
  await putSetting(SITE_SETTING, next, req.admin?._id);
  res.json({ item: { ...next, updatedAt: new Date() } });
});

/** Public, read-only: footer, social links and brand overrides for the website. */
export const publicSiteRouter = Router();

publicSiteRouter.get('/', async (_req, res) => {
  res.set('Cache-Control', 'public, max-age=0, must-revalidate');
  const s = await loadSite();
  res.json({ ...s, social: s.social.filter((l) => l.enabled) });
});
