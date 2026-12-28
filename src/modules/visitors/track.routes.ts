import { createHmac } from 'node:crypto';
import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { SITE_SECRET_HEADER, isFromSite } from '../../middleware/siteSecret.js';
import { usState } from './us-states.js';
import { VisitModel } from './visit.model.js';
import { classifySource, parseUserAgent } from './visitor-classify.js';
import { getVisitorSettings, isExcludedIp, isExcludedPath, maskIp } from './visitor-settings.js';

/**
 * Where the website sends page views. The browser posts to the website's own
 * `/api/track`, which adds the visitor's IP, browser and location and forwards
 * it here with the shared secret; bots are reported by the website server.
 */
export const publicVisitorRouter = Router();

const str = (max: number) => z.string().trim().max(max * 4).optional().transform((v) => (v ?? '').slice(0, max));

const trackBody = z.object({
  type: z.enum(['pageview', 'leave', 'lead']).default('pageview'),
  /** For a lead: which website form was sent. */
  form: str(40),
  via: z.enum(['client', 'server']).default('client'),
  id: z.string().max(40).optional(),
  duration: z.number().min(0).max(60 * 60 * 6).optional(),
  visitorId: str(64),
  sessionId: str(64),
  path: str(500),
  title: str(300),
  referrer: str(500),
  entry: z.boolean().optional(),
  isNew: z.boolean().optional(),
  utm: z.object({ source: str(120), medium: str(120), campaign: str(200), term: str(200), content: str(200) }).partial().optional(),
  gclid: z.boolean().optional(),
  fbclid: z.boolean().optional(),
  msclkid: z.boolean().optional(),
  screen: str(20),
  language: str(20),
  touch: z.boolean().optional(),
  ip: str(64),
  userAgent: str(400),
  siteHost: str(200),
  geo: z
    .object({
      country: str(4),
      city: str(120),
      region: str(120),
      regionCode: str(10),
      continent: str(4),
      postalCode: str(20),
      timezone: str(64),
      latitude: z.number().min(-90).max(90).nullable().optional(),
      longitude: z.number().min(-180).max(180).nullable().optional(),
    })
    .partial()
    .optional(),
});

interface TrackResult {
  tracked: boolean;
  reason?: string;
  id?: string;
}

/** Stops one address from filling the database. Real visitors never get near it. */
const trackLimiter = rateLimit({
  windowMs: 60_000,
  limit: 240,
  keyGenerator: (req) => maskIp(String((req.body as { ip?: unknown } | undefined)?.ip ?? '')) || 'unknown',
  handler: (_req, res) => void res.json({ tracked: false, reason: 'busy' }),
  standardHeaders: false,
  legacyHeaders: false,
});

/** Keyed, so a stored id can't be turned back into an address by trying them all. */
const anonymousId = (ip: string, userAgent: string) => createHmac('sha256', `visitors:${env.JWT_SECRET}`).update(`${ip}|${userAgent}`).digest('hex').slice(0, 24);

/** Always answers 200: tracking must never show up as an error on the website. */
publicVisitorRouter.post('/track', trackLimiter, async (req, res) => {
  const result = await track(req).catch((err: unknown): TrackResult => {
    console.error('Visit not recorded:', err instanceof Error ? err.message : err);
    return { tracked: false, reason: 'error' };
  });
  res.json(result);
});

async function track(req: Request): Promise<TrackResult> {
  if (env.TRACKING_SECRET && !isFromSite(req.headers[SITE_SECRET_HEADER])) return { tracked: false, reason: 'forbidden' };
  const parsed = trackBody.safeParse(req.body);
  if (!parsed.success) return { tracked: false, reason: 'invalid' };
  const body = parsed.data;

  if (body.type === 'leave') {
    if (!body.id || !/^[a-f0-9]{24}$/i.test(body.id) || !body.duration) return { tracked: false, reason: 'invalid' };
    await VisitModel.updateOne({ _id: body.id }, { $max: { duration: Math.round(body.duration) } });
    return { tracked: true };
  }
  if (body.type === 'lead') return markLead(body.sessionId, body.path, body.form);

  const config = await getVisitorSettings();
  if (!config.enabled) return { tracked: false, reason: 'disabled' };
  const path = body.path.startsWith('/') ? body.path : `/${body.path}`;
  if (isExcludedPath(path, config.excludedPaths)) return { tracked: false, reason: 'excluded' };
  // Compared before masking, so a full address in the settings hides just that one.
  if (isExcludedIp(body.ip, config.excludedIps)) return { tracked: false, reason: 'excluded-ip' };

  const screenW = Number(body.screen.split('x')[0]) || undefined;
  const ua = parseUserAgent(body.userAgent, { touch: body.touch, screenW });

  // Bots are counted by the server, people by the page script. Anything else is a
  // duplicate (a crawler that runs scripts) and is dropped.
  if (ua.isBot !== (body.via === 'server')) return { tracked: false, reason: 'duplicate' };
  if (ua.isBot && !config.trackBots) return { tracked: false, reason: 'bots-off' };

  const source = classifySource({
    referrer: body.referrer,
    siteHost: body.siteHost,
    utmSource: body.utm?.source,
    utmMedium: body.utm?.medium,
    gclid: body.gclid,
    fbclid: body.fbclid,
    msclkid: body.msclkid,
  });

  // Bots have no browser storage: one id per address and agent, one visit per hour.
  const anonymous = anonymousId(body.ip, body.userAgent);
  const visitorId = ua.isBot ? anonymous : body.visitorId || anonymous;
  const sessionId = ua.isBot ? `${anonymous}-${new Date().toISOString().slice(0, 13)}` : body.sessionId || visitorId;

  const geo = body.geo ?? {};
  const country = (geo.country ?? '').toUpperCase().replace(/^XX$|^T1$/, '');
  // US states are stored by full name whichever form the headers used, so the map can match them.
  const state = country === 'US' ? usState(geo.region ?? '', geo.regionCode ?? '') : { name: geo.region ?? '', code: geo.regionCode ?? '' };

  const doc = await VisitModel.create({
    visitorId,
    sessionId,
    kind: ua.isBot ? 'bot' : 'human',
    path,
    title: body.title,
    referrer: source.sourceType === 'internal' ? '' : body.referrer,
    referrerHost: source.referrerHost,
    source: source.source,
    sourceType: source.sourceType,
    utmSource: body.utm?.source ?? '',
    utmMedium: body.utm?.medium ?? '',
    utmCampaign: body.utm?.campaign ?? '',
    utmTerm: body.utm?.term ?? '',
    utmContent: body.utm?.content ?? '',
    ip: maskIp(body.ip),
    country,
    city: geo.city ?? '',
    region: state.name,
    regionCode: state.code.toUpperCase(),
    continent: geo.continent ?? '',
    postalCode: geo.postalCode ?? '',
    timezone: geo.timezone ?? '',
    latitude: geo.latitude ?? null,
    longitude: geo.longitude ?? null,
    device: ua.device,
    browser: ua.browser,
    browserVersion: ua.browserVersion,
    os: ua.os,
    osVersion: ua.osVersion,
    botName: ua.botName,
    botCategory: ua.botCategory,
    userAgent: body.userAgent,
    screen: body.screen,
    language: body.language,
    isEntry: ua.isBot || Boolean(body.entry) || source.sourceType !== 'internal',
    isNewVisitor: Boolean(body.isNew),
  });

  void deleteExpired(config.retentionDays);
  return { tracked: true, id: String(doc._id) };
}

/** Marks a visit as one that sent a form, and the page it was sent from. */
async function markLead(sessionId: string, path: string, form: string): Promise<TrackResult> {
  if (!sessionId) return { tracked: false, reason: 'invalid' };
  await VisitModel.updateMany({ sessionId }, { $set: { converted: true } });
  const latest = (filter: Record<string, string>) => VisitModel.findOne(filter, { _id: 1 }).sort({ createdAt: -1 }).lean();
  const at = (path && (await latest({ sessionId, path }))) || (await latest({ sessionId }));
  if (!at) return { tracked: false, reason: 'unknown-visit' };
  await VisitModel.updateOne({ _id: at._id }, { $set: { leadForm: form || 'contact', leadAt: new Date() } });
  return { tracked: true };
}

const CLEANUP_EVERY_MS = 6 * 3_600_000;
let lastCleanup = 0;

/** Deletes visits past the retention period, at most every six hours. */
async function deleteExpired(days: number) {
  if (days <= 0 || Date.now() - lastCleanup < CLEANUP_EVERY_MS) return;
  lastCleanup = Date.now();
  await VisitModel.deleteMany({ createdAt: { $lt: new Date(Date.now() - days * 86_400_000) } }).catch(() => undefined);
}
