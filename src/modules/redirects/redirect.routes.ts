import { Router } from 'express';
import type { SortOrder } from 'mongoose';
import { z } from 'zod';
import { siteSecret } from '../../middleware/siteSecret.js';
import { ApiError } from '../../utils/ApiError.js';
import { objectId, pageOf, pagingQuery, searchFilter, skipFor, toItem } from '../../utils/query.js';
import { validate } from '../../utils/validate.js';
import { resolveRedirect, type RedirectLike } from './redirect-matcher.js';
import { REDIRECT_HTTP_CODES, REDIRECT_MATCH_TYPES, REDIRECT_STATUSES, RedirectModel } from './redirect.model.js';
import { assertNoLoop, prepareDestination, prepareSources } from './redirect.rules.js';
import { getLinkToolSettings } from './tool-settings.js';

const source = z.object({
  pattern: z.string().trim().min(1, 'Enter the URL to redirect from').max(500),
  matchType: z.enum(REDIRECT_MATCH_TYPES).default('exact'),
  ignoreCase: z.boolean().default(true),
});

const createBody = z.strictObject({
  sources: z.array(source).min(1, 'Enter at least one URL to redirect from').max(50),
  destination: z.string().trim().max(2000).default(''),
  httpCode: z.literal(REDIRECT_HTTP_CODES).default(301),
  status: z.enum(REDIRECT_STATUSES).default('active'),
  preserveQuery: z.boolean().default(false),
  note: z.string().trim().max(1000).default(''),
});

const patchBody = z.strictObject({
  sources: z.array(source).min(1, 'Enter at least one URL to redirect from').max(50).optional(),
  destination: z.string().trim().max(2000).optional(),
  httpCode: z.literal(REDIRECT_HTTP_CODES).optional(),
  status: z.enum(REDIRECT_STATUSES).optional(),
  preserveQuery: z.boolean().optional(),
  note: z.string().trim().max(1000).optional(),
});

const listQuery = pagingQuery.extend({
  search: z.string().optional(),
  status: z.enum(REDIRECT_STATUSES).optional(),
  sort: z.enum(['recent', 'hits', 'oldest']).default('recent'),
});

const SORTS: Record<z.infer<typeof listQuery>['sort'], Record<string, SortOrder>> = {
  recent: { updatedAt: -1 },
  hits: { hits: -1, updatedAt: -1 },
  oldest: { createdAt: 1 },
};

// ───────── Website ─────────

export const publicRedirectRouter = Router();

/** The rules the website applies, most recently updated first (that is their priority). */
publicRedirectRouter.get('/active', async (_req, res) => {
  const { redirectsEnabled } = await getLinkToolSettings();
  if (!redirectsEnabled) {
    res.json({ enabled: false, items: [] });
    return;
  }
  const rules = await RedirectModel.find({ status: 'active' }).select('sources destination httpCode preserveQuery').sort({ updatedAt: -1 }).lean();
  res.json({ enabled: true, items: rules.map(toItem) });
});

/** A rule fired. Counting must not move the rule up the list, so timestamps stay put. */
publicRedirectRouter.post('/hit', siteSecret, async (req, res) => {
  const { id } = validate(z.object({ id: objectId }), req.body);
  await RedirectModel.updateOne({ _id: id }, { $inc: { hits: 1 }, $set: { lastAccessedAt: new Date() } }, { timestamps: false });
  res.json({ ok: true });
});

// ───────── Admin (`redirects` permission) ─────────

export const redirectRouter = Router();

redirectRouter.get('/', async (req, res) => {
  const q = validate(listQuery, req.query);
  const filter = { ...(q.status ? { status: q.status } : {}), ...searchFilter(q.search, ['sources.pattern', 'destination', 'note']) };
  const [items, total] = await Promise.all([
    RedirectModel.find(filter).sort(SORTS[q.sort]).skip(skipFor(q)).limit(q.limit).lean(),
    RedirectModel.countDocuments(filter),
  ]);
  res.json(pageOf(q, total, items.map(toItem)));
});

redirectRouter.get('/stats', async (_req, res) => {
  const [all, active] = await Promise.all([RedirectModel.countDocuments(), RedirectModel.countDocuments({ status: 'active' })]);
  res.json({ all, active, inactive: all - active });
});

/** Dry-run a URL with the same resolver the website uses. */
redirectRouter.post('/test', async (req, res) => {
  const { url } = validate(z.object({ url: z.string().trim().min(1, 'Enter a URL to test').max(2000) }), req.body);
  let parsed: URL;
  try {
    parsed = new URL(url, 'http://site.local');
  } catch {
    throw ApiError.badRequest('That isn’t a valid URL');
  }
  const { redirectsEnabled } = await getLinkToolSettings();
  const rules = await RedirectModel.find({ status: 'active' }).sort({ updatedAt: -1 }).lean();
  const match = resolveRedirect(parsed.pathname, parsed.search, rules as unknown as (RedirectLike & { _id: unknown })[]);
  res.json({
    item: match
      ? { matched: true, enabled: redirectsEnabled, ruleId: String(match.rule._id), destination: match.destination, httpCode: match.httpCode }
      : { matched: false, enabled: redirectsEnabled },
  });
});

const bulkBody = z.object({
  ids: z.array(objectId).min(1, 'Select at least one rule').max(200),
  action: z.enum(['delete', 'activate', 'deactivate', 'reset-hits']),
});

redirectRouter.post('/bulk', async (req, res) => {
  const { ids, action } = validate(bulkBody, req.body);
  const filter = { _id: { $in: ids } };
  if (action === 'delete') {
    const r = await RedirectModel.deleteMany(filter);
    res.json({ count: r.deletedCount });
    return;
  }
  if (action === 'activate') {
    // One at a time: each rule is checked against the ones already switched on.
    let count = 0;
    for (const rule of await RedirectModel.find({ ...filter, status: 'inactive' })) {
      await assertNoLoop({ sources: rule.toObject().sources, destination: rule.destination ?? '', httpCode: rule.httpCode }, rule.id);
      rule.status = 'active';
      await rule.save();
      count++;
    }
    res.json({ count });
    return;
  }
  const r = await RedirectModel.updateMany(filter, { $set: action === 'deactivate' ? { status: 'inactive' } : { hits: 0, lastAccessedAt: null } });
  res.json({ count: r.modifiedCount });
});

redirectRouter.get('/:id', async (req, res) => {
  const item = await RedirectModel.findById(req.params.id).lean();
  if (!item) throw ApiError.notFound('Redirect not found');
  res.json({ item: toItem(item) });
});

redirectRouter.post('/', async (req, res) => {
  const body = validate(createBody, req.body);
  const rule = { ...body, sources: prepareSources(body.sources), destination: prepareDestination(body.destination, body.httpCode) };
  await assertNoLoop(rule);
  const created = await RedirectModel.create({ ...rule, updatedBy: req.admin?._id });
  res.status(201).json({ item: toItem(created.toObject()) });
});

redirectRouter.patch('/:id', async (req, res) => {
  const body = validate(patchBody, req.body);
  const rule = await RedirectModel.findById(req.params.id);
  if (!rule) throw ApiError.notFound('Redirect not found');

  const httpCode = body.httpCode ?? rule.httpCode;
  const next = {
    sources: body.sources ? prepareSources(body.sources) : rule.toObject().sources,
    destination: prepareDestination(body.destination ?? rule.destination ?? '', httpCode),
    httpCode,
  };
  // Switching a rule off must always work, even if it currently loops.
  if ((body.status ?? rule.status) === 'active') await assertNoLoop(next, rule.id);

  rule.set({ ...body, ...next, updatedBy: req.admin?._id });
  await rule.save();
  res.json({ item: toItem(rule.toObject()) });
});

redirectRouter.delete('/:id', async (req, res) => {
  const item = await RedirectModel.findByIdAndDelete(req.params.id);
  if (!item) throw ApiError.notFound('Redirect not found');
  res.json({ ok: true });
});
