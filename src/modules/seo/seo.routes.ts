import { Router } from 'express';
import { z } from 'zod';
import { ApiError } from '../../utils/ApiError.js';
import { validate } from '../../utils/validate.js';
import { normalisePath } from '../redirects/redirect-matcher.js';
import { ServiceModel } from '../services/service.model.js';
import {
  DEFAULT_SCHEMA_TYPE,
  GLOBAL_SEO_DEFAULTS,
  keyForRoute,
  ORGANIZATION_TYPES,
  PAGE_SCHEMA_TYPES,
  SCHEMA_STRATEGIES,
  SEO_PAGES,
  SeoModel,
  SITEMAP_FREQUENCIES,
  TWITTER_CARDS,
  WEEK_DAYS,
  type SeoRecord,
} from './seo.model.js';

const str = (max: number) => z.string().trim().max(max);
const keywords = z.array(str(60).min(1)).max(30);
const optionalUrl = (msg: string) => z.union([z.string().trim().url(msg).max(600), z.literal('')]);

/** A JSON-LD snippet: valid JSON, an object or an array of objects that each say what they are. Empty is allowed. */
const jsonLd = str(20_000).refine((v) => {
  if (!v) return true;
  try {
    const parsed = JSON.parse(v);
    if (typeof parsed !== 'object' || parsed === null) return false;
    const entries: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    return entries.every((e) => typeof e === 'object' && e !== null && !Array.isArray(e));
  } catch {
    return false;
  }
}, 'Structured data must be valid JSON (an object or an array of objects)');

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
  focusKeyword: str(120).default(''),
  maxImagePreview: z.enum(['', 'none', 'standard', 'large']).default(''),
  twitterCard: z.enum(TWITTER_CARDS).default(''),
  schemaEnabled: z.boolean().default(true),
  schemaMode: z.enum(['auto', 'custom']).default('auto'),
  schemaTypes: z
    .record(z.string().regex(/^[A-Za-z][\w-]{0,40}$/), z.boolean())
    .refine((v) => Object.keys(v).length <= 40, 'Too many schema types')
    .default({}),
  schemaCustomStrategy: z.enum(SCHEMA_STRATEGIES).default('add'),
  sitemapInclude: z.boolean().default(true),
  sitemapPriority: z.number().min(0).max(1).nullable().default(null),
  sitemapChangefreq: z.enum(SITEMAP_FREQUENCIES).default(''),
});

const coordinate = (label: string, max: number) =>
  z.union([
    z.literal(''),
    z
      .string()
      .trim()
      .regex(/^-?\d{1,3}(\.\d+)?$/, `${label} must be a number like 47.6062`)
      .refine((v) => Math.abs(Number(v)) <= max, `${label} must be between -${max} and ${max}`),
  ]);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00');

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
    image: str(600).default(''),
    latitude: coordinate('Latitude', 90).default(''),
    longitude: coordinate('Longitude', 180).default(''),
    areaServed: z.array(str(120).min(1)).max(200).default([]),
    openingHours: z
      .array(z.object({ days: z.array(z.enum(WEEK_DAYS)).min(1, 'Choose at least one day'), opens: clock, closes: clock }))
      .max(14)
      .default([]),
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
    extra: z.string().max(5000).default(''),
  }),
  sitemap: z.object({ exclusions: z.array(str(500).regex(/^\//, 'Excluded paths start with /')).max(200) }).default({ exclusions: [] }),
});

const syncBody = z.object({
  routes: z
    .array(
      z.object({
        route: str(500).regex(/^\/[^\s?#[\]]*$/, 'Routes start with /'),
        label: str(120).default(''),
        /** Only used when the record is created, so a page that ships hidden stays hidden. */
        noindex: z.boolean().default(false),
      }),
    )
    .min(1, 'No routes supplied')
    .max(500),
  /** Also retire tracked pages that are no longer in the list. Their text is kept. */
  deactivateMissing: z.boolean().default(false),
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
    sitemap: { ...G.sitemap, ...(r?.sitemap as object) },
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
    focusKeyword: r?.focusKeyword ?? '',
    maxImagePreview: r?.maxImagePreview ?? '',
    twitterCard: r?.twitterCard ?? '',
    schemaEnabled: r?.schemaEnabled ?? true,
    schemaMode: r?.schemaMode || (r?.jsonLd ? 'custom' : 'auto'),
    schemaTypes: (r?.schemaTypes ?? {}) as Record<string, boolean>,
    schemaCustomStrategy: r?.schemaCustomStrategy ?? 'add',
    sitemapInclude: r?.sitemapInclude ?? true,
    sitemapPriority: r?.sitemapPriority ?? null,
    sitemapChangefreq: r?.sitemapChangefreq ?? '',
    updatedAt: r?.updatedAt ?? null,
  };
}

const BUILT_IN = new Set<string>(['global', ...SEO_PAGES.map((p) => p.key)]);
const BUILT_IN_ROUTES = new Set<string>(SEO_PAGES.map((p) => p.path));

/** Built-in pages first (services right after the Services page), then the ones route sync added. */
async function loadAll() {
  const [rows, services] = await Promise.all([
    SeoModel.find().lean<Row[]>(),
    ServiceModel.find({ status: 'published' }, { seoKey: 1, name: 1, slug: 1 }).sort({ order: 1, createdAt: 1 }).lean(),
  ]);
  const servicePages = services.map((s) => ({ key: s.seoKey, label: s.name, path: `/services/${s.slug}`, builtIn: true }));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const pageList = [
    ...SEO_PAGES.flatMap(({ key, label, path }) => [{ key: key as string, label: label as string, path: path as string, builtIn: true }, ...(key === 'services' ? servicePages : [])]),
    ...rows
      .filter((r) => !BUILT_IN.has(r.key) && r.route && r.isActive !== false)
      .map((r) => ({ key: r.key, label: r.label || r.route, path: r.route, builtIn: false }))
      .sort((a, b) => a.path.localeCompare(b.path)),
  ];
  return {
    global: serializeGlobal(byKey.get('global') ?? null),
    pages: Object.fromEntries(pageList.map((p) => [p.key, { ...serializePage(p.key, byKey.get(p.key) ?? null), path: p.path, label: p.label }])),
    pageList,
  };
}

/** Admin (behind requirePermission('seo')). */
export const seoRouter = Router();

seoRouter.get('/', async (_req, res) => {
  res.json({ ...(await loadAll()), schemaTypes: PAGE_SCHEMA_TYPES, organizationTypes: ORGANIZATION_TYPES });
});

/**
 * Starts tracking website pages that have no SEO record yet. Existing records
 * are never overwritten, and a page that disappears is hidden, not deleted.
 */
seoRouter.post('/sync-routes', async (req, res) => {
  const { routes, deactivateMissing } = validate(syncBody, req.body);
  const wanted = new Map(routes.map((r) => [normalisePath(r.route), r]));
  for (const path of [...wanted.keys()]) if (BUILT_IN_ROUTES.has(path) || /^\/(admin|api)(\/|$)|^\/services\/|^\/works\//.test(path)) wanted.delete(path);

  const existing = await SeoModel.find({ key: { $nin: [...BUILT_IN] } }, { key: 1, route: 1, isActive: 1 }).lean<Row[]>();
  const known = new Map(existing.map((r) => [r.route, r]));
  const taken = new Set([...BUILT_IN, ...existing.map((r) => r.key)]);

  let created = 0;
  let restored = 0;
  for (const [path, r] of wanted) {
    const row = known.get(path);
    if (row) {
      if (row.isActive === false) {
        await SeoModel.updateOne({ key: row.key }, { isActive: true });
        restored++;
      }
      continue;
    }
    let key = keyForRoute(path);
    while (taken.has(key)) key = `${key}-page`;
    taken.add(key);
    // Not create(): the record's own 'schema' field hides the one Mongoose needs on documents.
    await SeoModel.updateOne({ key }, { $setOnInsert: { key, route: path, label: r.label, noindex: r.noindex, updatedBy: req.admin?._id } }, { upsert: true });
    created++;
  }

  let deactivated = 0;
  if (deactivateMissing) {
    const gone = existing.filter((r) => r.isActive !== false && !wanted.has(r.route)).map((r) => r.key);
    if (gone.length) deactivated = (await SeoModel.updateMany({ key: { $in: gone } }, { isActive: false })).modifiedCount;
  }
  res.json({ created, restored, deactivated });
});

seoRouter.put('/:key', async (req, res) => {
  const key = req.params.key as string;
  if (!BUILT_IN.has(key) && !(await SeoModel.exists({ key })) && !(await ServiceModel.exists({ seoKey: key }))) throw ApiError.notFound('Unknown page');
  const body = key === 'global' ? validate(globalBody, req.body) : validate(pageBody, req.body);
  if ('twitterHandle' in body && body.twitterHandle && !body.twitterHandle.startsWith('@')) body.twitterHandle = `@${body.twitterHandle}`;
  if ('siteUrl' in body) body.siteUrl = body.siteUrl.replace(/\/+$/, '');

  const update: Record<string, unknown> = { ...body, key, updatedBy: req.admin?._id };
  const row = await SeoModel.findOneAndUpdate({ key }, update, { upsert: true, returnDocument: 'after' }).lean<Row>();
  res.json({ item: key === 'global' ? serializeGlobal(row) : serializePage(key, row) });
});

/** Public, read-only: everything the website needs to build `<head>` metadata, JSON-LD, sitemap and robots. */
export const publicSeoRouter = Router();

publicSeoRouter.get('/', async (_req, res) => {
  res.set('Cache-Control', 'public, max-age=0, must-revalidate');
  const { global, pages } = await loadAll();
  res.json({ global, pages });
});
