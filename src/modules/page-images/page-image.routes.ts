import { Router } from 'express';
import { isValidObjectId, Types } from 'mongoose';
import { z } from 'zod';
import { ApiError } from '../../utils/ApiError.js';
import { validate } from '../../utils/validate.js';
import { MediaModel, type Media } from '../media/media.model.js';
import { serializeMedia } from '../media/media.routes.js';
import { imageRows } from '../content/content-images.js';
import { projectImages } from '../projects/project-images.js';
import { ProjectModel, type ProjectRecord } from '../projects/project.model.js';
import { serviceImages } from '../services/service-images.js';
import { ServiceModel, type ServiceRecord } from '../services/service.model.js';
import { PageImageModel } from './page-image.model.js';

/** Slot keys look like `home.hero.tile-01`; `@/path` at the end limits the replacement to one page. */
const slotKey = z.string().max(300).regex(/^[a-z0-9][a-z0-9._-]{1,119}(@\/[a-z0-9/_-]*)?$/, 'Invalid slot key');

const replaceBody = z.object({
  mediaId: z.string().refine(isValidObjectId, 'Invalid media id'),
  page: z.string().trim().min(1).max(80),
  section: z.string().trim().min(1).max(80),
  label: z.string().trim().max(160).optional(),
});

const publishBody = z.object({
  changes: z
    .array(
      replaceBody.extend({
        key: slotKey,
        /** `null` brings back the original image. */
        mediaId: replaceBody.shape.mediaId.nullable(),
        alt: z.string().trim().max(500).default(''),
      }),
    )
    .min(1)
    .max(500),
});

type PopulatedOverride = {
  key: string;
  page: string;
  section: string;
  label?: string | null;
  alt?: string | null;
  media: (Media & { createdAt?: Date; updatedAt?: Date }) | null;
  updatedAt?: Date;
};

/** Admin endpoints (mounted behind `requireAdmin`). */
export const pageImageRouter = Router();

pageImageRouter.get('/', async (_req, res) => {
  const rows = await PageImageModel.find().populate('media').lean<PopulatedOverride[]>();
  res.json({
    items: rows
      .filter((r) => r.media)
      .map((r) => ({
        key: r.key,
        page: r.page,
        section: r.section,
        label: r.label ?? '',
        alt: r.alt ?? '',
        updatedAt: r.updatedAt,
        media: serializeMedia(r.media!),
      })),
  });
});

/** Every image of the published case studies and services, so the Page Images screen can list those pages too. */
pageImageRouter.get('/content', async (_req, res) => {
  const published = { status: 'published' } as const;
  const [projects, services, media] = await Promise.all([
    ProjectModel.find(published).sort({ order: 1, createdAt: 1 }).lean<ProjectRecord[]>(),
    ServiceModel.find(published).sort({ order: 1, createdAt: 1 }).lean<ServiceRecord[]>(),
    MediaModel.find({ width: { $gt: 0 } }, { url: 1, width: 1, height: 1, _id: 0 }).lean<Pick<Media, 'url' | 'width' | 'height'>[]>(),
  ]);
  res.json({
    /** Pixel size of every library image, by address. */
    sizes: Object.fromEntries(media.map((m) => [m.url, [m.width, m.height]])),
    projects: projects.map((p) => ({
      id: String(p._id),
      slug: p.slug,
      title: p.title,
      featured: Boolean(p.featured),
      related: (p.related ?? []).map((r) => r.title ?? ''),
      images: imageRows(projectImages, p),
    })),
    services: services.map((s) => ({
      id: String(s._id),
      slug: s.slug,
      title: s.name,
      onHome: s.home?.show !== false,
      onList: s.list?.show !== false,
      capabilities: (s.capabilities?.items ?? []).map((c) => c.title),
      images: imageRows(serviceImages, s),
    })),
  });
});

/** Publishes a set of staged changes together. Nothing is written unless every image exists. */
pageImageRouter.post('/publish', async (req, res) => {
  const { changes } = validate(publishBody, req.body);
  if (new Set(changes.map((c) => c.key)).size !== changes.length) throw ApiError.badRequest('The same image is listed twice');

  const ids = [...new Set(changes.flatMap((c) => (c.mediaId ? [c.mediaId] : [])))];
  const found = await MediaModel.countDocuments({ _id: { $in: ids } });
  if (found !== ids.length) throw ApiError.badRequest('One of the chosen images is no longer in the Media Library. Choose it again.');

  await PageImageModel.bulkWrite(
    changes.map(({ key, mediaId, page, section, label, alt }) =>
      mediaId
        ? {
            updateOne: {
              filter: { key },
              update: { $set: { page, section, label: label ?? '', alt, media: new Types.ObjectId(mediaId), updatedBy: req.admin?._id } },
              upsert: true,
            },
          }
        : { deleteOne: { filter: { key } } },
    ),
  );
  res.json({ ok: true, count: changes.length });
});

pageImageRouter.put('/:key', async (req, res) => {
  const key = validate(slotKey, req.params.key);
  const body = validate(replaceBody, req.body);

  const media = await MediaModel.findById(body.mediaId).lean<Media>();
  if (!media) throw ApiError.badRequest('Media not found');

  const row = await PageImageModel.findOneAndUpdate(
    { key },
    { key, page: body.page, section: body.section, label: body.label ?? '', media: media._id, updatedBy: req.admin?._id },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  res.json({
    item: { key, page: row.page, section: row.section, label: row.label, updatedAt: row.updatedAt, media: serializeMedia(media) },
  });
});

/** Reset a slot to the image that ships with the website. */
pageImageRouter.delete('/:key', async (req, res) => {
  const key = validate(slotKey, req.params.key);
  await PageImageModel.deleteOne({ key });
  res.json({ ok: true, key });
});

/** Public, read-only map consumed by the website: `{ overrides: { [slotKey]: url }, alts: { [slotKey]: text } }`. */
export const publicPageImageRouter = Router();

publicPageImageRouter.get('/', async (_req, res) => {
  const rows = await PageImageModel.find({}, { key: 1, alt: 1, media: 1 })
    .populate<{ media: Pick<Media, 'url' | 'width' | 'height'> | null }>('media', { url: 1, width: 1, height: 1 })
    .lean();

  const overrides: Record<string, string> = {};
  const alts: Record<string, string> = {};
  for (const r of rows) {
    if (!r.media?.url) continue;
    overrides[r.key] = r.media.url;
    if (r.alt) alts[r.key] = r.alt;
  }

  res.set('Cache-Control', 'public, max-age=0, must-revalidate');
  res.json({ overrides, alts });
});
