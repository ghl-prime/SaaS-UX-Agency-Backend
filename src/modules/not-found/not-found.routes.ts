import { Router } from 'express';
import type { SortOrder } from 'mongoose';
import { z } from 'zod';
import { siteSecret } from '../../middleware/siteSecret.js';
import { ApiError } from '../../utils/ApiError.js';
import { objectId, pageOf, pagingQuery, searchFilter, skipFor, toItem } from '../../utils/query.js';
import { validate } from '../../utils/validate.js';
import { isExcluded, normalisePath, normalisePattern } from '../redirects/redirect-matcher.js';
import { REDIRECT_MATCH_TYPES, RedirectModel } from '../redirects/redirect.model.js';
import { assertNoLoop, prepareDestination, prepareSources } from '../redirects/redirect.rules.js';
import { FALLBACK_BEHAVIORS, getLinkToolSettings, MONITOR_MODES, saveLinkToolSettings, type LinkToolSettings } from '../redirects/tool-settings.js';
import { NotFoundLogModel } from './not-found.model.js';

// MongoDB rejects index keys over ~1 KB, and bots probe very long URLs.
const MAX_URI = 500;

/** Where a missing page goes when no rule matched, or null to show the 404 page. */
function fallbackTarget(s: LinkToolSettings): string | null {
  if (!s.redirectsEnabled) return null;
  if (s.fallbackBehavior === 'homepage') return '/';
  if (s.fallbackBehavior === 'custom') return s.fallbackCustomUrl || null;
  return null;
}

async function trimLog(limit: number) {
  if (limit <= 0) return;
  const excess = (await NotFoundLogModel.estimatedDocumentCount()) - limit;
  if (excess <= 0) return;
  const stale = await NotFoundLogModel.find().sort({ lastAccessedAt: 1 }).limit(excess).select('_id').lean();
  await NotFoundLogModel.deleteMany({ _id: { $in: stale.map((s) => s._id) } });
}

// ───────── Website ─────────

export const publicNotFoundRouter = Router();

const logBody = z.object({
  uri: z.string().trim().min(1).max(4000),
  referrer: z.string().trim().max(4000).default(''),
  userAgent: z.string().trim().max(2000).default(''),
});

/** Record one missing page. The reply also says where to send the visitor, if a fallback is set. */
publicNotFoundRouter.post('/log', siteSecret, async (req, res) => {
  const settings = await getLinkToolSettings();
  const fallback = fallbackTarget(settings);
  if (!settings.monitorEnabled) {
    res.json({ logged: false, reason: 'disabled', fallback });
    return;
  }

  const body = validate(logBody, req.body);
  let url: URL;
  try {
    url = new URL(body.uri, 'http://site.local');
  } catch {
    throw ApiError.badRequest('Invalid address');
  }
  const path = normalisePath(url.pathname);
  if (isExcluded(path, url.search, settings.excludePaths)) {
    res.json({ logged: false, reason: 'excluded', fallback });
    return;
  }

  const uri = (settings.ignoreQueryString ? path : `${path}${url.search}`).slice(0, MAX_URI);
  const record = () =>
    NotFoundLogModel.findOneAndUpdate(
      { uri },
      {
        $inc: { hits: 1 },
        $set: {
          lastAccessedAt: new Date(),
          ...(settings.monitorMode === 'advanced' ? { referrer: body.referrer.slice(0, 500), userAgent: body.userAgent.slice(0, 300) } : {}),
        },
      },
      { upsert: true, returnDocument: 'after' },
    );
  // Two first visits at the same moment can both try to insert; the second one then updates.
  const log = await record().catch((err: { code?: number }) => {
    if (err.code === 11000) return record();
    throw err;
  });

  // Its redirect was deleted or switched off, so the page is broken again.
  if (log?.isResolved && log.resolvedRedirect && !(await RedirectModel.exists({ _id: log.resolvedRedirect, status: 'active' }))) {
    await NotFoundLogModel.updateOne({ _id: log._id }, { $set: { isResolved: false, resolvedRedirect: null } });
  }
  await trimLog(settings.logLimit);
  res.json({ logged: true, fallback });
});

// ───────── Admin (`notFound` permission) ─────────

export const notFoundRouter = Router();

const listQuery = pagingQuery.extend({
  search: z.string().optional(),
  sort: z.enum(['recent', 'oldest', 'hits', 'uri']).default('recent'),
  isResolved: z.enum(['true', 'false']).optional(),
});

const SORTS: Record<z.infer<typeof listQuery>['sort'], Record<string, SortOrder>> = {
  recent: { lastAccessedAt: -1 },
  oldest: { lastAccessedAt: 1 },
  hits: { hits: -1, lastAccessedAt: -1 },
  uri: { uri: 1 },
};

notFoundRouter.get('/', async (req, res) => {
  const q = validate(listQuery, req.query);
  const filter = { ...(q.isResolved ? { isResolved: q.isResolved === 'true' } : {}), ...searchFilter(q.search, ['uri', 'referrer']) };
  const [items, total] = await Promise.all([
    NotFoundLogModel.find(filter).sort(SORTS[q.sort]).skip(skipFor(q)).limit(q.limit).lean(),
    NotFoundLogModel.countDocuments(filter),
  ]);
  res.json(pageOf(q, total, items.map(toItem)));
});

notFoundRouter.get('/stats', async (_req, res) => {
  const [all, open] = await Promise.all([NotFoundLogModel.countDocuments(), NotFoundLogModel.countDocuments({ isResolved: false })]);
  res.json({ all, open, resolved: all - open });
});

notFoundRouter.get('/settings', async (_req, res) => {
  res.json({ item: await getLinkToolSettings() });
});

const settingsBody = z.object({
  monitorEnabled: z.boolean().optional(),
  monitorMode: z.enum(MONITOR_MODES).optional(),
  ignoreQueryString: z.boolean().optional(),
  logLimit: z.number().int('Use a whole number').min(0).max(1_000_000).optional(),
  excludePaths: z
    .array(z.object({ pattern: z.string().trim().max(500), matchType: z.enum(REDIRECT_MATCH_TYPES).default('contains') }))
    .max(200)
    .optional(),
  redirectsEnabled: z.boolean().optional(),
  fallbackBehavior: z.enum(FALLBACK_BEHAVIORS).optional(),
  fallbackCustomUrl: z.string().trim().max(1000).optional(),
});

notFoundRouter.patch('/settings', async (req, res) => {
  const body = validate(settingsBody, req.body);
  if (body.excludePaths) {
    body.excludePaths = body.excludePaths.map((e) => ({ ...e, pattern: normalisePattern(e.pattern, e.matchType) })).filter((e) => e.pattern);
  }
  if (body.fallbackBehavior === 'custom') body.fallbackCustomUrl = prepareDestination(body.fallbackCustomUrl ?? '', 302);
  res.json({ item: await saveLinkToolSettings(body, req.admin?._id) });
});

notFoundRouter.delete('/clear', async (_req, res) => {
  const r = await NotFoundLogModel.deleteMany({});
  res.json({ count: r.deletedCount });
});

const bulkBody = z.object({
  ids: z.array(objectId).min(1, 'Select at least one entry').max(200),
  action: z.enum(['delete', 'resolve', 'unresolve']),
});

notFoundRouter.post('/bulk', async (req, res) => {
  const { ids, action } = validate(bulkBody, req.body);
  const filter = { _id: { $in: ids } };
  if (action === 'delete') {
    const r = await NotFoundLogModel.deleteMany(filter);
    res.json({ count: r.deletedCount });
    return;
  }
  const r = await NotFoundLogModel.updateMany(filter, { $set: action === 'resolve' ? { isResolved: true } : { isResolved: false, resolvedRedirect: null } });
  res.json({ count: r.modifiedCount });
});

const fixBody = z.object({
  destination: z.string().trim().min(1, 'Enter where to send visitors').max(2000),
  httpCode: z.literal([301, 302, 307]).default(301),
});

/** The "fix this" button: an exact rule from the logged URL, and the entry is resolved. */
notFoundRouter.post('/:id/redirect', async (req, res) => {
  const body = validate(fixBody, req.body);
  const log = await NotFoundLogModel.findById(req.params.id);
  if (!log) throw ApiError.notFound('Log entry not found');

  const rule = {
    sources: prepareSources([{ pattern: log.uri, matchType: 'exact', ignoreCase: true }]),
    destination: prepareDestination(body.destination, body.httpCode),
    httpCode: body.httpCode,
  };
  await assertNoLoop(rule);
  const redirect = await RedirectModel.create({ ...rule, note: `Created from the 404 monitor (${log.hits} ${log.hits === 1 ? 'hit' : 'hits'})`, updatedBy: req.admin?._id });

  log.isResolved = true;
  log.resolvedRedirect = redirect._id;
  await log.save();
  res.status(201).json({ item: toItem(log.toObject()), redirect: toItem(redirect.toObject()) });
});

notFoundRouter.delete('/:id', async (req, res) => {
  const item = await NotFoundLogModel.findByIdAndDelete(req.params.id);
  if (!item) throw ApiError.notFound('Log entry not found');
  res.json({ ok: true });
});
