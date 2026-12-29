import { findMatchingDomainRule } from './domain-rules';
import type { DomainQueryRule, TabEchoSettings, UrlMatchMode } from './types';
import { TRACKING_PARAMS, normalizeTabUrl } from './url-normalizer';

export type UrlTestVerdict = 'empty' | 'invalid' | 'ignored' | 'single' | 'match' | 'different';

export interface UrlNormalizationDetail {
  rawUrl: string;
  normalizedUrl: string | null;
  status: 'empty' | 'invalid' | 'ignored' | 'ok';
  matchedRule: DomainQueryRule | null;
  keptParams: string[];
  strippedParams: string[];
}

export interface UrlNormalizationComparison {
  mode: UrlMatchMode;
  urlA: UrlNormalizationDetail;
  urlB: UrlNormalizationDetail;
  verdict: UrlTestVerdict;
}

function classifyQueryParams(
  parsed: URL,
  mode: UrlMatchMode,
  matchedRule: DomainQueryRule | null
): { keptParams: string[]; strippedParams: string[] } {
  const uniqueKeys: string[] = [];
  const seen = new Set<string>();
  for (const key of parsed.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      uniqueKeys.push(lower);
    }
  }

  if (mode === 'exact' || mode === 'ignore-hash') {
    return { keptParams: uniqueKeys, strippedParams: [] };
  }

  const keptParams: string[] = [];
  const strippedParams: string[] = [];

  if (matchedRule) {
    const keepSet = new Set(
      matchedRule.keepParams.map((param) => param.trim().toLowerCase()).filter(Boolean)
    );
    for (const key of uniqueKeys) {
      if (keepSet.size > 0 && keepSet.has(key)) {
        keptParams.push(key);
      } else {
        strippedParams.push(key);
      }
    }
    return { keptParams, strippedParams };
  }

  if (mode === 'ignore-query') {
    return { keptParams: [], strippedParams: uniqueKeys };
  }

  // strip-tracking default behavior (no matching domain rule)
  for (const key of uniqueKeys) {
    if (key.startsWith('utm_') || TRACKING_PARAMS.has(key)) {
      strippedParams.push(key);
    } else {
      keptParams.push(key);
    }
  }
  return { keptParams, strippedParams };
}

export function inspectSingleUrl(
  rawUrl: string,
  mode: UrlMatchMode,
  domainQueryRules: readonly DomainQueryRule[]
): UrlNormalizationDetail {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      rawUrl,
      normalizedUrl: null,
      status: 'empty',
      matchedRule: null,
      keptParams: [],
      strippedParams: [],
    };
  }

  const normalizedUrl = normalizeTabUrl(trimmed, mode, { domainQueryRules });
  let parsed: URL | null = null;
  try {
    parsed = new URL(trimmed);
  } catch {
    parsed = null;
  }

  if (normalizedUrl === null) {
    return {
      rawUrl,
      normalizedUrl: null,
      status: parsed ? 'ignored' : 'invalid',
      matchedRule: null,
      keptParams: [],
      strippedParams: [],
    };
  }

  if (!parsed) {
    return {
      rawUrl,
      normalizedUrl,
      status: 'ok',
      matchedRule: null,
      keptParams: [],
      strippedParams: [],
    };
  }

  const isHttp =
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.origin !== 'null';
  const rulesApply = mode === 'strip-tracking' || mode === 'ignore-query';
  const matchedRule =
    isHttp && rulesApply ? findMatchingDomainRule(parsed.hostname, domainQueryRules) : null;
  const { keptParams, strippedParams } = classifyQueryParams(parsed, mode, matchedRule);

  return {
    rawUrl,
    normalizedUrl,
    status: 'ok',
    matchedRule,
    keptParams,
    strippedParams,
  };
}

export function analyzeUrlNormalization(
  rawUrlA: string,
  rawUrlB: string,
  settings: Pick<TabEchoSettings, 'matchMode' | 'domainQueryRules'>
): UrlNormalizationComparison {
  const urlA = inspectSingleUrl(rawUrlA, settings.matchMode, settings.domainQueryRules);
  const urlB = inspectSingleUrl(rawUrlB, settings.matchMode, settings.domainQueryRules);

  let verdict: UrlTestVerdict;
  if (urlA.status === 'empty' && urlB.status === 'empty') {
    verdict = 'empty';
  } else if (urlA.status === 'invalid' || urlB.status === 'invalid') {
    verdict = 'invalid';
  } else if (urlA.status === 'ignored' || urlB.status === 'ignored') {
    verdict = 'ignored';
  } else if (urlA.status === 'empty' || urlB.status === 'empty') {
    verdict = 'single';
  } else if (urlA.normalizedUrl === urlB.normalizedUrl) {
    verdict = 'match';
  } else {
    verdict = 'different';
  }

  return {
    mode: settings.matchMode,
    urlA,
    urlB,
    verdict,
  };
}
