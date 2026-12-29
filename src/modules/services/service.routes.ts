import { Router } from 'express';
import { isValidObjectId, Types } from 'mongoose';
import { z } from 'zod';
import { ApiError } from '../../utils/ApiError.js';
import { slugify } from '../../utils/slugify.js';
import { validate } from '../../utils/validate.js';
import { keptOriginals, replaceImages } from '../content/content-images.js';
import { SeoModel } from '../seo/seo.model.js';
import { SERVICE_IMAGE_FIELD, serviceImages } from './service-images.js';
import { SERVICE_STATUSES, ServiceModel, type ServiceRecord } from './service.model.js';

const str = (max: number) => z.string().trim().max(max);
const url = str(600);
const tags = z.array(str(40).min(1)).max(12);
const twoLines = z.tuple([str(120), str(120)]);
/** A page on this site, a section of the page, or a full address. Keeps `javascript:` links out. */
const link = str(300).refine((v) => v === '' || /^(\/(?!\/)|#|https?:\/\/)/.test(v), 'Links start with /, # or https://');

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and dashes only (e.g. product-design)')
  .max(80);

const serviceBody = z.object({
  slug,
  name: str(120).min(1, 'Name is required'),
  status: z.enum(SERVICE_STATUSES),
  showInMenu: z.boolean(),
  home: z.object({ show: z.boolean(), description: str(600), tags, image: url }),
  list: z.object({ show: z.boolean(), eyebrow: str(60), description: str(600), tags, image: url }),
  hero: z.object({ badge: str(80), title: twoLines, text: str(1000), cta: str(60), secondary: str(60), secondaryHref: link }),
  problems: z.object({ title: twoLines, text: str(1000), items: z.array(z.object({ title: str(120), text: str(400) })).max(8) }),
  capabilities: z.object({
    title: twoLines,
    text: str(1000),
    items: z.array(z.object({ title: str(120), text: str(400), image: url, alt: str(300).default('') })).max(12),
  }),
  process: z.object({ title: twoLines, text: str(1000), steps: z.array(z.object({ title: str(120), text: str(500), detail: str(200).default('') })).max(8) }),
  projects: z.object({ badge: str(80), title: twoLines, text: str(1000) }),
  faqs: z.array(z.object({ question: str(300).min(1, 'Every question needs text'), answer: str(3000).min(1, 'Every question needs an answer') })).max(20),
  cta: z.object({ title: str(160), text: str(500) }),
  seo: z.object({ title: str(120), description: str(320), ogImage: url, noindex: z.boolean() }),
});

type ServiceBody = z.infer<typeof serviceBody>;
type Seo = ServiceBody['seo'];

/** A published service must have everything the template renders. */
function publishIssues(s: Omit<ServiceBody, 'seo'>): string[] {
  const issues: string[] = [];
  if (!s.hero.title.some(Boolean)) issues.push('Hero heading');
  if (!s.hero.text) issues.push('Hero text');
  if (!s.home.image) issues.push('Card image');
  if (!s.home.description) issues.push('Card description');
  if (!s.problems.items.length) issues.push('At least one problem');
  if (!s.capabilities.items.length) issues.push('At least one capability');
  else if (s.capabilities.items.some((c) => !c.image)) issues.push('An image for every capability');
  if (!s.process.steps.length) issues.push('At least one process step');
  return issues;
}

function assertPublishable(s: Omit<ServiceBody, 'seo'>) {
  if (s.status !== 'published') return;
  const missing = publishIssues(s);
  if (missing.length) throw ApiError.badRequest(`Add these before publishing: ${missing.join(', ')}. Or save as draft.`, { missing });
}

const SEO_FIELDS = { title: 1, description: 1, ogImage: 1, noindex: 1, key: 1 } as const;
type SeoRow = Partial<Seo> & { key: string };
const seoOf = (r?: SeoRow | null): Seo => ({ title: r?.title ?? '', description: r?.description ?? '', ogImage: r?.ogImage ?? '', noindex: r?.noindex ?? false });

/** SEO lives in the SEO collection, so this editor and Admin → SEO always show the same values. */
async function seoFor(keys: string[]): Promise<Map<string, Seo>> {
  const rows = await SeoModel.find({ key: { $in: keys } }, SEO_FIELDS).lean<SeoRow[]>();
  return new Map(rows.map((r) => [r.key, seoOf(r)]));
}

function content(s: ServiceRecord) {
  const { _id, __v, updatedBy, originalImages, ...rest } = s as ServiceRecord & { __v?: number };
  void __v;
  void updatedBy;
  void originalImages;
  return { id: String(_id), ...rest };
}

async function serialize(s: ServiceRecord) {
  return { ...content(s), seo: (await seoFor([s.seoKey])).get(s.seoKey) ?? seoOf() };
}

async function findService(id: string): Promise<ServiceRecord> {
  if (!isValidObjectId(id)) throw ApiError.badRequest('Invalid id');
  const s = await ServiceModel.findById(id).lean<ServiceRecord>();
  if (!s) throw ApiError.notFound('Service not found');
  return s;
}

async function uniqueSlug(base: string): Promise<string> {
  const root = slugify(base) || 'service';
  for (let i = 0; i < 50; i++) {
    const candidate = i ? `${root}-${i + 1}` : root;
    if (!(await ServiceModel.exists({ slug: candidate }))) return candidate;
  }
  return `${root}-${Date.now().toString(36)}`;
}

const nextOrder = async () => ((await ServiceModel.findOne().sort({ order: -1 }).select({ order: 1 }).lean())?.order ?? -1) + 1;

// ───────── Admin (behind requirePermission('services')) ─────────

export const serviceRouter = Router();

serviceRouter.get('/', async (_req, res) => {
  const items = await ServiceModel.find().sort({ order: 1, createdAt: 1 }).lean<ServiceRecord[]>();
  const seo = await seoFor(items.map((s) => s.seoKey));
  res.json({ items: items.map((s) => ({ ...content(s), seo: seo.get(s.seoKey) ?? seoOf() })) });
});

serviceRouter.get('/:id', async (req, res) => {
  res.json({ item: await serialize(await findService(req.params.id)) });
});

serviceRouter.post('/', async (req, res) => {
  const body = validate(z.object({ name: str(120).min(1, 'Name is required') }), req.body);
  const _id = new Types.ObjectId();
  const doc = await ServiceModel.create({
    _id,
    name: body.name,
    slug: await uniqueSlug(body.name),
    seoKey: `service-${_id}`,
    order: await nextOrder(),
    status: 'draft',
    // The wording every service page starts from.
    hero: { badge: body.name, title: ['', ''], text: '', cta: 'Start Your Project', secondary: '', secondaryHref: '' },
    projects: { badge: 'Featured Projects', title: ['Real Challenges. Thoughtful', 'Design. Better Experiences.'], text: '' },
    updatedBy: req.admin?._id,
  });
  res.status(201).json({ item: await serialize(doc.toObject() as ServiceRecord) });
});

serviceRouter.post('/reorder', async (req, res) => {
  const { ids } = validate(z.object({ ids: z.array(z.string().refine(isValidObjectId)).min(1).max(200) }), req.body);
  await ServiceModel.bulkWrite(ids.map((id, order) => ({ updateOne: { filter: { _id: id }, update: { $set: { order } } } })));
  res.json({ ok: true });
});

serviceRouter.post('/:id/duplicate', async (req, res) => {
  const { _id, createdAt, updatedAt, originalImages, ...copy } = await findService(req.params.id);
  void _id;
  void createdAt;
  void updatedAt;
  void originalImages;
  const id = new Types.ObjectId();
  const doc = await ServiceModel.create({
    ...copy,
    _id: id,
    name: `${copy.name} (copy)`,
    slug: await uniqueSlug(`${copy.slug}-copy`),
    // Its own SEO record, so the copy doesn't change the original's.
    seoKey: `service-${id}`,
    status: 'draft',
    order: await nextOrder(),
    updatedBy: req.admin?._id,
  });
  res.status(201).json({ item: await serialize(doc.toObject() as ServiceRecord) });
});

serviceRouter.put('/:id', async (req, res) => {
  const before = await findService(req.params.id);
  const { seo, ...body } = validate(serviceBody, req.body);
  assertPublishable({ ...body });
  if (await ServiceModel.exists({ slug: body.slug, _id: { $ne: before._id } })) throw ApiError.conflict('Another service already uses that web address');

  const originalImages = keptOriginals(serviceImages, before, body as unknown as ServiceRecord);
  const doc = await ServiceModel.findByIdAndUpdate(
    before._id,
    { ...body, originalImages, updatedBy: req.admin?._id },
    { returnDocument: 'after', runValidators: true },
  ).lean<ServiceRecord>();
  if (!doc) throw ApiError.notFound('Service not found');
  await SeoModel.updateOne({ key: before.seoKey }, { $set: { ...seo, updatedBy: req.admin?._id } }, { upsert: true });
  res.json({ item: await serialize(doc) });
});

/** Publish or hide from the list. */
serviceRouter.patch('/:id', async (req, res) => {
  const s = await findService(req.params.id);
  const { status } = validate(z.object({ status: z.enum(SERVICE_STATUSES) }), req.body);
  assertPublishable({ ...(s as unknown as ServiceBody), status });
  const doc = await ServiceModel.findByIdAndUpdate(s._id, { status, updatedBy: req.admin?._id }, { returnDocument: 'after' }).lean<ServiceRecord>();
  res.json({ item: await serialize(doc!) });
});

/** Replaces (or, with `url: null`, restores) single images without touching the rest of the service. */
serviceRouter.patch('/:id/images', async (req, res) => {
  const s = await findService(req.params.id);
  const { changes } = validate(
    z.object({
      changes: z
        .array(z.object({ field: z.string().regex(SERVICE_IMAGE_FIELD, 'Unknown image'), url: url.min(1).nullable(), alt: str(300).optional() }))
        .min(1)
        .max(30),
    }),
    req.body,
  );
  await replaceImages(serviceImages, ServiceModel, s, changes, req.admin?._id);
  res.json({ ok: true, count: changes.length });
});

serviceRouter.delete('/:id', async (req, res) => {
  const s = await findService(req.params.id);
  await ServiceModel.deleteOne({ _id: s._id });
  await SeoModel.deleteOne({ key: s.seoKey });
  res.json({ ok: true });
});

// ───────── Public (website) ─────────

export const publicServiceRouter = Router();

/** Published services in display order, full content. */
publicServiceRouter.get('/', async (_req, res) => {
  const items = await ServiceModel.find({ status: 'published' }).sort({ order: 1, createdAt: 1 }).lean<ServiceRecord[]>();
  res.set('Cache-Control', 'public, max-age=0, must-revalidate');
  res.json({ items: items.map(content) });
});
