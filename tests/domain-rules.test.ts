import { describe, expect, it } from 'vite-plus/test';
import {
  DOMAIN_QUERY_PRESETS,
  applyDomainQueryRule,
  findMatchingDomainRule,
  getDefaultDomainQueryRules,
  getPresetIdForDomain,
  isPresetRuleModified,
  normalizeDomainQueryRule,
  normalizeDomainQueryRules,
  normalizeRuleDomain,
  parseKeepParamsInput,
  resetPresetRules,
  stripWwwPrefix,
  updateDomainQueryRuleParams,
} from '../src/shared/domain-rules';
import { normalizeTabUrl } from '../src/shared/url-normalizer';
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

  it('resetPresetRules restores presets (including modified keepParams) while keeping custom rules', () => {
    const custom: DomainQueryRule = {
      domain: 'shop.example.com',
      keepParams: ['sku'],
      enabled: true,
    };
    const modified: DomainQueryRule[] = [
      { domain: 'youtube.com', keepParams: ['v', 't'], enabled: false },
      { domain: 'google.com', keepParams: [], enabled: true },
      custom,
    ];
    const reset = resetPresetRules(modified);
    expect(reset).toEqual([...getDefaultDomainQueryRules(), custom]);
  });

  it('isPresetRuleModified detects order-insensitive keepParams overrides', () => {
    const youtube = DOMAIN_QUERY_PRESETS.find((p) => p.id === 'youtube')!;
    expect(isPresetRuleModified(undefined, youtube)).toBe(false);
    expect(
      isPresetRuleModified(
        { domain: 'youtube.com', keepParams: ['v', 'list', 'search_query'], enabled: true },
        youtube
      )
    ).toBe(false);
    // Reordered, uppercase, or duplicated params matching the same set are not modified
    expect(
      isPresetRuleModified(
        { domain: 'youtube.com', keepParams: ['SEARCH_QUERY', 'list', 'v', 'v'], enabled: false },
        youtube
      )
    ).toBe(false);
    // Added, removed, or empty overrides count as modified
    expect(
      isPresetRuleModified(
        { domain: 'youtube.com', keepParams: ['v', 'list', 'search_query', 't'], enabled: true },
        youtube
      )
    ).toBe(true);
    expect(
      isPresetRuleModified({ domain: 'youtube.com', keepParams: ['v'], enabled: true }, youtube)
    ).toBe(true);
    expect(
      isPresetRuleModified({ domain: 'youtube.com', keepParams: [], enabled: true }, youtube)
    ).toBe(true);
  });

  it('updateDomainQueryRuleParams updates existing rules preserving enabled state, inserts missing rules, and enforces limits', () => {
    const base: DomainQueryRule[] = [
      { domain: 'youtube.com', keepParams: ['v', 'list', 'search_query'], enabled: false },
      { domain: 'shop.example.com', keepParams: ['sku'], enabled: true },
    ];
    // Updates matching domain case-insensitively and preserves enabled: false + order
    const updated = updateDomainQueryRuleParams(base, 'WWW.YouTube.COM', ['V', 't', 't']);
    expect(updated).toEqual([
      { domain: 'youtube.com', keepParams: ['v', 't'], enabled: false },
      { domain: 'shop.example.com', keepParams: ['sku'], enabled: true },
    ]);
    // Does not mutate original array
    expect(base[0]!.keepParams).toEqual(['v', 'list', 'search_query']);

    // Empty override strips all params
    const stripped = updateDomainQueryRuleParams(updated, 'youtube.com', []);
    expect(stripped[0]!.keepParams).toEqual([]);

    // Inserts missing preset respecting defaultEnabled
    const inserted = updateDomainQueryRuleParams(base, 'notion.so', ['p'], true);
    expect(inserted[2]).toEqual({ domain: 'notion.so', keepParams: ['p'], enabled: true });

    const insertedDisabled = updateDomainQueryRuleParams(base, 'notion.so', ['p'], false);
    expect(insertedDisabled[2]).toEqual({
      domain: 'notion.so',
      keepParams: ['p'],
      enabled: false,
    });

    // Invalid domain leaves rules cloned and unchanged
    const unchanged = updateDomainQueryRuleParams(base, 'not a domain', ['x']);
    expect(unchanged).toEqual(base);
    expect(unchanged).not.toBe(base);

    // Enforces MAX_DOMAIN_QUERY_RULES when inserting a missing domain
    const fullRules: DomainQueryRule[] = Array.from({ length: MAX_DOMAIN_QUERY_RULES }, (_, i) => ({
      domain: `site-${i}.example.com`,
      keepParams: ['id'],
      enabled: true,
    }));
    expect(updateDomainQueryRuleParams(fullRules, 'notion.so', ['p'])).toHaveLength(
      MAX_DOMAIN_QUERY_RULES
    );
    // Updating an already-present rule still works when at limit
    const updatedAtLimit = updateDomainQueryRuleParams(fullRules, 'site-0.example.com', ['q']);
    expect(updatedAtLimit).toHaveLength(MAX_DOMAIN_QUERY_RULES);
    expect(updatedAtLimit[0]!.keepParams).toEqual(['q']);
  });

  it('normalizeTabUrl honors modified preset keepParams including empty strip-all override', () => {
    const withTimestamp = updateDomainQueryRuleParams(getDefaultDomainQueryRules(), 'youtube.com', [
      'v',
      't',
    ]);
    expect(
      normalizeTabUrl('https://www.youtube.com/watch?v=abc&t=42s&list=PL1', 'strip-tracking', {
        domainQueryRules: withTimestamp,
      })
    ).toBe('https://youtube.com/watch?t=42s&v=abc');

    const stripAllYoutube = updateDomainQueryRuleParams(
      getDefaultDomainQueryRules(),
      'youtube.com',
      []
    );
    expect(
      normalizeTabUrl('https://www.youtube.com/watch?v=abc&t=42s', 'ignore-query', {
        domainQueryRules: stripAllYoutube,
      })
    ).toBe('https://youtube.com/watch');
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
