import { describe, expect, it } from 'vite-plus/test';
import { getDefaultDomainQueryRules } from '../src/shared/domain-rules';
import { analyzeUrlNormalization, inspectSingleUrl } from '../src/shared/url-tester';

describe('inspectSingleUrl', () => {
  const defaultRules = getDefaultDomainQueryRules();

  it('handles empty, ignored, and invalid inputs accurately', () => {
    expect(inspectSingleUrl('   ', 'strip-tracking', defaultRules)).toEqual({
      rawUrl: '   ',
      normalizedUrl: null,
      status: 'empty',
      matchedRule: null,
      keptParams: [],
      strippedParams: [],
    });

    const ignored = inspectSingleUrl('chrome://newtab/', 'strip-tracking', defaultRules);
    expect(ignored.status).toBe('ignored');
    expect(ignored.normalizedUrl).toBeNull();

    const invalid = inspectSingleUrl('not a url', 'ignore-hash', defaultRules);
    expect(invalid.status).toBe('invalid');
    expect(invalid.normalizedUrl).toBeNull();

    const invalidExact = inspectSingleUrl('not a url', 'exact', defaultRules);
    expect(invalidExact.status).toBe('invalid');
    expect(invalidExact.normalizedUrl).toBeNull();
  });

  it('reports kept and stripped params for default tracking stripping', () => {
    const res = inspectSingleUrl(
      'https://www.example.com/item/?id=42&utm_source=news&fbclid=abc&page=2#top',
      'strip-tracking',
      defaultRules
    );
    expect(res.status).toBe('ok');
    expect(res.matchedRule).toBeNull();
    expect(res.normalizedUrl).toBe('https://example.com/item?id=42&page=2');
    expect(res.keptParams).toEqual(['id', 'page']);
    expect(res.strippedParams).toEqual(['utm_source', 'fbclid']);
  });

  it('reports matched domain rule and kept/stripped params in strip-tracking and ignore-query', () => {
    const yt = inspectSingleUrl(
      'https://www.youtube.com/watch?v=abc&t=42s&feature=youtu.be',
      'ignore-query',
      defaultRules
    );
    expect(yt.status).toBe('ok');
    expect(yt.matchedRule?.domain).toBe('youtube.com');
    expect(yt.normalizedUrl).toBe('https://youtube.com/watch?v=abc');
    expect(yt.keptParams).toEqual(['v']);
    expect(yt.strippedParams).toEqual(['t', 'feature']);

    // Most-specific subdomain wins (docs.google.com beats google.com)
    const docs = inspectSingleUrl(
      'https://docs.google.com/spreadsheets/d/1/edit/?gid=9&q=ignored&usp=sharing',
      'strip-tracking',
      defaultRules
    );
    expect(docs.matchedRule?.domain).toBe('docs.google.com');
    expect(docs.keptParams).toEqual(['gid']);
    expect(docs.strippedParams).toEqual(['q', 'usp']);

    // Rules do NOT apply in exact or ignore-hash modes
    const exact = inspectSingleUrl(
      'https://www.youtube.com/watch?v=abc&t=42s#h',
      'exact',
      defaultRules
    );
    expect(exact.matchedRule).toBeNull();
    expect(exact.keptParams).toEqual(['v', 't']);
    expect(exact.strippedParams).toEqual([]);

    const ignoreHash = inspectSingleUrl(
      'https://www.youtube.com/watch?v=abc&t=42s#h',
      'ignore-hash',
      defaultRules
    );
    expect(ignoreHash.matchedRule).toBeNull();
    expect(ignoreHash.keptParams).toEqual(['v', 't']);
    expect(ignoreHash.strippedParams).toEqual([]);
  });

  it('strips all params when ignore-query has no matching rule or empty keepParams', () => {
    const noRule = inspectSingleUrl(
      'https://example.com/path/?a=1&b=2',
      'ignore-query',
      defaultRules
    );
    expect(noRule.normalizedUrl).toBe('https://example.com/path');
    expect(noRule.keptParams).toEqual([]);
    expect(noRule.strippedParams).toEqual(['a', 'b']);

    const emptyOverride = inspectSingleUrl('https://news.example.com/?a=1&b=2', 'strip-tracking', [
      { domain: 'example.com', keepParams: [], enabled: true },
    ]);
    expect(emptyOverride.matchedRule?.domain).toBe('example.com');
    expect(emptyOverride.keptParams).toEqual([]);
    expect(emptyOverride.strippedParams).toEqual(['a', 'b']);
  });
});

describe('analyzeUrlNormalization', () => {
  const domainQueryRules = getDefaultDomainQueryRules();

  it('computes empty, single, match, different, ignored, and invalid verdicts', () => {
    expect(analyzeUrlNormalization('', '', { matchMode: 'exact', domainQueryRules }).verdict).toBe(
      'empty'
    );

    expect(
      analyzeUrlNormalization('https://www.youtube.com/watch?v=1&t=10', '', {
        matchMode: 'strip-tracking',
        domainQueryRules,
      }).verdict
    ).toBe('single');

    expect(
      analyzeUrlNormalization(
        'https://www.youtube.com/watch?v=1&t=10#a',
        'https://youtube.com/watch/?v=1&si=xyz',
        { matchMode: 'strip-tracking', domainQueryRules }
      ).verdict
    ).toBe('match');

    expect(
      analyzeUrlNormalization(
        'https://www.youtube.com/watch?v=1',
        'https://www.youtube.com/watch?v=2',
        { matchMode: 'ignore-query', domainQueryRules }
      ).verdict
    ).toBe('different');

    expect(
      analyzeUrlNormalization('https://example.com/', 'chrome://newtab/', {
        matchMode: 'ignore-hash',
        domainQueryRules,
      }).verdict
    ).toBe('ignored');

    expect(
      analyzeUrlNormalization('https://example.com/', 'not a url', {
        matchMode: 'strip-tracking',
        domainQueryRules,
      }).verdict
    ).toBe('invalid');
  });
});
