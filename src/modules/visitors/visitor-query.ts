import type { PipelineStage } from 'mongoose';
import { z } from 'zod';
import { ApiError } from '../../utils/ApiError.js';
import { escapeRegex } from '../../utils/query.js';

/** Date ranges, filters and aggregation pieces shared by the Visitors endpoints. */

const RANGES = ['today', 'yesterday', '24h', '7d', '30d', '90d', '12m', 'custom'] as const;

export const filterSchema = z.object({
  range: z.enum(RANGES).default('7d'),
  from: z.string().optional(),
  to: z.string().optional(),
  tz: z.string().max(64).optional(),
  kind: z.enum(['human', 'bot', 'all']).default('human'),
  country: z.string().max(4).optional(),
  city: z.string().max(120).optional(),
  region: z.string().max(120).optional(),
  device: z.string().max(16).optional(),
  browser: z.string().max(60).optional(),
  os: z.string().max(40).optional(),
  source: z.string().max(120).optional(),
  sourceType: z.string().max(20).optional(),
  path: z.string().max(500).optional(),
  botCategory: z.string().max(16).optional(),
  converted: z.enum(['true', 'false']).optional(),
  search: z.string().max(200).optional(),
});
export type VisitFilters = z.infer<typeof filterSchema>;

function safeTz(tz: string | undefined): string {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

/** Midnight of the day containing `date`, in `tz`. */
function startOfDay(date: Date, tz: string): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  const elapsed = (Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second)) * 1000;
  return new Date(Math.floor((date.getTime() - elapsed) / 1000) * 1000);
}

export function resolveRange(f: VisitFilters) {
  const tz = safeTz(f.tz);
  const now = new Date();
  let from: Date;
  let to = now;
  switch (f.range) {
    case 'today':
      from = startOfDay(now, tz);
      break;
    case 'yesterday':
      to = startOfDay(now, tz);
      from = startOfDay(new Date(to.getTime() - 3_600_000), tz);
      break;
    case '24h':
      from = new Date(now.getTime() - 86_400_000);
      break;
    case '30d':
      from = startOfDay(new Date(now.getTime() - 29 * 86_400_000), tz);
      break;
    case '90d':
      from = startOfDay(new Date(now.getTime() - 89 * 86_400_000), tz);
      break;
    case '12m':
      from = startOfDay(new Date(now.getTime() - 364 * 86_400_000), tz);
      break;
    case 'custom': {
      const a = f.from ? new Date(f.from) : null;
      const b = f.to ? new Date(f.to) : null;
      if (!a || Number.isNaN(a.getTime())) throw ApiError.badRequest('A valid start date is required');
      from = a;
      to = b && !Number.isNaN(b.getTime()) ? b : now;
      if (to < from) [from, to] = [to, from];
      // Longer than the longest retention period: no data, only a very slow answer.
      if (to.getTime() - from.getTime() > 3700 * 86_400_000) throw ApiError.badRequest('Pick a shorter period (10 years at most)');
      break;
    }
    default:
      from = startOfDay(new Date(now.getTime() - 6 * 86_400_000), tz);
  }
  const span = to.getTime() - from.getTime();
  const unit: 'hour' | 'day' | 'month' = span <= 2 * 86_400_000 ? 'hour' : span <= 120 * 86_400_000 ? 'day' : 'month';
  return { tz, from, to, unit, prevFrom: new Date(from.getTime() - span), prevTo: from };
}

export function buildMatch(f: VisitFilters, from: Date, to: Date, kindOverride?: 'human' | 'bot' | 'all'): Record<string, unknown> {
  const match: Record<string, unknown> = { createdAt: { $gte: from, $lt: to } };
  const kind = kindOverride ?? f.kind;
  if (kind !== 'all') match.kind = kind;
  if (f.country) match.country = f.country.toUpperCase() === '??' ? '' : f.country.toUpperCase();
  if (f.city) match.city = f.city;
  if (f.region) match.region = f.region;
  if (f.device) match.device = f.device;
  if (f.browser) match.browser = f.browser;
  if (f.os) match.os = f.os;
  if (f.source) match.source = f.source;
  if (f.sourceType) match.sourceType = f.sourceType;
  if (f.path) match.path = f.path;
  if (f.botCategory) match.botCategory = f.botCategory;
  if (f.converted) match.converted = f.converted === 'true';
  if (f.search?.trim()) {
    const re = new RegExp(escapeRegex(f.search.trim()), 'i');
    match.$or = [
      { ip: re },
      { path: re },
      { city: re },
      { region: re },
      { source: re },
      { referrerHost: re },
      { botName: re },
      { visitorId: f.search.trim() },
      { utmCampaign: re },
    ];
  }
  return match;
}

export const totalsStages: PipelineStage.FacetPipelineStage[] = [
  {
    $group: {
      _id: null,
      pageviews: { $sum: 1 },
      visitors: { $addToSet: '$visitorId' },
      durSum: { $sum: '$duration' },
      durN: { $sum: { $cond: [{ $gt: ['$duration', 0] }, 1, 0] } },
      newVisitors: { $addToSet: { $cond: ['$isNewVisitor', '$visitorId', '$$REMOVE'] } },
    },
  },
  {
    $project: {
      _id: 0,
      pageviews: 1,
      visitors: { $size: '$visitors' },
      newVisitors: { $size: '$newVisitors' },
      avgDuration: { $cond: [{ $gt: ['$durN', 0] }, { $divide: ['$durSum', '$durN'] }, 0] },
    },
  },
];

export const sessionStages: PipelineStage.FacetPipelineStage[] = [
  { $group: { _id: '$sessionId', n: { $sum: 1 }, converted: { $max: '$converted' }, dur: { $sum: '$duration' } } },
  {
    $group: {
      _id: null,
      sessions: { $sum: 1 },
      bounces: { $sum: { $cond: [{ $eq: ['$n', 1] }, 1, 0] } },
      conversions: { $sum: { $cond: ['$converted', 1, 0] } },
      sessionDur: { $avg: '$dur' },
      pagesPerSession: { $avg: '$n' },
    },
  },
  { $project: { _id: 0 } },
];

export function topBy(field: string, limit = 12, idName = 'name'): PipelineStage.FacetPipelineStage[] {
  return [
    { $group: { _id: `$${field}`, visitors: { $addToSet: '$visitorId' }, pageviews: { $sum: 1 } } },
    { $project: { _id: 0, [idName]: '$_id', visitors: { $size: '$visitors' }, pageviews: 1 } },
    { $sort: { visitors: -1, pageviews: -1 } },
    { $limit: limit },
  ];
}

interface TotalsRow {
  pageviews?: number;
  visitors?: number;
  newVisitors?: number;
  avgDuration?: number;
}
interface SessionRow {
  sessions?: number;
  bounces?: number;
  conversions?: number;
  sessionDur?: number;
  pagesPerSession?: number;
}

export function totalsOf(t: TotalsRow | undefined, s: SessionRow | undefined) {
  const sessions = s?.sessions ?? 0;
  return {
    pageviews: t?.pageviews ?? 0,
    visitors: t?.visitors ?? 0,
    newVisitors: t?.newVisitors ?? 0,
    avgDuration: Math.round(t?.avgDuration ?? 0),
    sessions,
    bounceRate: sessions ? (s?.bounces ?? 0) / sessions : 0,
    conversions: s?.conversions ?? 0,
    sessionDuration: Math.round(s?.sessionDur ?? 0),
    pagesPerSession: s?.pagesPerSession ?? 0,
  };
}

/** Every bucket key between from and to, so the chart has no gaps. */
export function bucketKeys(from: Date, to: Date, unit: 'hour' | 'day' | 'month', tz: string): string[] {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  });
  const key = (d: Date) => {
    const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
    if (unit === 'month') return `${p.year}-${p.month}`;
    if (unit === 'day') return `${p.year}-${p.month}-${p.day}`;
    return `${p.year}-${p.month}-${p.day}T${p.hour}`;
  };
  const step = unit === 'hour' ? 3_600_000 : 86_400_000 / 4;
  const keys: string[] = [];
  const seen = new Set<string>();
  for (let t = from.getTime(); t < to.getTime(); t += step) {
    const k = key(new Date(t));
    if (!seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  }
  const last = key(new Date(to.getTime() - 1));
  if (!seen.has(last)) keys.push(last);
  return keys;
}

/** Filters that describe a human browser, which a bot row never matches. */
export const HUMAN_ONLY = { device: undefined, browser: undefined, os: undefined } as const;

export function dateKey(r: ReturnType<typeof resolveRange>) {
  return r.unit === 'hour' ? '%Y-%m-%dT%H' : r.unit === 'day' ? '%Y-%m-%d' : '%Y-%m';
}
