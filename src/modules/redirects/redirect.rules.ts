import { env } from '../../config/env.js';
import { ApiError } from '../../utils/ApiError.js';
import { normalisePath, normalisePattern, resolveRedirect, safeRegExp, type MatchableSource } from './redirect-matcher.js';
import { isGone, RedirectModel } from './redirect.model.js';

export interface RuleDraft {
  sources: MatchableSource[];
  destination: string;
  httpCode: number;
  preserveQuery?: boolean;
}

/** Clean the patterns an admin typed (pasted URLs lose their domain) and reject broken ones. */
export function prepareSources(sources: MatchableSource[]): MatchableSource[] {
  const cleaned = sources
    .map((s) => ({ pattern: normalisePattern(s.pattern, s.matchType), matchType: s.matchType, ignoreCase: s.ignoreCase }))
    .filter((s) => s.pattern);
  if (!cleaned.length) throw ApiError.badRequest('Enter at least one URL to redirect from');
  for (const s of cleaned) {
    if (s.matchType === 'regex' && !safeRegExp(s.pattern, s.ignoreCase)) throw ApiError.badRequest(`This regular expression isn’t valid: ${s.pattern}`);
  }
  return cleaned;
}

/** `new-page` → `/new-page`; only site paths and http(s) links are allowed. */
export function prepareDestination(input: string, httpCode: number): string {
  if (isGone(httpCode)) return '';
  const value = input.trim();
  if (!value) throw ApiError.badRequest('Enter where to send visitors');
  if (/^https?:\/\/[^/\s]+/i.test(value)) return value;
  if (/^[a-z][a-z\d+.-]*:/i.test(value) || value.startsWith('//')) throw ApiError.badRequest('Use a path on this site (/new-page) or a full https:// link');
  return value.startsWith('/') ? value : `/${value}`;
}

const bareHost = (h: string) => h.replace(/^www\./i, '').toLowerCase();
const siteHosts = () => new Set([bareHost(new URL(env.appUrl).host)]);

/** The path a destination has on this website, or null when it leaves it. */
function sitePath(destination: string): { path: string; search: string } | null {
  try {
    const url = new URL(destination, 'http://site.local');
    if (url.host !== 'site.local' && !siteHosts().has(bareHost(url.host))) return null;
    return { path: normalisePath(url.pathname), search: url.search };
  } catch {
    return null;
  }
}

/**
 * Follows the destination through the live rules (with `draft` in place of the
 * saved version `id`) and rejects it when visitors would go round in circles.
 */
export async function assertNoLoop(draft: RuleDraft, id?: string): Promise<void> {
  if (isGone(draft.httpCode)) return;
  const others = await RedirectModel.find({ status: 'active', ...(id ? { _id: { $ne: id } } : {}) }).sort({ updatedAt: -1 }).lean();
  // A saved rule becomes the most recently updated one, so it is checked first.
  const rules: RuleDraft[] = [draft, ...(others as unknown as RuleDraft[])];

  let next = sitePath(draft.destination);
  for (let hop = 0; next && hop < 10; hop++) {
    const match = resolveRedirect(next.path, next.search, rules);
    if (!match || isGone(match.httpCode)) return;
    if (match.rule === draft) {
      throw ApiError.badRequest(
        hop === 0
          ? 'The destination matches this rule’s own “from” pattern, so visitors would loop. Make the pattern more exact or pick another destination.'
          : 'Another rule sends the destination back here, so visitors would loop. Change or switch off that rule first.',
      );
    }
    next = sitePath(match.destination);
  }
  if (next) throw ApiError.badRequest('This destination runs through too many other redirects. Point it at the final page.');
}
