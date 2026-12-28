import type { Model, Types } from 'mongoose';
import { ApiError } from '../../utils/ApiError.js';
import { MediaModel } from '../media/media.model.js';

/**
 * Images that live inside a content document (a project or a service) rather
 * than in a Page Images slot. Each has a short field name, so Page Images can
 * replace one without knowing the document, and put the original back.
 */

export interface StoredImage {
  src: string;
  alt: string;
}

export interface ContentImageRow extends StoredImage {
  field: string;
  /** Set when Page Images replaced the image. */
  original: StoredImage | null;
}

export interface ContentImageChange {
  field: string;
  /** Media Library address, or `null` to bring back the original. */
  url: string | null;
  alt?: string;
}

/** Field name → image, in page order. */
export type ImageMap = Map<string, StoredImage>;
type WithOriginals = { originalImages?: unknown };

export interface ImageSource<T> {
  imagesOf: (doc: T) => ImageMap;
  /** Where a field lives in the document; `alt` only for images that keep their own text. */
  pathsOf: (field: string) => { src: string; alt?: string };
}

const originalsOf = (doc: WithOriginals) => (doc.originalImages ?? {}) as Record<string, StoredImage>;

export function imageRows<T extends WithOriginals>(source: ImageSource<T>, doc: T): ContentImageRow[] {
  const originals = originalsOf(doc);
  return [...source.imagesOf(doc)].map(([field, image]) => {
    const original = originals[field];
    return { field, ...image, original: original && original.src !== image.src ? original : null };
  });
}

/** After an edit in the project or service editor, originals of images that changed there no longer apply. */
export function keptOriginals<T extends WithOriginals>(source: ImageSource<T>, before: T, after: T): Record<string, StoredImage> {
  const was = source.imagesOf(before);
  const now = source.imagesOf(after);
  return Object.fromEntries(Object.entries(originalsOf(before)).filter(([field]) => now.has(field) && now.get(field)!.src === was.get(field)?.src));
}

export async function replaceImages<T extends WithOriginals & { _id: Types.ObjectId }>(
  source: ImageSource<T>,
  model: Model<any>, // eslint-disable-line @typescript-eslint/no-explicit-any
  doc: T,
  changes: ContentImageChange[],
  adminId?: Types.ObjectId,
): Promise<void> {
  const current = source.imagesOf(doc);
  const originals = originalsOf(doc);
  const set: Record<string, unknown> = { updatedBy: adminId ?? null };
  const unset: Record<string, 1> = {};
  const needed = new Set<string>();

  for (const { field, url, alt } of changes) {
    const now = current.get(field);
    if (!now) throw ApiError.badRequest(`There is no “${field}” image here any more. Reload the page.`);
    const paths = source.pathsOf(field);
    const original = originals[field];

    if (url === null) {
      if (!original) continue;
      set[paths.src] = original.src;
      if (paths.alt) set[paths.alt] = original.alt;
      unset[`originalImages.${field}`] = 1;
      if (original.src) needed.add(original.src);
      continue;
    }
    needed.add(url);
    set[paths.src] = url;
    if (paths.alt && alt !== undefined) set[paths.alt] = alt || now.alt;
    if (!original || original.src === now.src) set[`originalImages.${field}`] = now;
  }

  const found = await MediaModel.distinct('url', { url: { $in: [...needed] } });
  if (found.length !== needed.size) throw ApiError.badRequest('One of these images is no longer in the Media Library. Choose another one.');

  await model.updateOne({ _id: doc._id }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
}
