/**
 * Redirect matching — shared by the redirects router (its "test a URL" tool)
 * and the 404 monitor (exclusion patterns use the same match types).
 *
 * IMPORTANT: the public site keeps a mirror of this logic, because its
 * middleware is what actually performs the redirect and cannot import from
 * this package. Any change to the matching semantics here must be made there
 * too, or a rule will behave differently in the admin "test" tool than it does
 * in production.
 */

import type { RedirectMatchType } from "./redirect.model.js";

export interface MatchableSource {
  pattern: string;
  matchType: RedirectMatchType;
  ignoreCase: boolean;
}

/**
 * Clean up a pattern typed by an admin.
 *
 * Admins paste whole URLs far more often than bare paths, so strip the origin.
 * `exact` and `start` are forced to a leading slash; `contains`, `end` and
 * `regex` are left alone because ".php" and "\.php$" are valid patterns with
 * no slash.
 */
export function normalisePattern(input: string, matchType: RedirectMatchType): string {
  let pattern = String(input ?? "").trim();
  if (!pattern) return "";

  if (matchType !== "regex") {
    const originMatch = pattern.match(/^https?:\/\/[^/]+(\/.*)?$/i);
    if (originMatch) pattern = originMatch[1] ?? "/";
  }

  if (matchType === "exact" || matchType === "start") {
    if (!pattern.startsWith("/")) pattern = `/${pattern}`;
    // Incoming paths have trailing slashes stripped too, so a rule written as
    // "/old-page/" still fires for "/old-page".
    if (matchType === "exact" && pattern.length > 1 && pattern.endsWith("/")) {
      pattern = pattern.slice(0, -1);
    }
  }

  return pattern;
}

/** Normalise an incoming request path the same way patterns are normalised. */
export function normalisePath(input: string): string {
  let path = String(input ?? "").trim();
  if (!path) return "/";
  if (!path.startsWith("/")) path = `/${path}`;
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path;
}

/** `new RegExp` that never throws — an invalid pattern simply never matches. */
export function safeRegExp(pattern: string, ignoreCase: boolean): RegExp | null {
  try {
    return new RegExp(pattern, ignoreCase ? "i" : "");
  } catch {
    return null;
  }
}

export interface SourceMatch {
  matched: boolean;
  /** Regex capture groups, for `$1`-style destination interpolation. */
  groups?: string[];
}

/**
 * Test one source pattern against a request.
 *
 * A pattern containing "?" is tested against path + search, so an admin can
 * target "/search?q=old" specifically without a separate toggle.
 */
export function matchSource(
  path: string,
  search: string,
  source: MatchableSource,
): SourceMatch {
  const rawPattern = source.pattern ?? "";
  if (!rawPattern) return { matched: false };

  const subject = rawPattern.includes("?") ? `${path}${search}` : path;

  if (source.matchType === "regex") {
    const re = safeRegExp(rawPattern, source.ignoreCase);
    if (!re) return { matched: false };
    const m = re.exec(subject);
    return m ? { matched: true, groups: Array.from(m) } : { matched: false };
  }

  const haystack = source.ignoreCase ? subject.toLowerCase() : subject;
  const needle = source.ignoreCase ? rawPattern.toLowerCase() : rawPattern;

  switch (source.matchType) {
    case "exact":
      return { matched: haystack === needle };
    case "contains":
      return { matched: haystack.includes(needle) };
    case "start":
      return { matched: haystack.startsWith(needle) };
    case "end":
      return { matched: haystack.endsWith(needle) };
    default:
      return { matched: false };
  }
}

export interface RedirectLike {
  sources: MatchableSource[];
  destination: string;
  httpCode: number;
  preserveQuery?: boolean;
}

export interface ResolvedRedirect<T extends RedirectLike> {
  rule: T;
  /** Final destination with `$n` groups and preserved query applied. */
  destination: string;
  httpCode: number;
}

/**
 * First rule whose sources match wins. Callers pass rules in priority order
 * (most recently updated first, the convention `GET /api/public/redirects/active`
 * uses).
 */
export function resolveRedirect<T extends RedirectLike>(
  path: string,
  search: string,
  rules: T[],
): ResolvedRedirect<T> | null {
  const normalised = normalisePath(path);

  for (const rule of rules) {
    for (const source of rule.sources ?? []) {
      const result = matchSource(normalised, search, source);
      if (!result.matched) continue;

      // 410 Gone / 451 have no destination — the status is the answer.
      if (rule.httpCode === 410 || rule.httpCode === 451) {
        return { rule, destination: "", httpCode: rule.httpCode };
      }

      return {
        rule,
        destination: buildDestination(rule, search, result.groups),
        httpCode: rule.httpCode,
      };
    }
  }

  return null;
}

/** Interpolate `$1`…`$9` from regex groups, and optionally carry the query. */
export function buildDestination(
  rule: RedirectLike,
  search: string,
  groups?: string[],
): string {
  let destination = String(rule.destination ?? "").trim();
  if (!destination) return "";

  if (groups && groups.length > 1) {
    destination = destination.replace(/\$(\d)/g, (whole, digit: string) => {
      const idx = Number(digit);
      return groups[idx] !== undefined ? groups[idx] : whole;
    });
  }

  // Only carry the query when the destination has none of its own, otherwise
  // "?a=1" + "?b=2" would produce an invalid double-query URL.
  if (rule.preserveQuery && search && !destination.includes("?")) {
    destination = `${destination}${search}`;
  }

  return destination;
}

/**
 * True when `path` matches any of the 404-monitor exclusion patterns.
 *
 * Fields are read explicitly rather than spread. Callers pass the exclusion
 * list straight off a Mongoose document, and spreading a subdocument copies
 * its internals (`_doc`, `__parentArray`) instead of its fields — which
 * silently produced an empty pattern and matched nothing at all.
 */
export function isExcluded(
  path: string,
  search: string,
  exclusions: { pattern: string; matchType: RedirectMatchType }[],
): boolean {
  const normalised = normalisePath(path);
  return (exclusions ?? []).some(
    (ex) =>
      matchSource(normalised, search, {
        pattern: ex.pattern,
        matchType: ex.matchType,
        ignoreCase: true,
      }).matched,
  );
}
