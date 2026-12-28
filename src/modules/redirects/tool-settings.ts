import { getSetting, putSetting } from '../settings/setting.model.js';
import type { RedirectMatchType } from './redirect.model.js';

/** Settings shared by the 404 monitor and the redirect engine (`Setting` key `linkTools`). */
const KEY = 'linkTools';

export const MONITOR_MODES = ['simple', 'advanced'] as const;
/** What happens to a missing page that no rule matched. */
export const FALLBACK_BEHAVIORS = ['default', 'homepage', 'custom'] as const;

export interface LinkToolSettings {
  monitorEnabled: boolean;
  /** simple = URL and hit count; advanced = referrer and browser too. */
  monitorMode: (typeof MONITOR_MODES)[number];
  ignoreQueryString: boolean;
  /** Most rows kept (0 = no limit); the oldest are trimmed. */
  logLimit: number;
  excludePaths: { pattern: string; matchType: RedirectMatchType }[];
  /** Master switch for rules and the fallback. */
  redirectsEnabled: boolean;
  fallbackBehavior: (typeof FALLBACK_BEHAVIORS)[number];
  fallbackCustomUrl: string;
}

const DEFAULTS: LinkToolSettings = {
  monitorEnabled: true,
  monitorMode: 'simple',
  ignoreQueryString: true,
  logLimit: 5000,
  // The bot probes every public site gets.
  excludePaths: [
    { pattern: '/wp-admin', matchType: 'start' },
    { pattern: '/wp-login', matchType: 'start' },
    { pattern: '.php', matchType: 'end' },
    { pattern: '.env', matchType: 'end' },
  ],
  redirectsEnabled: true,
  fallbackBehavior: 'default',
  fallbackCustomUrl: '',
};

export async function getLinkToolSettings(): Promise<LinkToolSettings> {
  const saved = await getSetting<Partial<LinkToolSettings>>(KEY);
  const { updatedAt: _u, ...values } = saved ?? {};
  void _u;
  return { ...DEFAULTS, ...values };
}

export async function saveLinkToolSettings(patch: Partial<LinkToolSettings>, updatedBy?: unknown): Promise<LinkToolSettings> {
  const next = { ...(await getLinkToolSettings()), ...patch };
  await putSetting(KEY, next, updatedBy);
  return next;
}
