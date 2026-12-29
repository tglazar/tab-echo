import { foldText, type FuzzyQueryToken, type PreparedFuzzyQuery } from './fuzzy';
import { extractHostname, isGroupableHttpUrl } from './url-normalizer';
import { hasValidLastAccessed, isValidSplitViewId } from './utils';

export type IsFilterValue =
  | 'dup'
  | 'pinned'
  | 'audible'
  | 'discarded'
  | 'frozen'
  | 'split'
  | 'grouped'
  | 'active'
  | 'incognito';

export type InFilterValue = 'group' | 'split';

interface SearchFilterBase {
  negated: boolean;
  raw: string;
  start: number;
  end: number;
}

export type SearchFilterToken =
  | (SearchFilterBase & { kind: 'is'; value: IsFilterValue })
  | (SearchFilterBase & { kind: 'in'; value: InFilterValue })
  | (SearchFilterBase & { kind: 'site'; domain: string })
  | (SearchFilterBase & { kind: 'older'; durationMs: number });

export interface ParsedSearchQuery {
  raw: string;
  filters: SearchFilterToken[];
  textQuery: PreparedFuzzyQuery;
}

export interface SearchFilterTarget {
  url: string;
  pinned?: boolean;
  audible?: boolean;
  discarded?: boolean;
  frozen?: boolean;
  active?: boolean;
  incognito?: boolean;
  groupId?: number;
  splitViewId?: number;
  lastAccessed?: number;
  isDuplicate?: boolean;
}

export const STALE_TAB_THRESHOLD_MS = 7 * 86_400_000;

const DURATION_RE = /^(\d+(?:\.\d+)?)([mhdw])$/i;
const DURATION_MULTIPLIERS: Record<string, number> = {
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 7 * 86_400_000,
};

const IS_FILTER_ALIASES: Record<string, IsFilterValue> = {
  dup: 'dup',
  duplicate: 'dup',
  duplicates: 'dup',
  pinned: 'pinned',
  pin: 'pinned',
  audible: 'audible',
  audio: 'audible',
  discarded: 'discarded',
  sleeping: 'discarded',
  frozen: 'frozen',
  split: 'split',
  splitview: 'split',
  grouped: 'grouped',
  group: 'grouped',
  active: 'active',
  incognito: 'incognito',
};

const IN_FILTER_ALIASES: Record<string, InFilterValue> = {
  group: 'group',
  grouped: 'group',
  split: 'split',
  splitview: 'split',
};

const VALID_HOST_RE = /^(?:\[[0-9a-f:]+\]|[a-z0-9.-]+)$/;

export function parseDurationMs(raw: string): number | null {
  const trimmed = raw.trim();
  const match = DURATION_RE.exec(trimmed);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2]!.toLowerCase();
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const multiplier = DURATION_MULTIPLIERS[unit];
  if (!multiplier) return null;
  const ms = amount * multiplier;
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

export function normalizeSiteFilter(raw: string): string | null {
  let value = raw.trim();
  if (!value || /\s/.test(value)) return null;

  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(value);
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') return null;
    value = value.slice(schemeMatch[0].length);
  }
  if (!value) return null;

  while (value.startsWith('*.')) {
    value = value.slice(2);
  }
  value = value.replace(/^\.+/, '');
  if (!value) return null;

  let parsed: URL;
  try {
    parsed = new URL(`https://${value}`);
  } catch {
    return null;
  }

  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/\.+$/, '');
  if (!host || !VALID_HOST_RE.test(host) || !/[a-z0-9]/.test(host)) return null;
  return host;
}

function tryParseFilterSegment(raw: string, start: number, end: number): SearchFilterToken | null {
  const segment = raw.slice(start, end);
  if (!segment) return null;

  const negated = segment.startsWith('-');
  const body = negated ? segment.slice(1) : segment;
  const colonIdx = body.indexOf(':');
  if (colonIdx <= 0) return null;

  const key = body.slice(0, colonIdx).toLowerCase();
  const val = body.slice(colonIdx + 1);
  if (!val) return null;

  if (key === 'is') {
    const mapped = IS_FILTER_ALIASES[val.toLowerCase()];
    if (!mapped) return null;
    return { kind: 'is', value: mapped, negated, raw: segment, start, end };
  }

  if (key === 'in') {
    const mapped = IN_FILTER_ALIASES[val.toLowerCase()];
    if (!mapped) return null;
    return { kind: 'in', value: mapped, negated, raw: segment, start, end };
  }

  if (key === 'site') {
    const domain = normalizeSiteFilter(val);
    if (!domain) return null;
    return { kind: 'site', domain, negated, raw: segment, start, end };
  }

  if (key === 'older') {
    const durationMs = parseDurationMs(val);
    if (durationMs === null) return null;
    return { kind: 'older', durationMs, negated, raw: segment, start, end };
  }

  return null;
}

export function parseSearchQuery(raw: string): ParsedSearchQuery {
  const filters: SearchFilterToken[] = [];
  const textTokens: FuzzyQueryToken[] = [];
  let inQuotes = false;
  let segStart = -1;

  const flush = (end: number, exact: boolean): void => {
    if (segStart === -1 || end <= segStart) {
      segStart = -1;
      return;
    }
    const start = segStart;
    segStart = -1;

    if (!exact) {
      const filter = tryParseFilterSegment(raw, start, end);
      if (filter) {
        filters.push(filter);
        return;
      }
    }

    const folded = foldText(raw.slice(start, end));
    if (folded.trim().length > 0) {
      textTokens.push({ value: folded, exact });
    }
  };

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch === '"') {
      flush(i, inQuotes);
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && /\s/.test(ch)) {
      flush(i, false);
      continue;
    }
    if (segStart === -1) {
      segStart = i;
    }
  }

  flush(raw.length, inQuotes);

  const textRaw = textTokens
    .map((token) => (token.exact ? `"${token.value}"` : token.value))
    .join(' ');
  return {
    raw,
    filters,
    textQuery: { raw: textRaw, tokens: textTokens },
  };
}

export function hasSearchQuery(raw: string): boolean {
  const parsed = parseSearchQuery(raw);
  return parsed.filters.length > 0 || parsed.textQuery.tokens.length > 0;
}

export function removeFilterToken(raw: string, filter: SearchFilterToken): string {
  const before = raw.slice(0, filter.start).trimEnd();
  const after = raw.slice(filter.end).trimStart();
  if (before && after) return `${before} ${after}`;
  return `${before}${after}`;
}

export function requiresDuplicateLookup(filters: readonly SearchFilterToken[]): boolean {
  return filters.some((filter) => filter.kind === 'is' && filter.value === 'dup');
}

function isSplitFilterToken(filter: SearchFilterToken): boolean {
  return (
    (filter.kind === 'is' && filter.value === 'split') ||
    (filter.kind === 'in' && filter.value === 'split')
  );
}

function isGroupFilterToken(filter: SearchFilterToken): boolean {
  return (
    (filter.kind === 'is' && filter.value === 'grouped') ||
    (filter.kind === 'in' && filter.value === 'group')
  );
}

export function isSameFilter(a: SearchFilterToken, b: SearchFilterToken): boolean {
  if (a.negated !== b.negated) return false;
  if (isSplitFilterToken(a) && isSplitFilterToken(b)) return true;
  if (isGroupFilterToken(a) && isGroupFilterToken(b)) return true;
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'site':
      return b.kind === 'site' && a.domain === b.domain;
    case 'older':
      return b.kind === 'older' && a.durationMs === b.durationMs;
    case 'is':
    case 'in':
      return a.value === (b as typeof a).value;
  }
}

export function findMatchingFilter(
  filters: readonly SearchFilterToken[],
  candidateToken: string
): SearchFilterToken | undefined {
  const candidate = tryParseFilterSegment(candidateToken, 0, candidateToken.length);
  if (!candidate) return undefined;
  return filters.find((filter) => isSameFilter(filter, candidate));
}

export function appendFilterToken(raw: string, token: string): string {
  const parsed = parseSearchQuery(raw);
  if (findMatchingFilter(parsed.filters, token)) {
    return raw.length === 0 || raw.endsWith(' ') ? raw : `${raw} `;
  }
  const trimmedEnd = raw.trimEnd();
  return trimmedEnd.length === 0 ? `${token} ` : `${trimmedEnd} ${token} `;
}

export function toggleFilterToken(raw: string, token: string): { query: string; added: boolean } {
  const parsed = parseSearchQuery(raw);
  const existing = findMatchingFilter(parsed.filters, token);
  if (existing) {
    const next = removeFilterToken(raw, existing);
    return { query: next, added: false };
  }
  return { query: appendFilterToken(raw, token), added: true };
}

export function removeAllFilterTokens(raw: string): string {
  const parsed = parseSearchQuery(raw);
  if (parsed.filters.length === 0) return raw;
  let next = raw;
  for (let i = parsed.filters.length - 1; i >= 0; i -= 1) {
    next = removeFilterToken(next, parsed.filters[i]!);
  }
  return next;
}

export function getActivePositiveOlderFilter(
  filters: readonly SearchFilterToken[]
): (SearchFilterToken & { kind: 'older' }) | undefined {
  let active: (SearchFilterToken & { kind: 'older' }) | undefined;
  for (const filter of filters) {
    if (filter.kind === 'older' && !filter.negated) {
      if (!active || filter.durationMs >= active.durationMs) {
        active = filter;
      }
    }
  }
  return active;
}

export function getMatchedStaleThresholdDays(
  filter: Pick<Extract<SearchFilterToken, { kind: 'older' }>, 'durationMs'>
): 3 | 7 | 30 | null {
  for (const days of [3, 7, 30] as const) {
    if (filter.durationMs === days * DURATION_MULTIPLIERS.d!) {
      return days;
    }
  }
  return null;
}

export function replacePositiveOlderFilter(raw: string, token: string): string {
  const parsed = parseSearchQuery(raw);
  let next = raw;
  for (let i = parsed.filters.length - 1; i >= 0; i -= 1) {
    const filter = parsed.filters[i]!;
    if (filter.kind === 'older' && !filter.negated) {
      next = removeFilterToken(next, filter);
    }
  }
  return appendFilterToken(next, token);
}

export function getTopDomains(
  tabs: readonly { url: string }[],
  limit = 3
): Array<{ domain: string; count: number }> {
  const counts = new Map<string, number>();
  for (const tab of tabs) {
    if (!isGroupableHttpUrl(tab.url)) continue;
    const host = extractHostname(tab.url);
    if (!host) continue;
    counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([domain, count]) => ({ domain, count }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.domain.localeCompare(b.domain);
    })
    .slice(0, limit);
}

function matchesSingleFilter(
  filter: SearchFilterToken,
  target: SearchFilterTarget,
  now: number
): boolean {
  if (filter.kind === 'older') {
    if (!hasValidLastAccessed(target.lastAccessed)) {
      return false;
    }
    const matched = !target.active && now - target.lastAccessed >= filter.durationMs;
    return filter.negated ? !matched : matched;
  }

  let matched = false;
  switch (filter.kind) {
    case 'is':
      switch (filter.value) {
        case 'dup':
          matched = Boolean(target.isDuplicate);
          break;
        case 'pinned':
          matched = Boolean(target.pinned);
          break;
        case 'audible':
          matched = Boolean(target.audible);
          break;
        case 'discarded':
          matched = Boolean(target.discarded);
          break;
        case 'frozen':
          matched = Boolean(target.frozen);
          break;
        case 'split':
          matched = isValidSplitViewId(target.splitViewId);
          break;
        case 'grouped':
          matched = typeof target.groupId === 'number' && target.groupId > -1;
          break;
        case 'active':
          matched = Boolean(target.active);
          break;
        case 'incognito':
          matched = Boolean(target.incognito);
          break;
      }
      break;
    case 'in':
      matched =
        filter.value === 'group'
          ? typeof target.groupId === 'number' && target.groupId > -1
          : isValidSplitViewId(target.splitViewId);
      break;
    case 'site': {
      const host = extractHostname(target.url);
      matched = host !== '' && (host === filter.domain || host.endsWith(`.${filter.domain}`));
      break;
    }
  }

  return filter.negated ? !matched : matched;
}

export function matchesSearchFilters(
  filters: readonly SearchFilterToken[],
  target: SearchFilterTarget,
  now = Date.now()
): boolean {
  for (const filter of filters) {
    if (!matchesSingleFilter(filter, target, now)) return false;
  }
  return true;
}
