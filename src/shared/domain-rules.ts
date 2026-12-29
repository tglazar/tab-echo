import {
  MAX_DOMAIN_QUERY_RULES,
  MAX_KEEP_PARAMS_PER_RULE,
  type DomainQueryPresetId,
  type DomainQueryRule,
} from './types';
import { isPlainObject } from './utils';

export interface DomainQueryPreset {
  readonly id: DomainQueryPresetId;
  readonly domain: string;
  readonly keepParams: readonly string[];
}

export const DOMAIN_QUERY_PRESETS: readonly DomainQueryPreset[] = [
  { id: 'youtube', domain: 'youtube.com', keepParams: ['v', 'list', 'search_query'] },
  { id: 'google', domain: 'google.com', keepParams: ['q', 'tbm', 'udm'] },
  { id: 'google-docs', domain: 'docs.google.com', keepParams: ['tab', 'gid'] },
  { id: 'notion', domain: 'notion.so', keepParams: ['v', 'p'] },
];

const PRESET_ID_BY_DOMAIN = new Map<string, DomainQueryPresetId>(
  DOMAIN_QUERY_PRESETS.map((preset) => [preset.domain, preset.id])
);

const HOSTNAME_REGEX = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;
const MAX_DOMAIN_LENGTH = 253;
const MAX_PARAM_LENGTH = 64;

export function getDefaultDomainQueryRules(): DomainQueryRule[] {
  return DOMAIN_QUERY_PRESETS.map((preset) => ({
    domain: preset.domain,
    keepParams: [...preset.keepParams],
    enabled: true,
  }));
}

export function getPresetIdForDomain(domain: string): DomainQueryPresetId | null {
  return PRESET_ID_BY_DOMAIN.get(domain.trim().toLowerCase()) ?? null;
}

export function stripWwwPrefix(host: string): string {
  return host.startsWith('www.') && host.indexOf('.', 4) !== -1 ? host.slice(4) : host;
}

export function normalizeRuleDomain(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  let candidate = raw.trim().toLowerCase();
  if (!candidate) return null;

  if (candidate.includes('://')) {
    try {
      const parsed = new URL(candidate);
      candidate = parsed.hostname.toLowerCase();
    } catch {
      return null;
    }
  }

  candidate = candidate.replace(/\.$/, '');
  candidate = stripWwwPrefix(candidate);

  if (!candidate || candidate.length > MAX_DOMAIN_LENGTH || !HOSTNAME_REGEX.test(candidate)) {
    return null;
  }
  return candidate;
}

function normalizeSingleParam(raw: string): string | null {
  let param = raw
    .trim()
    .toLowerCase()
    .replace(/^[?&]+/, '');
  const eqIndex = param.indexOf('=');
  if (eqIndex !== -1) {
    param = param.slice(0, eqIndex).trim();
  }
  if (!param || /\s/.test(param) || param.length > MAX_PARAM_LENGTH) {
    return null;
  }
  return param;
}

export function parseKeepParamsInput(raw: string): string[] {
  if (typeof raw !== 'string') return [];
  const unique = new Set<string>();
  for (const part of raw.split(/[\s,;]+/)) {
    const param = normalizeSingleParam(part);
    if (param) {
      unique.add(param);
      if (unique.size >= MAX_KEEP_PARAMS_PER_RULE) break;
    }
  }
  return Array.from(unique);
}

export function normalizeDomainQueryRule(raw: unknown): DomainQueryRule | null {
  if (!isPlainObject(raw) || typeof raw.domain !== 'string' || !Array.isArray(raw.keepParams)) {
    return null;
  }
  const domain = normalizeRuleDomain(raw.domain);
  if (!domain) return null;

  const uniqueParams = new Set<string>();
  for (const item of raw.keepParams) {
    if (typeof item !== 'string') continue;
    const param = normalizeSingleParam(item);
    if (param) {
      uniqueParams.add(param);
      if (uniqueParams.size >= MAX_KEEP_PARAMS_PER_RULE) break;
    }
  }

  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true;
  return {
    domain,
    keepParams: Array.from(uniqueParams),
    enabled,
  };
}

export function normalizeDomainQueryRules(raw: unknown): DomainQueryRule[] {
  if (!Array.isArray(raw)) return [];
  const rules: DomainQueryRule[] = [];
  const seenDomains = new Set<string>();

  for (const item of raw) {
    const normalized = normalizeDomainQueryRule(item);
    if (!normalized || seenDomains.has(normalized.domain)) continue;
    seenDomains.add(normalized.domain);
    rules.push(normalized);
    if (rules.length >= MAX_DOMAIN_QUERY_RULES) break;
  }

  return rules;
}

export function findMatchingDomainRule(
  host: string,
  rules?: readonly DomainQueryRule[]
): DomainQueryRule | null {
  if (!rules || rules.length === 0 || !host) return null;
  const normalizedHost = stripWwwPrefix(host.trim().toLowerCase().replace(/\.$/, ''));
  if (!normalizedHost) return null;

  let bestRule: DomainQueryRule | null = null;
  let bestLength = -1;

  for (const rule of rules) {
    if (!rule.enabled) continue;
    const ruleDomain = normalizeRuleDomain(rule.domain);
    if (!ruleDomain) continue;
    if (normalizedHost === ruleDomain || normalizedHost.endsWith(`.${ruleDomain}`)) {
      if (ruleDomain.length > bestLength) {
        bestRule = {
          domain: ruleDomain,
          keepParams: rule.keepParams,
          enabled: true,
        };
        bestLength = ruleDomain.length;
      }
    }
  }

  return bestRule;
}

export function applyDomainQueryRule(searchParams: URLSearchParams, rule: DomainQueryRule): void {
  const keepSet = new Set(
    rule.keepParams.map((param) => param.trim().toLowerCase()).filter(Boolean)
  );
  const keysToDelete = new Set<string>();

  for (const key of searchParams.keys()) {
    if (keepSet.size === 0 || !keepSet.has(key.toLowerCase())) {
      keysToDelete.add(key);
    }
  }

  for (const key of keysToDelete) {
    searchParams.delete(key);
  }
  searchParams.sort();
}

export function isPresetRuleModified(
  rule: DomainQueryRule | undefined,
  preset: DomainQueryPreset
): boolean {
  if (!rule) return false;

  const normalizeSet = (params: readonly string[]): Set<string> => {
    const set = new Set<string>();
    for (const raw of params) {
      const normalized = normalizeSingleParam(raw);
      if (normalized) set.add(normalized);
    }
    return set;
  };

  const ruleSet = normalizeSet(rule.keepParams);
  const presetSet = normalizeSet(preset.keepParams);
  if (ruleSet.size !== presetSet.size) return true;
  for (const param of ruleSet) {
    if (!presetSet.has(param)) return true;
  }
  return false;
}

export function updateDomainQueryRuleParams(
  rules: readonly DomainQueryRule[],
  domain: string,
  keepParams: readonly string[],
  defaultEnabled = true
): DomainQueryRule[] {
  const cloned = rules.map((rule) => ({
    ...rule,
    keepParams: [...rule.keepParams],
  }));
  const normalizedDomain = normalizeRuleDomain(domain);
  if (!normalizedDomain) return cloned;

  const uniqueParams = new Set<string>();
  for (const raw of keepParams) {
    const param = normalizeSingleParam(raw);
    if (param) {
      uniqueParams.add(param);
      if (uniqueParams.size >= MAX_KEEP_PARAMS_PER_RULE) break;
    }
  }
  const normalizedParams = Array.from(uniqueParams);

  const existingIndex = cloned.findIndex(
    (rule) => normalizeRuleDomain(rule.domain) === normalizedDomain
  );
  if (existingIndex !== -1) {
    const existing = cloned[existingIndex]!;
    cloned[existingIndex] = {
      domain: normalizedDomain,
      keepParams: normalizedParams,
      enabled: existing.enabled,
    };
    return cloned;
  }

  if (cloned.length >= MAX_DOMAIN_QUERY_RULES) {
    return cloned;
  }

  cloned.push({
    domain: normalizedDomain,
    keepParams: normalizedParams,
    enabled: defaultEnabled,
  });
  return cloned;
}

export function resetPresetRules(currentRules: readonly DomainQueryRule[]): DomainQueryRule[] {
  const customRules = currentRules
    .filter((rule) => getPresetIdForDomain(rule.domain) === null)
    .map((rule) => ({
      ...rule,
      keepParams: [...rule.keepParams],
    }));
  return [...getDefaultDomainQueryRules(), ...customRules].slice(0, MAX_DOMAIN_QUERY_RULES);
}
