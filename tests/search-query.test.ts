import { describe, expect, it } from 'vite-plus/test';
import {
  appendFilterToken,
  getActivePositiveOlderFilter,
  getMatchedStaleThresholdDays,
  getTopDomains,
  hasSearchQuery,
  matchesSearchFilters,
  normalizeSiteFilter,
  parseDurationMs,
  parseSearchQuery,
  removeAllFilterTokens,
  removeFilterToken,
  replacePositiveOlderFilter,
  toggleFilterToken,
  type SearchFilterTarget,
} from '../src/shared/search-query';
import { SPLIT_VIEW_ID_NONE } from '../src/shared/types';

const NOW = 1_700_000_000_000;
const DAY_MS = 86_400_000;

function makeTarget(overrides?: Partial<SearchFilterTarget>): SearchFilterTarget {
  return {
    url: 'https://github.com/tglazar/tab-echo',
    pinned: false,
    audible: false,
    discarded: false,
    frozen: false,
    active: false,
    incognito: false,
    groupId: -1,
    splitViewId: undefined,
    lastAccessed: undefined,
    isDuplicate: false,
    ...overrides,
  };
}

describe('parseDurationMs', () => {
  it('parses minutes, hours, days, weeks, and decimal durations', () => {
    expect(parseDurationMs('30m')).toBe(30 * 60_000);
    expect(parseDurationMs('2h')).toBe(2 * 3_600_000);
    expect(parseDurationMs('7d')).toBe(7 * DAY_MS);
    expect(parseDurationMs('2W')).toBe(14 * DAY_MS);
    expect(parseDurationMs('1.5d')).toBe(1.5 * DAY_MS);
  });

  it('rejects zero, negative, empty, and malformed durations', () => {
    expect(parseDurationMs('')).toBeNull();
    expect(parseDurationMs('0d')).toBeNull();
    expect(parseDurationMs('-5d')).toBeNull();
    expect(parseDurationMs('abc')).toBeNull();
    expect(parseDurationMs('7')).toBeNull();
    expect(parseDurationMs('7y')).toBeNull();
  });
});

describe('normalizeSiteFilter', () => {
  it('normalizes scheme, www, wildcard, path, port, IDN, IPv6, and trailing dots', () => {
    expect(normalizeSiteFilter('github.com')).toBe('github.com');
    expect(normalizeSiteFilter('https://www.GitHub.com:443/tglazar/tab-echo?a=1#top')).toBe(
      'github.com'
    );
    expect(normalizeSiteFilter('http://*.reddit.com/')).toBe('reddit.com');
    expect(normalizeSiteFilter('.example.org.')).toBe('example.org');
    expect(normalizeSiteFilter('localhost:3000/app')).toBe('localhost');
    expect(normalizeSiteFilter('[::1]:8080/test')).toBe('[::1]');
    expect(normalizeSiteFilter('żółć.pl')).toBe('xn--kda4b0koi.pl');
  });

  it('rejects empty, non-http schemes, credentials, stray colons, or invalid site inputs', () => {
    expect(normalizeSiteFilter('')).toBeNull();
    expect(normalizeSiteFilter('   ')).toBeNull();
    expect(normalizeSiteFilter('https://')).toBeNull();
    expect(normalizeSiteFilter('...')).toBeNull();
    expect(normalizeSiteFilter('bad domain')).toBeNull();
    expect(normalizeSiteFilter('github.com$')).toBeNull();
    expect(normalizeSiteFilter('chrome://extensions')).toBeNull();
    expect(normalizeSiteFilter('foo:bar')).toBeNull();
    expect(normalizeSiteFilter('user@github.com')).toBeNull();
  });
});

describe('parseSearchQuery', () => {
  it('parses all is: and in: values, aliases, case-insensitively, and with negation', () => {
    const parsed = parseSearchQuery(
      'is:dup is:duplicate is:duplicates is:PIN is:pinned is:audio is:audible is:sleeping is:discarded is:frozen is:split is:splitview is:group is:grouped is:active is:incognito in:group in:split -is:pinned -in:group'
    );
    expect(parsed.textQuery.tokens).toEqual([]);
    expect(
      parsed.filters.map((f) => [
        f.kind,
        f.kind === 'is' || f.kind === 'in' ? f.value : '',
        f.negated,
      ])
    ).toEqual([
      ['is', 'dup', false],
      ['is', 'dup', false],
      ['is', 'dup', false],
      ['is', 'pinned', false],
      ['is', 'pinned', false],
      ['is', 'audible', false],
      ['is', 'audible', false],
      ['is', 'discarded', false],
      ['is', 'discarded', false],
      ['is', 'frozen', false],
      ['is', 'split', false],
      ['is', 'split', false],
      ['is', 'grouped', false],
      ['is', 'grouped', false],
      ['is', 'active', false],
      ['is', 'incognito', false],
      ['in', 'group', false],
      ['in', 'split', false],
      ['is', 'pinned', true],
      ['in', 'group', true],
    ]);
  });

  it('parses site: and older: tokens including negated forms', () => {
    const parsed = parseSearchQuery('-site:https://www.reddit.com/r/chrome older:14d -older:2h');
    expect(parsed.textQuery.tokens).toEqual([]);
    expect(parsed.filters).toEqual([
      {
        kind: 'site',
        domain: 'reddit.com',
        negated: true,
        raw: '-site:https://www.reddit.com/r/chrome',
        start: 0,
        end: 37,
      },
      {
        kind: 'older',
        durationMs: 14 * DAY_MS,
        negated: false,
        raw: 'older:14d',
        start: 38,
        end: 47,
      },
      {
        kind: 'older',
        durationMs: 2 * 3_600_000,
        negated: true,
        raw: '-older:2h',
        start: 48,
        end: 57,
      },
    ]);
  });

  it('treats quoted filters, URLs with colons, and invalid filter tokens as text queries', () => {
    const quoted = parseSearchQuery('"is:pinned"');
    expect(quoted.filters).toEqual([]);
    expect(quoted.textQuery.tokens).toEqual([{ value: 'is:pinned', exact: true }]);

    const urls = parseSearchQuery('https://github.com chrome://settings localhost:3000');
    expect(urls.filters).toEqual([]);
    expect(urls.textQuery.tokens).toEqual([
      { value: 'https://github.com', exact: false },
      { value: 'chrome://settings', exact: false },
      { value: 'localhost:3000', exact: false },
    ]);

    const invalid = parseSearchQuery('is: is:foo in:nowhere site: older:0d older:abc');
    expect(invalid.filters).toEqual([]);
    expect(invalid.textQuery.tokens).toHaveLength(6);
  });

  it('parses mixed filter, adjacent quoted phrase, and fuzzy tokens accurately', () => {
    const parsed = parseSearchQuery('site:github.com"pull req" draft older:7d');
    expect(parsed.filters.map((f) => f.raw)).toEqual(['site:github.com', 'older:7d']);
    expect(parsed.textQuery.tokens).toEqual([
      { value: 'pull req', exact: true },
      { value: 'draft', exact: false },
    ]);

    const removed = removeFilterToken('site:github.com"pull req" draft', parsed.filters[0]!);
    expect(removed).toBe('"pull req" draft');
  });

  it('reports hasSearchQuery accurately for filter-only, text-only, and empty inputs', () => {
    expect(hasSearchQuery('')).toBe(false);
    expect(hasSearchQuery('   ""  ')).toBe(false);
    expect(hasSearchQuery('is:pinned')).toBe(true);
    expect(hasSearchQuery('github')).toBe(true);
    expect(hasSearchQuery('is:foo')).toBe(true);
  });

  it('removes a filter token cleanly while preserving spaces inside quotes', () => {
    const raw = 'is:pinned  "foo   bar"   site:reddit.com';
    const parsed = parseSearchQuery(raw);
    expect(removeFilterToken(raw, parsed.filters[0]!)).toBe('"foo   bar"   site:reddit.com');
    expect(removeFilterToken(raw, parsed.filters[1]!)).toBe('is:pinned  "foo   bar"');

    const middleRaw = 'alpha older:7d "two  spaces"';
    const middleParsed = parseSearchQuery(middleRaw);
    expect(removeFilterToken(middleRaw, middleParsed.filters[0]!)).toBe('alpha "two  spaces"');
  });
});

describe('matchesSearchFilters', () => {
  it('matches boolean state flags, groupId, and splitViewId', () => {
    expect(
      matchesSearchFilters(parseSearchQuery('is:dup').filters, makeTarget({ isDuplicate: true }))
    ).toBe(true);
    expect(
      matchesSearchFilters(parseSearchQuery('is:dup').filters, makeTarget({ isDuplicate: false }))
    ).toBe(false);
    expect(
      matchesSearchFilters(parseSearchQuery('is:pinned').filters, makeTarget({ pinned: true }))
    ).toBe(true);
    expect(
      matchesSearchFilters(parseSearchQuery('is:audible').filters, makeTarget({ audible: true }))
    ).toBe(true);
    expect(
      matchesSearchFilters(
        parseSearchQuery('is:discarded').filters,
        makeTarget({ discarded: true })
      )
    ).toBe(true);
    expect(
      matchesSearchFilters(parseSearchQuery('is:frozen').filters, makeTarget({ frozen: true }))
    ).toBe(true);
    expect(
      matchesSearchFilters(parseSearchQuery('is:active').filters, makeTarget({ active: true }))
    ).toBe(true);
    expect(
      matchesSearchFilters(
        parseSearchQuery('is:incognito').filters,
        makeTarget({ incognito: true })
      )
    ).toBe(true);

    expect(
      matchesSearchFilters(parseSearchQuery('in:group').filters, makeTarget({ groupId: 5 }))
    ).toBe(true);
    expect(
      matchesSearchFilters(parseSearchQuery('in:group').filters, makeTarget({ groupId: -1 }))
    ).toBe(false);
    expect(
      matchesSearchFilters(parseSearchQuery('in:split').filters, makeTarget({ splitViewId: 0 }))
    ).toBe(true);
    expect(
      matchesSearchFilters(
        parseSearchQuery('in:split').filters,
        makeTarget({ splitViewId: SPLIT_VIEW_ID_NONE })
      )
    ).toBe(false);
    expect(
      matchesSearchFilters(
        parseSearchQuery('is:split').filters,
        makeTarget({ splitViewId: undefined })
      )
    ).toBe(false);
  });

  it('matches exact, IDN, IPv6, and subdomain hosts without partial suffix false positives', () => {
    const filters = parseSearchQuery('site:github.com').filters;
    expect(matchesSearchFilters(filters, makeTarget({ url: 'https://github.com/a' }))).toBe(true);
    expect(matchesSearchFilters(filters, makeTarget({ url: 'https://docs.github.com/en' }))).toBe(
      true
    );
    expect(matchesSearchFilters(filters, makeTarget({ url: 'https://www.github.com/' }))).toBe(
      true
    );
    expect(matchesSearchFilters(filters, makeTarget({ url: 'https://notgithub.com/' }))).toBe(
      false
    );

    expect(
      matchesSearchFilters(
        parseSearchQuery('site:żółć.pl').filters,
        makeTarget({ url: 'https://żółć.pl/x' })
      )
    ).toBe(true);
    expect(
      matchesSearchFilters(
        parseSearchQuery('site:[::1]:8080').filters,
        makeTarget({ url: 'http://[::1]:3000/app' })
      )
    ).toBe(true);
  });

  it('evaluates older: boundaries, excludes active tabs, and skips missing or zero lastAccessed', () => {
    const pos = parseSearchQuery('older:7d').filters;
    const neg = parseSearchQuery('-older:7d').filters;

    expect(matchesSearchFilters(pos, makeTarget({ lastAccessed: NOW - 7 * DAY_MS }), NOW)).toBe(
      true
    );
    expect(matchesSearchFilters(pos, makeTarget({ lastAccessed: NOW - 7 * DAY_MS + 1 }), NOW)).toBe(
      false
    );
    expect(
      matchesSearchFilters(pos, makeTarget({ active: true, lastAccessed: NOW - 10 * DAY_MS }), NOW)
    ).toBe(false);
    expect(matchesSearchFilters(pos, makeTarget({ lastAccessed: undefined }), NOW)).toBe(false);
    expect(matchesSearchFilters(pos, makeTarget({ lastAccessed: 0 }), NOW)).toBe(false);

    expect(matchesSearchFilters(neg, makeTarget({ lastAccessed: NOW - 2 * DAY_MS }), NOW)).toBe(
      true
    );
    expect(
      matchesSearchFilters(neg, makeTarget({ active: true, lastAccessed: NOW - 10 * DAY_MS }), NOW)
    ).toBe(true);
    expect(matchesSearchFilters(neg, makeTarget({ lastAccessed: NOW - 10 * DAY_MS }), NOW)).toBe(
      false
    );
    expect(matchesSearchFilters(neg, makeTarget({ lastAccessed: undefined }), NOW)).toBe(false);
    expect(matchesSearchFilters(neg, makeTarget({ lastAccessed: 0 }), NOW)).toBe(false);
  });

  it('composes, toggles (including split/group aliases), clears filters, and computes top domains', () => {
    expect(appendFilterToken('', 'is:pinned')).toBe('is:pinned ');
    expect(appendFilterToken('is:pinned', 'is:audible')).toBe('is:pinned is:audible ');
    expect(appendFilterToken('is:split', 'in:split')).toBe('is:split ');
    expect(appendFilterToken('is:grouped ', 'in:group')).toBe('is:grouped ');

    expect(toggleFilterToken('', 'is:pinned')).toEqual({ query: 'is:pinned ', added: true });
    expect(toggleFilterToken('is:pinned is:audible', 'is:pinned')).toEqual({
      query: 'is:audible',
      added: false,
    });
    expect(toggleFilterToken('is:split draft', 'in:split')).toEqual({
      query: 'draft',
      added: false,
    });
    expect(toggleFilterToken('is:grouped "exact  text"', 'in:group')).toEqual({
      query: '"exact  text"',
      added: false,
    });

    expect(removeAllFilterTokens('is:pinned "foo   bar" older:7d')).toBe('"foo   bar"');

    expect(
      getTopDomains(
        [
          { url: 'https://github.com/a' },
          { url: 'https://www.github.com/b' },
          { url: 'https://reddit.com/r/chrome' },
          { url: 'chrome://settings' },
          { url: 'about:blank' },
          { url: 'https://docs.example.com/' },
          { url: 'https://news.ycombinator.com/' },
        ],
        3
      )
    ).toEqual([
      { domain: 'github.com', count: 2 },
      { domain: 'docs.example.com', count: 1 },
      { domain: 'news.ycombinator.com', count: 1 },
    ]);
  });

  it('combines multiple filters with AND logic', () => {
    const filters = parseSearchQuery('site:reddit.com older:14d -is:pinned').filters;
    expect(
      matchesSearchFilters(
        filters,
        makeTarget({
          url: 'https://old.reddit.com/r/chrome',
          lastAccessed: NOW - 20 * DAY_MS,
          pinned: false,
        }),
        NOW
      )
    ).toBe(true);
    expect(
      matchesSearchFilters(
        filters,
        makeTarget({
          url: 'https://old.reddit.com/r/chrome',
          lastAccessed: NOW - 20 * DAY_MS,
          pinned: true,
        }),
        NOW
      )
    ).toBe(false);
  });

  it('extracts, maps, and replaces positive older: filters while preserving negated tokens and text', () => {
    expect(
      getActivePositiveOlderFilter(parseSearchQuery('-older:7d is:pinned').filters)
    ).toBeUndefined();
    const strictest = getActivePositiveOlderFilter(
      parseSearchQuery('older:3d older:30d -older:1d').filters
    );
    expect(strictest?.raw).toBe('older:30d');
    expect(getMatchedStaleThresholdDays(strictest!)).toBe(30);

    expect(getMatchedStaleThresholdDays({ durationMs: 3 * DAY_MS })).toBe(3);
    expect(getMatchedStaleThresholdDays({ durationMs: 7 * DAY_MS })).toBe(7);
    expect(getMatchedStaleThresholdDays({ durationMs: 14 * DAY_MS })).toBeNull();
    expect(getMatchedStaleThresholdDays({ durationMs: 24 * 3_600_000 })).toBeNull();

    expect(replacePositiveOlderFilter('site:github.com older:7d draft', 'older:30d')).toBe(
      'site:github.com draft older:30d '
    );
    expect(replacePositiveOlderFilter('-older:1d older:3d older:14d foo', 'older:7d')).toBe(
      '-older:1d foo older:7d '
    );
    expect(replacePositiveOlderFilter('', 'older:7d')).toBe('older:7d ');
  });
});
