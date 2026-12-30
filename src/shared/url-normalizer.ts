import { applyDomainQueryRule, findMatchingDomainRule, stripWwwPrefix } from './domain-rules';
import type { NormalizeUrlOptions, UrlMatchMode } from './types';

export const TRACKING_PARAMS = new Set<string>([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'yclid',
  'igshid',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'vero_id',
  'ref_src',
  'ref_url',
]);

const IGNORED_URLS = new Set<string>([
  'about:blank',
  'chrome://newtab',
  'chrome://newtab/',
  'edge://newtab',
  'edge://newtab/',
  'chrome://new-tab-page',
  'chrome://new-tab-page/',
]);

export function normalizeTabUrl(
  rawUrl: string,
  mode: UrlMatchMode,
  options?: NormalizeUrlOptions
): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (IGNORED_URLS.has(lower)) return null;

  if (mode === 'exact') {
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        // Canonicalize only scheme and hostname casing without altering raw path/query/hash or trailing slash
        const schemeEnd = trimmed.indexOf('://') + 3;
        const rest = trimmed.slice(schemeEnd);
        const delimIdx = rest.search(/[/?#]/);
        const authority = delimIdx === -1 ? rest : rest.slice(0, delimIdx);
        const suffix = delimIdx === -1 ? '' : rest.slice(delimIdx);
        const atIdx = authority.lastIndexOf('@');
        if (atIdx !== -1) {
          const userinfo = authority.slice(0, atIdx + 1);
          const hostPart = authority.slice(atIdx + 1).toLowerCase();
          return `${parsed.protocol}//${userinfo}${hostPart}${suffix}`;
        }
        return `${parsed.protocol}//${authority.toLowerCase()}${suffix}`;
      } catch {
        return trimmed;
      }
    }
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const isHttp =
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.origin !== 'null';

  if (isHttp) {
    const lowerHost = parsed.hostname.toLowerCase();
    const strippedHost = stripWwwPrefix(lowerHost);
    if (strippedHost !== parsed.hostname) {
      parsed.hostname = strippedHost;
    }
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
  }

  if (mode === 'ignore-hash') {
    parsed.hash = '';
    return parsed.toString();
  }

  if (mode === 'strip-tracking') {
    parsed.hash = '';
    const matchedRule = isHttp
      ? findMatchingDomainRule(parsed.hostname, options?.domainQueryRules)
      : null;
    if (matchedRule) {
      applyDomainQueryRule(parsed.searchParams, matchedRule);
      return parsed.toString();
    }
    const keysToDelete: string[] = [];
    for (const key of parsed.searchParams.keys()) {
      const lowerKey = key.toLowerCase();
      if (lowerKey.startsWith('utm_') || TRACKING_PARAMS.has(lowerKey)) {
        keysToDelete.push(key);
      }
    }
    for (const key of keysToDelete) {
      parsed.searchParams.delete(key);
    }
    parsed.searchParams.sort();
    return parsed.toString();
  }

  // ignore-query
  parsed.hash = '';
  if (parsed.origin === 'null') {
    parsed.search = '';
    return parsed.toString();
  }
  const matchedRule = isHttp
    ? findMatchingDomainRule(parsed.hostname, options?.domainQueryRules)
    : null;
  if (matchedRule) {
    applyDomainQueryRule(parsed.searchParams, matchedRule);
  } else {
    parsed.search = '';
  }
  const pathname =
    parsed.pathname.length > 1 && parsed.pathname.endsWith('/')
      ? parsed.pathname.slice(0, -1)
      : parsed.pathname;
  const query = parsed.searchParams.toString();
  return `${parsed.origin}${pathname}${query ? `?${query}` : ''}`;
}

export function extractHostname(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname) {
      return stripWwwPrefix(parsed.hostname.toLowerCase());
    }
    return parsed.protocol.replace(/:$/, '');
  } catch {
    return '';
  }
}

export function isGroupableHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const SAVABLE_PROTOCOLS = new Set<string>([
  'http:',
  'https:',
  'file:',
  'chrome:',
  'edge:',
  'chrome-extension:',
]);
const DESTRUCTIVE_INTERNAL_HOSTS = new Set<string>([
  'quit',
  'restart',
  'crash',
  'hang',
  'kill',
  'inducebrowsercrashforrealz',
]);

export function isSavableTabUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (/\s/.test(trimmed)) return false;
  if (!trimmed.includes('://')) return false;
  if (IGNORED_URLS.has(trimmed.toLowerCase())) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (!SAVABLE_PROTOCOLS.has(protocol)) return false;

  const host = parsed.hostname.toLowerCase();
  if (protocol !== 'file:') {
    if (!host || /^[a-z][a-z0-9+.-]*:\/\/\//i.test(trimmed)) return false;
  }

  if ((protocol === 'chrome:' || protocol === 'edge:') && DESTRUCTIVE_INTERNAL_HOSTS.has(host)) {
    return false;
  }

  return true;
}

export function isOptionsPageUrl(rawUrl: string): boolean {
  try {
    const optionsUrl = globalThis.chrome?.runtime?.getURL?.('options.html');
    return Boolean(
      optionsUrl &&
      (rawUrl === optionsUrl ||
        rawUrl.startsWith(`${optionsUrl}#`) ||
        rawUrl.startsWith(`${optionsUrl}?`))
    );
  } catch {
    return false;
  }
}

export function isDomainWhitelisted(rawUrl: string, whitelist: string[]): boolean {
  if (whitelist.length === 0) return false;
  const hostname = extractHostname(rawUrl);
  if (!hostname) return false;

  for (const rawEntry of whitelist) {
    const entry = stripWwwPrefix(rawEntry.trim().toLowerCase().replace(/\.$/, ''));
    if (!entry) continue;
    if (hostname === entry || hostname.endsWith(`.${entry}`)) {
      return true;
    }
  }
  return false;
}

export function formatDisplayUrl(rawUrl: string, maxLength = 72): string {
  try {
    const parsed = new URL(rawUrl);
    const host = stripWwwPrefix(parsed.hostname.toLowerCase());
    const rest = `${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.search}${parsed.hash}`;
    const full = host ? `${host}${rest}` : rawUrl;
    return full.length > maxLength ? `${full.slice(0, maxLength - 1)}…` : full;
  } catch {
    return rawUrl.length > maxLength ? `${rawUrl.slice(0, maxLength - 1)}…` : rawUrl;
  }
}
