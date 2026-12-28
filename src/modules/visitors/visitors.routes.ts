import { isIP } from 'node:net';
import { Router } from 'express';
import type { PipelineStage } from 'mongoose';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { ApiError } from '../../utils/ApiError.js';
import { pageOf } from '../../utils/query.js';
import { validate } from '../../utils/validate.js';
import { VisitModel } from './visit.model.js';
import { aiPlatform, aiPurpose } from './visitor-classify.js';
import {
  HUMAN_ONLY,
  bucketKeys,
  buildMatch,
  dateKey,
  filterSchema,
  resolveRange,
  sessionStages,
  topBy,
  totalsOf,
  totalsStages,
} from './visitor-query.js';
import { getVisitorSettings, maskIp, saveVisitorSettings } from './visitor-settings.js';

/** Admin → Visitors (`visitors` permission): reports, CSV export, settings and clean-up. */
export const visitorRouter = Router();

/** GET /overview — every number and chart on the main screen, in one call. */
visitorRouter.get('/overview', async (req, res) => {
  const f = validate(filterSchema, req.query);
  const r = resolveRange(f);
  const match = buildMatch(f, r.from, r.to);
  const format = r.unit === 'hour' ? '%Y-%m-%dT%H' : r.unit === 'day' ? '%Y-%m-%d' : '%Y-%m';

  const [main] = await VisitModel.aggregate([
    { $match: match },
    {
      $facet: {
        totals: totalsStages,
        sessions: sessionStages,
        series: [
          {
            $group: {
              _id: { $dateToString: { date: '$createdAt', format, timezone: r.tz } },
              pageviews: { $sum: 1 },
              visitors: { $addToSet: '$visitorId' },
            },
          },
          { $project: { _id: 0, t: '$_id', pageviews: 1, visitors: { $size: '$visitors' } } },
        ],
        pages: [
          {
            $group: {
              _id: '$path',
              title: { $last: '$title' },
              pageviews: { $sum: 1 },
              visitors: { $addToSet: '$visitorId' },
              durSum: { $sum: '$duration' },
              durN: { $sum: { $cond: [{ $gt: ['$duration', 0] }, 1, 0] } },
              entries: { $sum: { $cond: ['$isEntry', 1, 0] } },
            },
          },
          {
            $project: {
              _id: 0,
              path: '$_id',
              title: 1,
              pageviews: 1,
              entries: 1,
              visitors: { $size: '$visitors' },
              avgDuration: { $cond: [{ $gt: ['$durN', 0] }, { $round: [{ $divide: ['$durSum', '$durN'] }, 0] }, 0] },
            },
          },
          { $sort: { pageviews: -1 } },
          { $limit: 50 },
        ],
        sources: [
          { $match: { isEntry: true } },
          { $group: { _id: { source: '$source', type: '$sourceType' }, sessions: { $addToSet: '$sessionId' }, visitors: { $addToSet: '$visitorId' } } },
          { $project: { _id: 0, name: '$_id.source', type: '$_id.type', sessions: { $size: '$sessions' }, visitors: { $size: '$visitors' } } },
          { $sort: { sessions: -1 } },
          { $limit: 30 },
        ],
        sourceTypes: [
          { $match: { isEntry: true } },
          { $group: { _id: '$sourceType', sessions: { $addToSet: '$sessionId' } } },
          { $project: { _id: 0, name: '$_id', sessions: { $size: '$sessions' } } },
          { $sort: { sessions: -1 } },
        ],
        referrers: [
          { $match: { isEntry: true, referrerHost: { $ne: '' }, sourceType: { $ne: 'internal' } } },
          { $group: { _id: '$referrerHost', sessions: { $addToSet: '$sessionId' } } },
          { $project: { _id: 0, name: '$_id', sessions: { $size: '$sessions' } } },
          { $sort: { sessions: -1 } },
          { $limit: 20 },
        ],
        campaigns: [
          { $match: { isEntry: true, utmCampaign: { $ne: '' } } },
          {
            $group: {
              _id: { c: '$utmCampaign', s: '$utmSource', m: '$utmMedium' },
              sessions: { $addToSet: '$sessionId' },
              converted: { $sum: { $cond: ['$converted', 1, 0] } },
            },
          },
          { $project: { _id: 0, campaign: '$_id.c', source: '$_id.s', medium: '$_id.m', sessions: { $size: '$sessions' }, converted: 1 } },
          { $sort: { sessions: -1 } },
          { $limit: 20 },
        ],
        countries: topBy('country', 60),
        cities: [
          { $match: { city: { $ne: '' } } },
          { $group: { _id: { city: '$city', country: '$country', region: '$region' }, visitors: { $addToSet: '$visitorId' }, pageviews: { $sum: 1 } } },
          { $project: { _id: 0, name: '$_id.city', country: '$_id.country', region: '$_id.region', visitors: { $size: '$visitors' }, pageviews: 1 } },
          { $sort: { visitors: -1 } },
          { $limit: 30 },
        ],
        devices: topBy('device', 6),
        browsers: topBy('browser', 12),
        os: topBy('os', 12),
        languages: topBy('language', 12),
        screens: topBy('screen', 12),
        newVsReturning: [
          { $match: { isEntry: true } },
          { $group: { _id: '$isNewVisitor', sessions: { $addToSet: '$sessionId' } } },
          { $project: { _id: 0, isNew: '$_id', sessions: { $size: '$sessions' } } },
        ],
        heatmap: [
          {
            $group: {
              _id: { d: { $dayOfWeek: { date: '$createdAt', timezone: r.tz } }, h: { $hour: { date: '$createdAt', timezone: r.tz } } },
              n: { $sum: 1 },
            },
          },
          { $project: { _id: 0, day: '$_id.d', hour: '$_id.h', n: 1 } },
        ],
      },
    },
  ]);

  const [prev] = await VisitModel.aggregate([
    { $match: buildMatch(f, r.prevFrom, r.prevTo) },
    { $facet: { totals: totalsStages, sessions: sessionStages } },
  ]);

  const [bots] = await VisitModel.aggregate([
    { $match: buildMatch({ ...f, kind: 'bot', device: undefined, browser: undefined, os: undefined }, r.from, r.to, 'bot') },
    {
      $facet: {
        total: [{ $count: 'n' }],
        byName: [
          { $group: { _id: { name: '$botName', category: '$botCategory' }, hits: { $sum: 1 }, last: { $max: '$createdAt' }, pages: { $addToSet: '$path' } } },
          { $project: { _id: 0, name: '$_id.name', category: '$_id.category', hits: 1, last: 1, pages: { $size: '$pages' } } },
          { $sort: { hits: -1 } },
          { $limit: 40 },
        ],
        byCategory: [
          { $group: { _id: '$botCategory', hits: { $sum: 1 } } },
          { $project: { _id: 0, name: '$_id', hits: 1 } },
          { $sort: { hits: -1 } },
        ],
        pages: [
          { $group: { _id: '$path', hits: { $sum: 1 }, ai: { $sum: { $cond: [{ $eq: ['$botCategory', 'ai'] }, 1, 0] } } } },
          { $project: { _id: 0, path: '$_id', hits: 1, ai: 1 } },
          { $sort: { hits: -1 } },
          { $limit: 20 },
        ],
        series: [
          {
            $group: {
              _id: { $dateToString: { date: '$createdAt', format, timezone: r.tz } },
              hits: { $sum: 1 },
              ai: { $sum: { $cond: [{ $eq: ['$botCategory', 'ai'] }, 1, 0] } },
            },
          },
          { $project: { _id: 0, t: '$_id', hits: 1, ai: 1 } },
        ],
      },
    },
  ]);

  // Gap-free series.
  const keys = bucketKeys(r.from, r.to, r.unit, r.tz);
  const byKey = new Map<string, { pageviews: number; visitors: number }>(
    (main.series as { t: string; pageviews: number; visitors: number }[]).map((s) => [s.t, s]),
  );
  const botByKey = new Map<string, { hits: number; ai: number }>(
    (bots.series as { t: string; hits: number; ai: number }[]).map((s) => [s.t, s]),
  );
  const series = keys.map((t) => ({
    t,
    pageviews: byKey.get(t)?.pageviews ?? 0,
    visitors: byKey.get(t)?.visitors ?? 0,
    bots: botByKey.get(t)?.hits ?? 0,
    ai: botByKey.get(t)?.ai ?? 0,
  }));

  res.json({
    item: {
      range: { from: r.from, to: r.to, unit: r.unit, tz: r.tz },
      totals: { ...totalsOf(main.totals[0], main.sessions[0]), bots: bots.total[0]?.n ?? 0 },
      previous: totalsOf(prev.totals[0], prev.sessions[0]),
      series,
      pages: main.pages,
      sources: main.sources,
      sourceTypes: main.sourceTypes,
      referrers: main.referrers,
      campaigns: main.campaigns,
      countries: main.countries,
      cities: main.cities,
      devices: main.devices,
      browsers: main.browsers,
      os: main.os,
      languages: main.languages,
      screens: main.screens,
      newVsReturning: main.newVsReturning,
      heatmap: main.heatmap,
      bots: { byName: bots.byName, byCategory: bots.byCategory, pages: bots.pages },
    },
  });
});

/** GET /live — who is on the site in the last five minutes. */
visitorRouter.get('/live', async (_req, res) => {
  const since = new Date(Date.now() - 5 * 60_000);
  const minuteAgo = new Date(Date.now() - 30 * 60_000);
  const [visitors, perMinute, bots] = await Promise.all([
    VisitModel.aggregate([
      { $match: { createdAt: { $gte: since }, kind: 'human' } },
      { $sort: { createdAt: 1 } },
      {
        $group: {
          _id: '$visitorId',
          sessionId: { $last: '$sessionId' },
          path: { $last: '$path' },
          title: { $last: '$title' },
          at: { $last: '$createdAt' },
          pages: { $sum: 1 },
          ip: { $last: '$ip' },
          country: { $last: '$country' },
          city: { $last: '$city' },
          region: { $last: '$region' },
          latitude: { $last: '$latitude' },
          longitude: { $last: '$longitude' },
          device: { $last: '$device' },
          browser: { $last: '$browser' },
          os: { $last: '$os' },
          source: { $first: '$source' },
          sourceType: { $first: '$sourceType' },
          isNewVisitor: { $first: '$isNewVisitor' },
        },
      },
      { $sort: { at: -1 } },
      { $limit: 100 },
      { $project: { _id: 0, visitorId: '$_id', sessionId: 1, path: 1, title: 1, at: 1, pages: 1, ip: 1, country: 1, city: 1, region: 1, latitude: 1, longitude: 1, device: 1, browser: 1, os: 1, source: 1, sourceType: 1, isNewVisitor: 1 } },
    ]),
    VisitModel.aggregate([
      { $match: { createdAt: { $gte: minuteAgo }, kind: 'human' } },
      { $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%dT%H:%M' } }, n: { $sum: 1 } } },
      { $project: { _id: 0, t: '$_id', n: 1 } },
      { $sort: { t: 1 } },
    ]),
    VisitModel.aggregate([
      { $match: { createdAt: { $gte: since }, kind: 'bot' } },
      { $sort: { createdAt: 1 } },
      { $group: { _id: '$botName', category: { $last: '$botCategory' }, path: { $last: '$path' }, at: { $last: '$createdAt' }, hits: { $sum: 1 } } },
      { $project: { _id: 0, name: '$_id', category: 1, path: 1, at: 1, hits: 1 } },
      { $sort: { at: -1 } },
      { $limit: 30 },
    ]),
  ]);

  // Pad the per-minute series to 30 points, oldest first.
  const counts = new Map((perMinute as { t: string; n: number }[]).map((m) => [m.t, m.n]));
  const minutes: { t: string; n: number }[] = [];
  for (let i = 29; i >= 0; i--) {
    const t = new Date(Date.now() - i * 60_000).toISOString().slice(0, 16);
    minutes.push({ t, n: counts.get(t) ?? 0 });
  }

  res.json({ item: { visitors, minutes, bots, at: new Date() } });
});

/**
 * GET /map — visitors across the United States: per state (with the top page
 * and leads), per city (with an average position for the dot),
 * and how many came from outside the US.
 */
visitorRouter.get('/map', async (req, res) => {
  const f = validate(filterSchema, req.query);
  const r = resolveRange(f);
  const all = buildMatch({ ...f, country: undefined }, r.from, r.to);
  const us = { ...all, country: 'US' };

  const [main] = await VisitModel.aggregate([
    { $match: all },
    {
      $facet: {
        totals: [{ $group: { _id: null, visitors: { $addToSet: '$visitorId' } } }, { $project: { _id: 0, visitors: { $size: '$visitors' } } }],
        countries: topBy('country', 40),
        states: [
          { $match: { country: 'US', region: { $ne: '' } } },
          {
            $group: {
              _id: '$region',
              code: { $last: '$regionCode' },
              visitors: { $addToSet: '$visitorId' },
              sessions: { $addToSet: '$sessionId' },
              converted: { $addToSet: { $cond: ['$converted', '$sessionId', '$$REMOVE'] } },
              pageviews: { $sum: 1 },
              mobile: { $sum: { $cond: [{ $eq: ['$device', 'mobile'] }, 1, 0] } },
              durSum: { $sum: '$duration' },
              durN: { $sum: { $cond: [{ $gt: ['$duration', 0] }, 1, 0] } },
            },
          },
          {
            $project: {
              _id: 0,
              name: '$_id',
              code: 1,
              visitors: { $size: '$visitors' },
              sessions: { $size: '$sessions' },
              conversions: { $size: '$converted' },
              pageviews: 1,
              mobileShare: { $cond: [{ $gt: ['$pageviews', 0] }, { $divide: ['$mobile', '$pageviews'] }, 0] },
              avgDuration: { $cond: [{ $gt: ['$durN', 0] }, { $round: [{ $divide: ['$durSum', '$durN'] }, 0] }, 0] },
            },
          },
          { $sort: { visitors: -1 } },
        ],
        statePages: [
          { $match: { country: 'US', region: { $ne: '' } } },
          { $group: { _id: { s: '$region', p: '$path' }, n: { $sum: 1 } } },
          { $sort: { n: -1 } },
          { $group: { _id: '$_id.s', page: { $first: '$_id.p' }, views: { $first: '$n' } } },
          { $project: { _id: 0, name: '$_id', page: 1, views: 1 } },
        ],
        stateSources: [
          { $match: { country: 'US', region: { $ne: '' }, isEntry: true } },
          { $group: { _id: { s: '$region', src: '$source' }, n: { $sum: 1 } } },
          { $sort: { n: -1 } },
          { $group: { _id: '$_id.s', source: { $first: '$_id.src' } } },
          { $project: { _id: 0, name: '$_id', source: 1 } },
        ],
        cities: [
          { $match: { country: 'US', city: { $ne: '' } } },
          {
            $group: {
              _id: { city: '$city', region: '$region' },
              visitors: { $addToSet: '$visitorId' },
              pageviews: { $sum: 1 },
              lat: { $avg: '$latitude' },
              lon: { $avg: '$longitude' },
            },
          },
          { $project: { _id: 0, name: '$_id.city', region: '$_id.region', visitors: { $size: '$visitors' }, pageviews: 1, lat: 1, lon: 1 } },
          { $sort: { visitors: -1 } },
          { $limit: 300 },
        ],
      },
    },
  ]);

  const usTotal = await VisitModel.aggregate([
    { $match: us },
    { $group: { _id: null, visitors: { $addToSet: '$visitorId' }, unknown: { $addToSet: { $cond: [{ $eq: ['$region', ''] }, '$visitorId', '$$REMOVE'] } } } },
    { $project: { _id: 0, visitors: { $size: '$visitors' }, unknown: { $size: '$unknown' } } },
  ]);

  const pages = new Map((main.statePages as { name: string; page: string; views: number }[]).map((p) => [p.name, p]));
  const sources = new Map((main.stateSources as { name: string; source: string }[]).map((p) => [p.name, p.source]));
  res.json({
    item: {
      totals: {
        visitors: main.totals[0]?.visitors ?? 0,
        usVisitors: usTotal[0]?.visitors ?? 0,
        usUnknownState: usTotal[0]?.unknown ?? 0,
      },
      states: (main.states as { name: string }[]).map((s) => ({
        ...s,
        topPage: pages.get(s.name)?.page ?? '',
        topSource: sources.get(s.name) ?? '',
      })),
      cities: main.cities,
      countries: main.countries,
    },
  });
});

/**
 * GET /ai — everything AI: crawlers by product and purpose (training, search
 * index, live answers), people the assistants sent to the site, and the leads
 * those people sent.
 */
visitorRouter.get('/ai', async (req, res) => {
  const f = validate(filterSchema, req.query);
  const r = resolveRange(f);
  const format = dateKey(r);
  const botMatch = (from: Date, to: Date) => ({
    ...buildMatch({ ...f, ...HUMAN_ONLY, sourceType: undefined, source: undefined, converted: undefined }, from, to, 'bot'),
    botCategory: 'ai',
  });
  const refMatch = (from: Date, to: Date) => ({
    ...buildMatch({ ...f, sourceType: undefined }, from, to, 'human'),
    sourceType: 'ai',
    isEntry: true,
  });

  const [[bots], [refs], allSessions, [prevBots], prevRefs] = await Promise.all([
    VisitModel.aggregate([
      { $match: botMatch(r.from, r.to) },
      {
        $facet: {
          byName: [
            { $group: { _id: '$botName', hits: { $sum: 1 }, pages: { $addToSet: '$path' }, last: { $max: '$createdAt' } } },
            { $project: { _id: 0, name: '$_id', hits: 1, pages: { $size: '$pages' }, last: 1 } },
            { $sort: { hits: -1 } },
          ],
          pages: [
            { $group: { _id: '$path', hits: { $sum: 1 }, bots: { $addToSet: '$botName' }, last: { $max: '$createdAt' } } },
            { $project: { _id: 0, path: '$_id', hits: 1, bots: 1, last: 1 } },
            { $sort: { hits: -1 } },
            { $limit: 25 },
          ],
          pagesTotal: [{ $group: { _id: '$path' } }, { $count: 'n' }],
          series: [
            { $group: { _id: { t: { $dateToString: { date: '$createdAt', format, timezone: r.tz } }, b: '$botName' }, n: { $sum: 1 } } },
            { $project: { _id: 0, t: '$_id.t', name: '$_id.b', n: 1 } },
          ],
          recent: [
            { $sort: { createdAt: -1 } },
            { $limit: 20 },
            { $project: { _id: 0, at: '$createdAt', name: '$botName', path: 1 } },
          ],
        },
      },
    ]),
    VisitModel.aggregate([
      { $match: refMatch(r.from, r.to) },
      {
        $facet: {
          bySource: [
            {
              $group: {
                _id: '$source',
                sessions: { $addToSet: '$sessionId' },
                visitors: { $addToSet: '$visitorId' },
                leads: { $addToSet: { $cond: ['$converted', '$sessionId', '$$REMOVE'] } },
                last: { $max: '$createdAt' },
              },
            },
            { $project: { _id: 0, name: '$_id', sessions: { $size: '$sessions' }, visitors: { $size: '$visitors' }, leads: { $size: '$leads' }, last: 1 } },
            { $sort: { sessions: -1 } },
          ],
          landing: [
            { $group: { _id: '$path', sessions: { $addToSet: '$sessionId' }, leads: { $addToSet: { $cond: ['$converted', '$sessionId', '$$REMOVE'] } }, sources: { $addToSet: '$source' } } },
            { $project: { _id: 0, path: '$_id', sessions: { $size: '$sessions' }, leads: { $size: '$leads' }, sources: 1 } },
            { $sort: { sessions: -1 } },
            { $limit: 15 },
          ],
          series: [
            { $group: { _id: { $dateToString: { date: '$createdAt', format, timezone: r.tz } }, sessions: { $addToSet: '$sessionId' } } },
            { $project: { _id: 0, t: '$_id', n: { $size: '$sessions' } } },
          ],
          recent: [
            { $sort: { createdAt: -1 } },
            { $limit: 20 },
            { $project: { _id: 0, at: '$createdAt', name: '$source', path: 1, sessionId: 1, city: 1, region: 1, country: 1, device: 1, converted: 1 } },
          ],
        },
      },
    ]),
    VisitModel.aggregate([
      { $match: { ...buildMatch({ ...f, sourceType: undefined }, r.from, r.to, 'human'), isEntry: true } },
      { $group: { _id: '$sessionId' } },
      { $count: 'n' },
    ]),
    VisitModel.aggregate([{ $match: botMatch(r.prevFrom, r.prevTo) }, { $group: { _id: '$botName', n: { $sum: 1 } } }]).then((rows) => [rows]),
    VisitModel.aggregate([
      { $match: refMatch(r.prevFrom, r.prevTo) },
      { $group: { _id: null, sessions: { $addToSet: '$sessionId' }, leads: { $addToSet: { $cond: ['$converted', '$sessionId', '$$REMOVE'] } } } },
      { $project: { _id: 0, sessions: { $size: '$sessions' }, leads: { $size: '$leads' } } },
    ]),
  ]);

  type BotRow = { name: string; hits: number; pages: number; last: Date };
  type SrcRow = { name: string; sessions: number; visitors: number; leads: number; last: Date };
  const botRows = (bots.byName as BotRow[]).map((b) => ({ ...b, platform: aiPlatform(b.name), purpose: aiPurpose(b.name) }));
  const srcRows = refs.bySource as SrcRow[];

  // One row per AI product: crawls by purpose, visitors sent, leads.
  const platforms = new Map<string, { name: string; crawls: number; training: number; search: number; user: number; sessions: number; visitors: number; leads: number; last: Date | null }>();
  const plat = (name: string) => {
    let p = platforms.get(name);
    if (!p) platforms.set(name, (p = { name, crawls: 0, training: 0, search: 0, user: 0, sessions: 0, visitors: 0, leads: 0, last: null }));
    return p;
  };
  const later = (a: Date | null, b: Date) => (!a || b > a ? b : a);
  for (const b of botRows) {
    const p = plat(b.platform);
    p.crawls += b.hits;
    p[b.purpose] += b.hits;
    p.last = later(p.last, b.last);
  }
  for (const s of srcRows) {
    const p = plat(aiPlatform(s.name));
    p.sessions += s.sessions;
    p.visitors += s.visitors;
    p.leads += s.leads;
    p.last = later(p.last, s.last);
  }

  // Gap-free series: crawls, live answers (user fetches) and visitors sent.
  const keys = bucketKeys(r.from, r.to, r.unit, r.tz);
  const crawlBy = new Map<string, { crawls: number; user: number }>();
  for (const row of bots.series as { t: string; name: string; n: number }[]) {
    const c = crawlBy.get(row.t) ?? { crawls: 0, user: 0 };
    c.crawls += row.n;
    if (aiPurpose(row.name) === 'user') c.user += row.n;
    crawlBy.set(row.t, c);
  }
  const refBy = new Map((refs.series as { t: string; n: number }[]).map((x) => [x.t, x.n]));
  const series = keys.map((t) => ({ t, crawls: crawlBy.get(t)?.crawls ?? 0, user: crawlBy.get(t)?.user ?? 0, visits: refBy.get(t) ?? 0 }));

  const sum = <T>(rows: T[], pick: (x: T) => number) => rows.reduce((n, x) => n + pick(x), 0);
  const prevBotRows = prevBots as { _id: string; n: number }[];
  const recent = [
    ...(bots.recent as { at: Date; name: string; path: string }[]).map((x) => ({ ...x, kind: 'crawl' as const, platform: aiPlatform(x.name), purpose: aiPurpose(x.name) })),
    ...(refs.recent as { at: Date; name: string; path: string }[]).map((x) => ({ ...x, kind: 'visit' as const, platform: aiPlatform(x.name) })),
  ]
    .sort((a, b) => +new Date(b.at) - +new Date(a.at))
    .slice(0, 25);

  res.json({
    item: {
      range: { from: r.from, to: r.to, unit: r.unit, tz: r.tz },
      totals: {
        crawls: sum(botRows, (b) => b.hits),
        userFetches: sum(botRows.filter((b) => b.purpose === 'user'), (b) => b.hits),
        searchCrawls: sum(botRows.filter((b) => b.purpose === 'search'), (b) => b.hits),
        trainingCrawls: sum(botRows.filter((b) => b.purpose === 'training'), (b) => b.hits),
        pagesCrawled: bots.pagesTotal[0]?.n ?? 0,
        sessions: sum(srcRows, (s) => s.sessions),
        visitors: sum(srcRows, (s) => s.visitors),
        leads: sum(srcRows, (s) => s.leads),
        allSessions: allSessions[0]?.n ?? 0,
        platforms: platforms.size,
      },
      previous: {
        crawls: sum(prevBotRows, (b) => b.n),
        userFetches: sum(prevBotRows.filter((b) => aiPurpose(b._id) === 'user'), (b) => b.n),
        sessions: prevRefs[0]?.sessions ?? 0,
        leads: prevRefs[0]?.leads ?? 0,
      },
      platforms: [...platforms.values()].sort((a, b) => b.sessions * 50 + b.crawls - (a.sessions * 50 + a.crawls)),
      bots: botRows,
      sources: srcRows.map((s) => ({ ...s, platform: aiPlatform(s.name) })),
      pages: (bots.pages as { path: string; hits: number; bots: string[]; last: Date }[]).map((p) => ({
        path: p.path,
        hits: p.hits,
        last: p.last,
        platforms: [...new Set(p.bots.map(aiPlatform))],
      })),
      landing: refs.landing,
      series,
      recent,
    },
  });
});

/**
 * GET /leads — the lead generator: which sources, pages, devices and places
 * turn visits into leads, a funnel, and the latest leads.
 */
visitorRouter.get('/leads', async (req, res) => {
  const f = validate(filterSchema, req.query);
  const r = resolveRange(f);
  const format = dateKey(r);

  // One row per visit (session), with where it came from and how it ended.
  const sessionRows = (from: Date, to: Date): PipelineStage[] => [
    { $match: buildMatch({ ...f, converted: undefined }, from, to, 'human') },
    { $sort: { createdAt: 1 } },
    {
      $group: {
        _id: '$sessionId',
        start: { $first: '$createdAt' },
        source: { $first: '$source' },
        sourceType: { $first: '$sourceType' },
        landing: { $first: '$path' },
        device: { $first: '$device' },
        city: { $first: '$city' },
        region: { $first: '$region' },
        country: { $first: '$country' },
        campaign: { $first: '$utmCampaign' },
        isNew: { $first: '$isNewVisitor' },
        pages: { $sum: 1 },
        duration: { $sum: '$duration' },
        converted: { $max: '$converted' },
        leadForm: { $max: '$leadForm' },
        leadAt: { $max: '$leadAt' },
        leadPath: { $max: { $cond: [{ $gt: ['$leadForm', ''] }, '$path', ''] } },
        // Visits that reached the booking page.
        bookingPage: { $max: { $cond: [{ $eq: ['$path', '/book'] }, 1, 0] } },
      },
    },
    { $addFields: { engaged: { $or: [{ $gte: ['$pages', 2] }, { $gte: ['$duration', 30] }, '$converted'] } } },
  ];
  const leadsOf = { $sum: { $cond: ['$converted', 1, 0] } };
  const by = (field: string, limit = 20, extra: PipelineStage.FacetPipelineStage[] = []): PipelineStage.FacetPipelineStage[] => [
    ...extra,
    { $group: { _id: `$${field}`, sessions: { $sum: 1 }, leads: leadsOf } },
    { $project: { _id: 0, name: '$_id', sessions: 1, leads: 1 } },
    { $sort: { leads: -1, sessions: -1 } },
    { $limit: limit },
  ];
  const totals: PipelineStage.FacetPipelineStage[] = [
    {
      $group: {
        _id: null,
        sessions: { $sum: 1 },
        engaged: { $sum: { $cond: ['$engaged', 1, 0] } },
        bookingPage: { $sum: '$bookingPage' },
        leads: leadsOf,
        leadPages: { $sum: { $cond: ['$converted', '$pages', 0] } },
        leadDuration: { $sum: { $cond: ['$converted', '$duration', 0] } },
      },
    },
    { $project: { _id: 0 } },
  ];

  const [[main], [prev]] = await Promise.all([
    VisitModel.aggregate([
      ...sessionRows(r.from, r.to),
      {
        $facet: {
          totals,
          sources: [
            { $group: { _id: { s: '$source', t: '$sourceType' }, sessions: { $sum: 1 }, leads: leadsOf } },
            { $project: { _id: 0, name: '$_id.s', type: '$_id.t', sessions: 1, leads: 1 } },
            { $sort: { leads: -1, sessions: -1 } },
            { $limit: 30 },
          ],
          types: by('sourceType', 10),
          landing: by('landing', 15),
          leadPages: by('leadPath', 15, [{ $match: { converted: true, leadPath: { $ne: '' } } }]),
          forms: by('leadForm', 5, [{ $match: { converted: true } }]),
          devices: by('device', 6),
          cities: [
            { $match: { city: { $ne: '' } } },
            { $group: { _id: { c: '$city', r: '$region', k: '$country' }, sessions: { $sum: 1 }, leads: leadsOf } },
            { $project: { _id: 0, name: '$_id.c', region: '$_id.r', country: '$_id.k', sessions: 1, leads: 1 } },
            { $sort: { leads: -1, sessions: -1 } },
            { $limit: 12 },
          ],
          newVsReturning: by('isNew', 2),
          campaigns: by('campaign', 12, [{ $match: { campaign: { $ne: '' } } }]),
          series: [
            { $group: { _id: { $dateToString: { date: '$start', format, timezone: r.tz } }, sessions: { $sum: 1 }, leads: leadsOf } },
            { $project: { _id: 0, t: '$_id', sessions: 1, leads: 1 } },
          ],
          recent: [
            { $match: { converted: true } },
            { $sort: { leadAt: -1, start: -1 } },
            { $limit: 30 },
            {
              $project: {
                _id: 0,
                sessionId: '$_id',
                at: { $ifNull: ['$leadAt', '$start'] },
                start: 1,
                source: 1,
                sourceType: 1,
                landing: 1,
                leadPath: 1,
                leadForm: 1,
                device: 1,
                city: 1,
                region: 1,
                country: 1,
                pages: 1,
                duration: 1,
                isNew: 1,
                campaign: 1,
              },
            },
          ],
        },
      },
    ]),
    VisitModel.aggregate([...sessionRows(r.prevFrom, r.prevTo), { $facet: { totals } }]),
  ]);

  const keys = bucketKeys(r.from, r.to, r.unit, r.tz);
  const byKey = new Map((main.series as { t: string; sessions: number; leads: number }[]).map((x) => [x.t, x]));
  const empty = { sessions: 0, engaged: 0, bookingPage: 0, leads: 0, leadPages: 0, leadDuration: 0 };

  res.json({
    item: {
      range: { from: r.from, to: r.to, unit: r.unit, tz: r.tz },
      totals: main.totals[0] ?? empty,
      previous: prev.totals[0] ?? empty,
      series: keys.map((t) => ({ t, sessions: byKey.get(t)?.sessions ?? 0, leads: byKey.get(t)?.leads ?? 0 })),
      sources: main.sources,
      types: main.types,
      landing: main.landing,
      leadPages: main.leadPages,
      forms: main.forms,
      devices: main.devices,
      cities: main.cities,
      newVsReturning: main.newVsReturning,
      campaigns: main.campaigns,
      recent: main.recent,
    },
  });
});

const sessionsSchema = filterSchema.extend({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.enum(['recent', 'oldest', 'pages', 'duration']).default('recent'),
});

/** GET /sessions — one row per visit (session), newest first. */
visitorRouter.get('/sessions', async (req, res) => {
  const f = validate(sessionsSchema, req.query);
  const r = resolveRange(f);
  const match = buildMatch(f, r.from, r.to);
  const sort: Record<string, 1 | -1> =
    f.sort === 'oldest' ? { start: 1 } : f.sort === 'pages' ? { pages: -1, end: -1 } : f.sort === 'duration' ? { duration: -1, end: -1 } : { end: -1 };

  const [result] = await VisitModel.aggregate([
    { $match: match },
    { $sort: { createdAt: 1 } },
    {
      $group: {
        _id: '$sessionId',
        visitorId: { $first: '$visitorId' },
        kind: { $first: '$kind' },
        start: { $min: '$createdAt' },
        end: { $max: '$createdAt' },
        pages: { $sum: 1 },
        duration: { $sum: '$duration' },
        entry: { $first: '$path' },
        exit: { $last: '$path' },
        paths: { $push: '$path' },
        ip: { $first: '$ip' },
        country: { $first: '$country' },
        city: { $first: '$city' },
        region: { $first: '$region' },
        device: { $first: '$device' },
        browser: { $first: '$browser' },
        browserVersion: { $first: '$browserVersion' },
        os: { $first: '$os' },
        osVersion: { $first: '$osVersion' },
        screen: { $first: '$screen' },
        language: { $first: '$language' },
        source: { $first: '$source' },
        sourceType: { $first: '$sourceType' },
        referrer: { $first: '$referrer' },
        utmCampaign: { $first: '$utmCampaign' },
        botName: { $first: '$botName' },
        botCategory: { $first: '$botCategory' },
        isNewVisitor: { $first: '$isNewVisitor' },
        converted: { $max: '$converted' },
      },
    },
    { $sort: sort },
    {
      $facet: {
        items: [
          { $skip: (f.page - 1) * f.limit },
          { $limit: f.limit },
          { $addFields: { sessionId: '$_id', paths: { $slice: ['$paths', 8] } } },
          { $project: { _id: 0 } },
        ],
        total: [{ $count: 'n' }],
      },
    },
  ]);

  res.json(pageOf(f, result.total[0]?.n ?? 0, result.items));
});

/** GET /sessions/:id — the full journey of one visit, and the visitor's history. */
visitorRouter.get('/sessions/:id', async (req, res) => {
  const sessionId = String(req.params.id);
  const views = await VisitModel.find({ sessionId }).sort({ createdAt: 1 }).limit(500).lean();
  if (!views.length) throw ApiError.notFound('Visit not found');
  const visitorId = views[0]!.visitorId;
  const [history] = await VisitModel.aggregate([
    { $match: { visitorId } },
    {
      $group: {
        _id: null,
        firstSeen: { $min: '$createdAt' },
        lastSeen: { $max: '$createdAt' },
        sessions: { $addToSet: '$sessionId' },
        pageviews: { $sum: 1 },
        converted: { $max: '$converted' },
      },
    },
    { $project: { _id: 0, firstSeen: 1, lastSeen: 1, sessions: { $size: '$sessions' }, pageviews: 1, converted: 1 } },
  ]);
  const otherSessions = await VisitModel.aggregate([
    { $match: { visitorId, sessionId: { $ne: sessionId } } },
    { $group: { _id: '$sessionId', start: { $min: '$createdAt' }, pages: { $sum: 1 }, source: { $first: '$source' } } },
    { $sort: { start: -1 } },
    { $limit: 10 },
    { $project: { _id: 0, sessionId: '$_id', start: 1, pages: 1, source: 1 } },
  ]);
  res.json({
    item: {
      views: views.map(({ _id, ...v }) => ({ id: String(_id), ...v })),
      visitor: { visitorId, ...(history ?? {}), otherSessions },
    },
  });
});

function csvCell(v: unknown): string {
  let s = v instanceof Date ? v.toISOString() : String(v ?? '');
  // Page titles, referrers and campaigns come from outside: never let a spreadsheet run them as a formula.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** GET /export — page views in the range as CSV (max 50,000 rows). */
visitorRouter.get('/export', async (req, res) => {
  const f = validate(filterSchema, req.query);
  const r = resolveRange(f);
  const rows = await VisitModel.find(buildMatch(f, r.from, r.to)).sort({ createdAt: -1 }).limit(50_000).lean();
  const cols = [
    'createdAt', 'kind', 'path', 'title', 'ip', 'country', 'region', 'city', 'device', 'browser', 'browserVersion',
    'os', 'osVersion', 'source', 'sourceType', 'referrer', 'utmSource', 'utmMedium', 'utmCampaign', 'botName',
    'botCategory', 'duration', 'isEntry', 'isNewVisitor', 'converted', 'screen', 'language', 'visitorId', 'sessionId', 'userAgent',
  ] as const;
  const lines = [cols.join(',')];
  for (const row of rows) lines.push(cols.map((c) => csvCell((row as unknown as Record<string, unknown>)[c])).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename='visitors-${new Date().toISOString().slice(0, 10)}.csv'`);
  res.send(lines.join('\n'));
});

/* ─── settings and clean-up ─── */

visitorRouter.get('/settings', async (_req, res) => {
  const [settings, stored, oldest] = await Promise.all([
    getVisitorSettings(true),
    VisitModel.estimatedDocumentCount(),
    VisitModel.findOne().sort({ createdAt: 1 }).select('createdAt').lean(),
  ]);
  res.json({ item: { settings, stored, oldest: oldest?.createdAt ?? null, secured: Boolean(env.TRACKING_SECRET) } });
});

const ipAddress = z.string().trim().refine((v) => isIP(v) !== 0, { error: (i) => `“${String(i.input).slice(0, 60)}” is not an IP address` });

const settingsBody = z.object({
  enabled: z.boolean().optional(),
  trackBots: z.boolean().optional(),
  excludedIps: z.array(ipAddress).max(200).optional(),
  excludedPaths: z.array(z.string().trim().max(200)).max(100).optional(),
  retentionDays: z.number().int().min(0).max(3650).optional(),
});

visitorRouter.patch('/settings', async (req, res) => {
  const body = validate(settingsBody, req.body);
  if (body.excludedIps) body.excludedIps = [...new Set(body.excludedIps)];
  if (body.excludedPaths) {
    body.excludedPaths = [...new Set(body.excludedPaths.filter(Boolean).map((p) => (p.startsWith('/') ? p : `/${p}`)))];
  }
  res.json({ item: await saveVisitorSettings(body, req.admin?._id) });
});

/** Stop recording an address, and optionally delete its visits. Stored addresses are masked, so this covers the group of 256 around it. */
visitorRouter.post('/exclude-ip', async (req, res) => {
  const { ip, purge } = validate(z.object({ ip: ipAddress, purge: z.boolean().default(false) }), req.body);
  const { excludedIps } = await getVisitorSettings(true);
  const next = await saveVisitorSettings({ excludedIps: [...new Set([...excludedIps, ip])] }, req.admin?._id);
  const removed = purge ? (await VisitModel.deleteMany({ ip: maskIp(ip) })).deletedCount : 0;
  res.json({ excludedIps: next.excludedIps, removed });
});

/** Everything recorded for one visitor. */
visitorRouter.delete('/visitor/:visitorId', async (req, res) => {
  const r = await VisitModel.deleteMany({ visitorId: String(req.params.visitorId) });
  res.json({ count: r.deletedCount });
});

/** All visits, or with `?before=` only the older ones. A date that can't be read deletes nothing. */
visitorRouter.delete('/clear', async (req, res) => {
  const { before } = validate(z.object({ before: z.iso.datetime('Invalid date').optional() }), req.query);
  const r = await VisitModel.deleteMany(before ? { createdAt: { $lt: new Date(before) } } : {});
  res.json({ count: r.deletedCount });
});
