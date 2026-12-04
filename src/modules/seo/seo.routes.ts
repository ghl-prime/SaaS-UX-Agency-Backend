import { Router } from 'express';
import { z } from 'zod';
import { ApiError } from '../../utils/ApiError.js';
import { validate } from '../../utils/validate.js';
import { DEFAULT_SCHEMA_TYPE, GLOBAL_SEO_DEFAULTS, ORGANIZATION_TYPES, PAGE_SCHEMA_TYPES, SEO_KEYS, SEO_PAGES, SeoModel, type SeoRecord } from './seo.model.js';

const str = (max: number) => z.string().trim().max(max);
const keywords = z.array(str(60).min(1)).max(30);
const optionalUrl = (msg: string) => z.union([z.string().trim().url(msg).max(600), z.literal('')]);

/** A JSON-LD snippet: valid JSON, an object or an array of objects. Empty is allowed. */
const jsonLd = str(20_000).refine((v) => {
  if (!v) return true;
  try {
    const parsed = JSON.parse(v);
    return typeof parsed === 'object' && parsed !== null;
  } catch {
    return false;
  }
}, 'Structured data must be valid JSON (an object or an array)');

const pageBody = z.object({
  title: str(120),
  description: str(320),
  keywords,
  ogTitle: str(120),
  ogDescription: str(320),
  ogImage: str(600),
  canonical: optionalUrl('Canonical must be a full URL (https://…)'),
  noindex: z.boolean(),
  nofollow: z.boolean().default(false),
  schemaType: z.enum(PAGE_SCHEMA_TYPES).default('WebPage'),
  jsonLd: jsonLd.default(''),
  breadcrumb: str(60).default(''),
});

const metaToken = str(200).regex(/^[\w\-.:=+/]*$/, 'Paste only the verification code (the content="…" value)');

const globalBody = z.object({
  siteName: str(80).min(1, 'Site name is required'),
  siteUrl: z.string().trim().url('Site URL must be a full URL, e.g. https://saasx.com').max(300),
  titleTemplate: str(120).refine((v) => v === '' || v.includes('%s'), 'The title template must contain %s (where the page title goes)'),
  description: str(320),
  keywords,
  ogImage: str(600),
  twitterHandle: z.union([z.string().trim().regex(/^@?\w{1,15}$/, 'Twitter/X handle looks like @saasx'), z.literal('')]),
  allowIndexing: z.boolean(),
  locale: str(10).regex(/^[a-z]{2}(_[A-Z]{2})?$/, 'Locale looks like en_US').default('en_US'),
  themeColor: z.union([z.string().trim().regex(/^#[0-9a-fA-F]{3,8}$/, 'Theme colour must be a hex colour like #b4d32f'), z.literal('')]).default(''),
  organization: z.object({
    type: z.enum(ORGANIZATION_TYPES),
    name: str(120),
    legalName: str(160),
    logo: str(600),
    email: z.union([z.string().trim().email('Organisation email looks wrong'), z.literal('')]),
    phone: str(40),
    foundingDate: z.union([z.string().trim().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, 'Founding date looks like 2020 or 2020-05-01'), z.literal('')]),
    priceRange: str(20),
    address: z.object({ street: str(200), city: str(100), region: str(100), postalCode: str(20), country: str(60) }),
    sameAs: z.array(z.string().trim().url('Profile links must be full URLs')).max(20),
  }),
  schema: z.object({ organization: z.boolean(), website: z.boolean(), breadcrumbs: z.boolean(), custom: jsonLd }),
  verification: z.object({ google: metaToken, bing: metaToken, yandex: metaToken, pinterest: metaToken, facebook: metaToken }),
  analytics: z.object({
    gaId: z.union([z.string().trim().regex(/^G-[A-Z0-9]{4,}$/, 'GA4 ID looks like G-XXXXXXX'), z.literal('')]),
    gtmId: z.union([z.string().trim().regex(/^GTM-[A-Z0-9]{4,}$/, 'GTM ID looks like GTM-XXXXXX'), z.literal('')]),
  }),
  robots: z.object({
    disallow: z.array(str(200).regex(/^\//, 'Blocked paths start with /')).max(50),
    maxImagePreview: z.enum(['none', 'standard', 'large']),
  }),
});

type Row = SeoRecord & { updatedAt?: Date };
const G = GLOBAL_SEO_DEFAULTS;

function serializeGlobal(r: Row | null) {
  const org = (r?.organization ?? {}) as Partial<typeof G.organization>;
  return {
    siteName: r?.siteName ?? '',
    siteUrl: r?.siteUrl ?? '',
    titleTemplate: r?.titleTemplate ?? '',
    description: r?.description ?? '',
    keywords: r?.keywords ?? [],
    ogImage: r?.ogImage ?? '',
    twitterHandle: r?.twitterHandle ?? '',
    allowIndexing: r?.allowIndexing ?? true,
    locale: r?.locale || G.locale,
    themeColor: r?.themeColor ?? G.themeColor,
    organization: { ...G.organization, name: r?.siteName || G.organization.name, ...org, address: { ...G.organization.address, ...org.address } },
    schema: { ...G.schema, ...(r?.schema as object) },
    verification: { ...G.verification, ...(r?.verification as object) },
    analytics: { ...G.analytics, ...(r?.analytics as object) },
    robots: { ...G.robots, ...(r?.robots as object) },
    updatedAt: r?.updatedAt ?? null,
  };
}

function serializePage(key: string, r: Row | null) {
  return {
    title: r?.title ?? '',
    description: r?.description ?? '',
    keywords: r?.keywords ?? [],
    ogTitle: r?.ogTitle ?? '',
    ogDescription: r?.ogDescription ?? '',
    ogImage: r?.ogImage ?? '',
    canonical: r?.canonical ?? '',
    noindex: r?.noindex ?? false,
    nofollow: r?.nofollow ?? false,
    schemaType: r?.schemaType || DEFAULT_SCHEMA_TYPE[key] || 'WebPage',
    jsonLd: r?.jsonLd ?? '',
    breadcrumb: r?.breadcrumb ?? '',
    updatedAt: r?.updatedAt ?? null,
  };
}

async function loadAll() {
  const rows = await SeoModel.find().lean<Row[]>();
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return {
    global: serializeGlobal(byKey.get('global') ?? null),
    pages: Object.fromEntries(SEO_PAGES.map((p) => [p.key, serializePage(p.key, byKey.get(p.key) ?? null)])),
  };
}

/** Admin (behind requirePermission('seo')). */
export const seoRouter = Router();

seoRouter.get('/', async (_req, res) => {
  res.json({
    ...(await loadAll()),
    pageList: SEO_PAGES.map(({ key, label, path }) => ({ key, label, path })),
    schemaTypes: PAGE_SCHEMA_TYPES,
    organizationTypes: ORGANIZATION_TYPES,
  });
});

seoRouter.put('/:key', async (req, res) => {
  const key = req.params.key as string;
  if (!(SEO_KEYS as readonly string[]).includes(key)) throw ApiError.notFound('Unknown page');
  const body = key === 'global' ? validate(globalBody, req.body) : validate(pageBody, req.body);
  if ('twitterHandle' in body && body.twitterHandle && !body.twitterHandle.startsWith('@')) body.twitterHandle = `@${body.twitterHandle}`;
  if ('siteUrl' in body) body.siteUrl = body.siteUrl.replace(/\/+$/, '');

  const update: Record<string, unknown> = { ...body, key, updatedBy: req.admin?._id };
  const row = await SeoModel.findOneAndUpdate({ key: key as SeoRecord['key'] }, update, { upsert: true, new: true }).lean<Row>();
  res.json({ item: key === 'global' ? serializeGlobal(row) : serializePage(key, row) });
});

/** Public, read-only: everything the website needs to build `<head>` metadata, JSON-LD, sitemap and robots. */
export const publicSeoRouter = Router();

publicSeoRouter.get('/', async (_req, res) => {
  res.set('Cache-Control', 'public, max-age=0, must-revalidate');
  res.json(await loadAll());
});
