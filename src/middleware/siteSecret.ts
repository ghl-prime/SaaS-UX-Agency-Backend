import crypto from 'node:crypto';
import type { RequestHandler } from 'express';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

export const SITE_SECRET_HEADER = 'x-tracking-secret';

const digest = (v: string) => crypto.createHash('sha256').update(v).digest();

/** True when the caller proved it is our own website server (`TRACKING_SECRET` in both apps). */
export function isFromSite(header: string | string[] | undefined): boolean {
  if (!env.TRACKING_SECRET || typeof header !== 'string') return false;
  return crypto.timingSafeEqual(digest(header), digest(env.TRACKING_SECRET));
}

/**
 * Guards the reports the website server sends (404s, redirect hits). Once
 * `TRACKING_SECRET` is set, only the website can write them; without it they
 * stay open so the features still work on a fresh local setup.
 */
export const siteSecret: RequestHandler = (req, _res, next) => {
  if (env.TRACKING_SECRET && !isFromSite(req.headers[SITE_SECRET_HEADER])) throw ApiError.forbidden();
  next();
};
