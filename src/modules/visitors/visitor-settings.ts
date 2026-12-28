import { isIP } from 'node:net';
import { getSetting, putSetting } from '../settings/setting.model.js';

/** Settings of Admin → Visitors (`Setting` key `visitors`). IP masking has no switch: it is always on. */
const KEY = 'visitors';
const CACHE_MS = 30_000;

export interface VisitorSettings {
  enabled: boolean;
  trackBots: boolean;
  /** Visits from these addresses are not recorded. An address ending in .0 covers its whole group of 256. */
  excludedIps: string[];
  /** Pages at or below these paths are not recorded. */
  excludedPaths: string[];
  /** Visits older than this many days are deleted; 0 keeps them forever. */
  retentionDays: number;
}

const DEFAULTS: VisitorSettings = { enabled: true, trackBots: true, excludedIps: [], excludedPaths: ['/admin', '/api'], retentionDays: 180 };

let cache: { value: VisitorSettings; at: number } | null = null;

export async function getVisitorSettings(fresh = false): Promise<VisitorSettings> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const { updatedAt: _u, ...saved } = (await getSetting<Partial<VisitorSettings>>(KEY)) ?? {};
  void _u;
  const value = { ...DEFAULTS, ...saved };
  cache = { value, at: Date.now() };
  return value;
}

export async function saveVisitorSettings(patch: Partial<VisitorSettings>, updatedBy?: unknown): Promise<VisitorSettings> {
  const next = { ...(await getVisitorSettings(true)), ...patch };
  await putSetting(KEY, next, updatedBy);
  cache = { value: next, at: Date.now() };
  return next;
}

/** Drops the part of an IP that points at one person: the last number (IPv4) or everything after the /48 (IPv6). */
export function maskIp(raw: string): string {
  const ip = raw.trim().replace(/^::ffff:(?=\d+\.)/i, '');
  if (isIP(ip) === 4) return ip.replace(/\.\d+$/, '.0');
  if (isIP(ip) !== 6) return '';
  const [head = '', tail] = ip.split('%')[0]!.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = [...left, ...Array.from({ length: Math.max(0, 8 - left.length - right.length) }, () => '0'), ...right];
  return `${groups.slice(0, 3).map((g) => (parseInt(g, 16) || 0).toString(16)).join(':')}::`;
}

export const isExcludedIp = (ip: string, excluded: string[]) => Boolean(ip) && (excluded.includes(ip) || excluded.includes(maskIp(ip)));

/** Matches whole path parts, so `/admin` doesn't hide `/administration`. */
export function isExcludedPath(path: string, prefixes: string[]): boolean {
  return prefixes.some((p) => {
    const prefix = p.replace(/\/+$/, '');
    return Boolean(prefix) && (path === prefix || path.startsWith(`${prefix}/`));
  });
}
