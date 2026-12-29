import { z } from 'zod';

/** Query-string helpers shared by the paged admin lists. */
export const pagingQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(25),
});
export type Paging = z.infer<typeof pagingQuery>;

export const skipFor = ({ page, limit }: Paging) => (page - 1) * limit;

/** `{ items, total, page, limit, pages }`: the shape every paged list returns. */
export function pageOf<T>({ page, limit }: Paging, total: number, items: T[]) {
  return { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) };
}

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Case-insensitive "contains" filter over several fields; `{}` when there is nothing to search for. */
export function searchFilter(term: string | undefined, fields: string[]): Record<string, unknown> {
  const clean = (term ?? '').trim().slice(0, 200);
  if (!clean) return {};
  const re = new RegExp(escapeRegex(clean), 'i');
  return { $or: fields.map((f) => ({ [f]: re })) };
}

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

/** Lean document → API item: `_id` becomes `id`, `__v` is dropped. */
export function toItem<T extends { _id: unknown; __v?: number }>(doc: T): Omit<T, '_id' | '__v'> & { id: string } {
  const { _id, __v, ...rest } = doc;
  void __v;
  return { id: String(_id), ...rest };
}
