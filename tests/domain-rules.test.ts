import { describe, expect, it } from 'vite-plus/test';
import {
  DOMAIN_QUERY_PRESETS,
  applyDomainQueryRule,
  findMatchingDomainRule,
  getDefaultDomainQueryRules,
  getPresetIdForDomain,
  normalizeDomainQueryRule,
  normalizeDomainQueryRules,
  normalizeRuleDomain,
  parseKeepParamsInput,
  resetPresetRules,
  stripWwwPrefix,
} from '../src/shared/domain-rules';
import {
  MAX_DOMAIN_QUERY_RULES,
  MAX_KEEP_PARAMS_PER_RULE,
  type DomainQueryRule,
} from '../src/shared/types';

describe('stripWwwPrefix', () => {
  it('strips leading www. only when another dot follows', () => {
    expect(stripWwwPrefix('www.youtube.com')).toBe('youtube.com');
    expect(stripWwwPrefix('www.docs.google.com')).toBe('docs.google.com');
    expect(stripWwwPrefix('www.com')).toBe('www.com');
    expect(stripWwwPrefix('www.')).toBe('www.');
    expect(stripWwwPrefix('example.com')).toBe('example.com');
    expect(stripWwwPrefix('notwww.example.com')).toBe('notwww.example.com');
  });
});

describe('normalizeRuleDomain', () => {
  it('normalizes URLs, casing, trailing dots, and www prefixes safely', () => {
    expect(normalizeRuleDomain('  HTTPS://WWW.YouTube.COM/watch?v=123  ')).toBe('youtube.com');
    expect(normalizeRuleDomain('docs.google.com.')).toBe('docs.google.com');
    expect(normalizeRuleDomain('www.com')).toBe('www.com');
    expect(normalizeRuleDomain('localhost')).toBe('localhost');
    expect(normalizeRuleDomain('sub-1.example.co.uk')).toBe('sub-1.example.co.uk');
  });

  it('rejects empty, malformed, and invalid domain entries', () => {
    expect(normalizeRuleDomain('')).toBeNull();
    expect(normalizeRuleDomain('   ')).toBeNull();
    expect(normalizeRuleDomain('not a domain')).toBeNull();
    expect(normalizeRuleDomain('http://')).toBeNull();
    expect(normalizeRuleDomain('example..com')).toBeNull();
    expect(normalizeRuleDomain('-bad.example.com')).toBeNull();
    expect(normalizeRuleDomain(`${'a'.repeat(254)}.com`)).toBeNull();
  });
});

describe('parseKeepParamsInput', () => {
  it('parses, lowercases, strips prefixes/values, deduplicates, and caps params', () => {
    expect(parseKeepParamsInput('?V, list; Search_Query  &v=abc, , gid')).toEqual([
      'v',
      'list',
      'search_query',
      'gid',
    ]);
    expect(parseKeepParamsInput('')).toEqual([]);
    expect(parseKeepParamsInput(`ok, ${'x'.repeat(65)}`)).toEqual(['ok']);

    const many = Array.from({ length: MAX_KEEP_PARAMS_PER_RULE + 10 }, (_, i) => `p${i}`).join(
      ', '
    );
    expect(parseKeepParamsInput(many)).toHaveLength(MAX_KEEP_PARAMS_PER_RULE);
  });
});

describe('built-in presets', () => {
  it('provides expected presets for YouTube, Google, Docs, and Notion', () => {
    expect(DOMAIN_QUERY_PRESETS.map((p) => p.id)).toEqual([
      'youtube',
      'google',
      'google-docs',
      'notion',
    ]);

    const defaults = getDefaultDomainQueryRules();
    expect(defaults).toEqual([
      { domain: 'youtube.com', keepParams: ['v', 'list', 'search_query'], enabled: true },
      { domain: 'google.com', keepParams: ['q', 'tbm', 'udm'], enabled: true },
      { domain: 'docs.google.com', keepParams: ['tab', 'gid'], enabled: true },
      { domain: 'notion.so', keepParams: ['v', 'p'], enabled: true },
    ]);

    // Returns fresh copies
    defaults[0]!.keepParams.push('extra');
    expect(getDefaultDomainQueryRules()[0]!.keepParams).toEqual(['v', 'list', 'search_query']);

    expect(getPresetIdForDomain('youtube.com')).toBe('youtube');
    expect(getPresetIdForDomain('docs.google.com')).toBe('google-docs');
    expect(getPresetIdForDomain('example.com')).toBeNull();
  });

  it('resetPresetRules restores presets while keeping custom rules', () => {
    const custom: DomainQueryRule = {
      domain: 'shop.example.com',
      keepParams: ['sku'],
      enabled: true,
    };
    const modified: DomainQueryRule[] = [
      { domain: 'youtube.com', keepParams: ['v'], enabled: false },
      custom,
    ];
    const reset = resetPresetRules(modified);
    expect(reset).toEqual([...getDefaultDomainQueryRules(), custom]);
  });
});

describe('normalizeDomainQueryRule / normalizeDomainQueryRules', () => {
  it('normalizes valid rules and rejects malformed ones', () => {
    expect(normalizeDomainQueryRule(null)).toBeNull();
    expect(normalizeDomainQueryRule({ domain: '', keepParams: ['a'], enabled: true })).toBeNull();
    expect(
      normalizeDomainQueryRule({ domain: 'a.com', keepParams: 'a', enabled: true })
    ).toBeNull();
    expect(
      normalizeDomainQueryRule({
        domain: 'WWW.Example.COM',
        keepParams: ['ID', 'id', '?page', 123 as unknown as string],
      })
    ).toEqual({
      domain: 'example.com',
      keepParams: ['id', 'page'],
      enabled: true,
    });
  });

  it('deduplicates by normalized domain keeping first occurrence and enforces max limit', () => {
    const deduped = normalizeDomainQueryRules([
      { domain: 'example.com', keepParams: ['a'], enabled: true },
      { domain: 'www.example.com', keepParams: ['b'], enabled: false },
      { domain: 'other.org', keepParams: [], enabled: true },
    ]);
    expect(deduped).toEqual([
      { domain: 'example.com', keepParams: ['a'], enabled: true },
      { domain: 'other.org', keepParams: [], enabled: true },
    ]);

    const tooMany = Array.from({ length: MAX_DOMAIN_QUERY_RULES + 10 }, (_, i) => ({
      domain: `site-${i}.example.com`,
      keepParams: ['id'],
      enabled: true,
    }));
    expect(normalizeDomainQueryRules(tooMany)).toHaveLength(MAX_DOMAIN_QUERY_RULES);
  });
});

describe('findMatchingDomainRule', () => {
  const rules = getDefaultDomainQueryRules();

  it('matches exact host and subdomains with longest (most specific) domain winning', () => {
    expect(findMatchingDomainRule('youtube.com', rules)?.domain).toBe('youtube.com');
    expect(findMatchingDomainRule('www.youtube.com', rules)?.domain).toBe('youtube.com');
    expect(findMatchingDomainRule('m.youtube.com', rules)?.domain).toBe('youtube.com');
    expect(findMatchingDomainRule('docs.google.com', rules)?.domain).toBe('docs.google.com');
    expect(findMatchingDomainRule('www.google.com', rules)?.domain).toBe('google.com');
    expect(findMatchingDomainRule('mygoogle.com', rules)).toBeNull();
    expect(findMatchingDomainRule('example.com', rules)).toBeNull();
  });

  it('skips disabled rules and falls back to less specific enabled parent rule', () => {
    const customRules: DomainQueryRule[] = [
      { domain: 'google.com', keepParams: ['q'], enabled: true },
      { domain: 'docs.google.com', keepParams: ['tab'], enabled: false },
    ];
    expect(findMatchingDomainRule('docs.google.com', customRules)?.domain).toBe('google.com');

    const allDisabled = customRules.map((r) => ({ ...r, enabled: false }));
    expect(findMatchingDomainRule('docs.google.com', allDisabled)).toBeNull();
  });
});

describe('applyDomainQueryRule', () => {
  it('keeps only listed lowercased params and sorts remaining params', () => {
    const params = new URLSearchParams('v=abc&t=42s&List=PL1&feature=youtu.be');
    applyDomainQueryRule(params, {
      domain: 'youtube.com',
      keepParams: ['v', 'list', 'search_query'],
      enabled: true,
    });
    expect(params.toString()).toBe('List=PL1&v=abc');
  });

  it('strips all params when keepParams is empty', () => {
    const params = new URLSearchParams('a=1&b=2&c=3');
    applyDomainQueryRule(params, { domain: 'example.com', keepParams: [], enabled: true });
    expect(params.toString()).toBe('');
  });
});
