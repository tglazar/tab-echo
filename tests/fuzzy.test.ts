import { describe, expect, it } from 'vite-plus/test';
import {
  buildHighlightSegments,
  fuzzyMatch,
  fuzzyMatchGroup,
  fuzzyMatchGroupDetailed,
  fuzzyMatchTab,
  getTabDisplayTitle,
  hasFuzzyTokens,
} from '../src/shared/fuzzy';
import type { DuplicateGroup, TabSnapshot } from '../src/shared/types';
import { formatDisplayUrl } from '../src/shared/url-normalizer';

function makeTab(
  overrides: Partial<TabSnapshot> & { id: number; url: string; title: string }
): TabSnapshot {
  return {
    windowId: 1,
    index: overrides.id,
    active: false,
    pinned: false,
    audible: false,
    groupId: -1,
    ...overrides,
  };
}

describe('fuzzyMatch', () => {
  it('returns zero score and empty indices for empty query', () => {
    expect(fuzzyMatch('', 'GitHub')).toEqual({ score: 0, indices: [] });
    expect(fuzzyMatch('   ', 'GitHub')).toEqual({ score: 0, indices: [] });
  });

  it('ignores combining-only queries in hasFuzzyTokens', () => {
    expect(hasFuzzyTokens('\u0301')).toBe(false);
    expect(hasFuzzyTokens('   \u0301\u0302  ')).toBe(false);
    expect(hasFuzzyTokens('a')).toBe(true);
  });

  it('ranks exact and prefix matches higher than scattered subsequences', () => {
    const exact = fuzzyMatch('tab', 'tab');
    const prefix = fuzzyMatch('tab', 'TabEcho Settings');
    const scattered = fuzzyMatch('tab', 'The alpha beta test');

    expect(exact).not.toBeNull();
    expect(prefix).not.toBeNull();
    expect(scattered).not.toBeNull();
    expect(exact!.score).toBeGreaterThan(prefix!.score);
    expect(prefix!.score).toBeGreaterThan(scattered!.score);
  });

  it('ranks word-boundary and camelCase matches higher than mid-word matches', () => {
    const boundary = fuzzyMatch('ep', 'Echo Panel');
    const camel = fuzzyMatch('ep', 'echoPanel');
    const midWord = fuzzyMatch('ep', 'development');

    expect(boundary).not.toBeNull();
    expect(camel).not.toBeNull();
    expect(midWord).not.toBeNull();
    expect(boundary!.score).toBeGreaterThan(midWord!.score);
    expect(camel!.score).toBeGreaterThan(midWord!.score);
  });

  it('does not drop valid subsequences on greedy boundary jumps', () => {
    const epMatch = fuzzyMatch('ep', 'webpack — Events');
    expect(epMatch).not.toBeNull();
    expect(epMatch!.indices.map((i) => 'webpack — Events'[i]).join('')).toBe('ep');

    const ohMatch = fuzzyMatch('oh', 'localhost — Open');
    expect(ohMatch).not.toBeNull();
    expect(ohMatch!.indices.map((i) => 'localhost — Open'[i]).join('')).toBe('oh');
  });

  it('handles Unicode boundaries and camelCase across Polish characters', () => {
    const pipe = fuzzyMatch('e', 'Tab | Echo');
    const mid = fuzzyMatch('e', 'Tabele');
    expect(pipe).not.toBeNull();
    expect(mid).not.toBeNull();
    expect(pipe!.score).toBeGreaterThan(mid!.score);

    const emojiBoundary = fuzzyMatch('g', '🔥GitHub');
    const emojiMid = fuzzyMatch('g', 'xgithub');
    expect(emojiBoundary).not.toBeNull();
    expect(emojiMid).not.toBeNull();
    expect(emojiBoundary!.score).toBeGreaterThan(emojiMid!.score);

    const plCamel = fuzzyMatch('o', 'przełOkno');
    const plMid = fuzzyMatch('o', 'przelokno');
    expect(plCamel).not.toBeNull();
    expect(plMid).not.toBeNull();
    expect(plCamel!.score).toBeGreaterThan(plMid!.score);
  });

  it('folds Polish diacritics including ł/Ł and keeps exact original indices', () => {
    const title = 'Zażółć gęślą jaźń — Łąka';
    const res = fuzzyMatch('zazolc laka', title);
    expect(res).not.toBeNull();

    const highlighted = res!.indices.map((idx) => title[idx]).join('');
    expect(highlighted).toBe('ZażółćŁąka');
  });

  it('preserves exact UTF-16 indices after emoji surrogate pairs', () => {
    const title = '🚀 Zażółć — Łąka';
    const res = fuzzyMatch('laka', title);
    expect(res).not.toBeNull();

    const segments = buildHighlightSegments(title, res!.indices);
    expect(segments).toEqual([
      { text: '🚀 Zażółć — ', match: false },
      { text: 'Łąka', match: true },
    ]);
  });

  it('expands full surrogate pair when a matched index points to a high surrogate', () => {
    const text = '🚀a';
    expect(buildHighlightSegments(text, [0])).toEqual([
      { text: '🚀', match: true },
      { text: 'a', match: false },
    ]);
  });

  it('matches multi-token queries regardless of token order', () => {
    const res = fuzzyMatch('docs vite', 'Vite 7 Documentation & Guides');
    expect(res).not.toBeNull();
    expect(res!.indices.length).toBeGreaterThanOrEqual(8);
  });

  it('returns null when any token does not match', () => {
    expect(fuzzyMatch('github zzz', 'GitHub Repository')).toBeNull();
  });
});

describe('fuzzyMatchTab', () => {
  it('matches across title and hostname/URL fields', () => {
    const tab = makeTab({
      id: 1,
      title: 'Pull Requests',
      url: 'https://github.com/tglazar/tab-echo/pulls',
    });

    const match = fuzzyMatchTab('github pr', tab);
    expect(match).not.toBeNull();
    expect(match!.titleIndices.length).toBeGreaterThan(0);
    expect(match!.urlIndices.length).toBeGreaterThan(0);
  });

  it('aligns urlIndices to rendered displayUrl without protocol offset drift', () => {
    const tab = makeTab({
      id: 2,
      title: 'Dashboard',
      url: 'https://app.example.com/projects/alpha/settings',
    });
    const visibleUrl = formatDisplayUrl(tab.url, 60);
    const match = fuzzyMatchTab('example', tab, visibleUrl);

    expect(match).not.toBeNull();
    const highlighted = match!.urlIndices.map((idx) => visibleUrl[idx]).join('');
    expect(highlighted.toLowerCase()).toBe('example');
  });

  it('aligns titleIndices with trimmed title and hostname fallback', () => {
    const leadingSpaceTab = makeTab({
      id: 3,
      title: '   GitHub',
      url: 'https://example.com/repo',
    });
    const displayLeading = getTabDisplayTitle(leadingSpaceTab);
    expect(displayLeading).toBe('GitHub');
    const leadingMatch = fuzzyMatchTab('git', leadingSpaceTab);
    expect(leadingMatch).not.toBeNull();
    expect(leadingMatch!.titleIndices.map((i) => displayLeading[i]).join('')).toBe('Git');

    const emptyTitleTab = makeTab({
      id: 4,
      title: '   ',
      url: 'https://portal.example.org/app',
    });
    const displayFallback = getTabDisplayTitle(emptyTitleTab);
    expect(displayFallback).toBe('portal.example.org');
    const fallbackMatch = fuzzyMatchTab('portal', emptyTitleTab);
    expect(fallbackMatch).not.toBeNull();
    expect(fallbackMatch!.titleIndices.map((i) => displayFallback[i]).join('')).toBe('portal');
  });
});

describe('fuzzyMatchGroupDetailed', () => {
  it('returns header and child tab highlight indices in one pass', () => {
    const tabA = makeTab({
      id: 1,
      title: 'Łąka dokumentacja',
      url: 'https://docs.example.com/tglazar/guide',
    });
    const tabB = makeTab({
      id: 2,
      title: 'Łąka dokumentacja',
      url: 'https://docs.example.com/tglazar/guide',
    });
    const group: DuplicateGroup = {
      key: 'https://docs.example.com/tglazar/guide',
      displayUrl: 'https://docs.example.com/tglazar/guide',
      hostname: 'docs.example.com',
      tabs: [tabA, tabB],
      keeperId: 1,
      closableIds: [2],
      protectedIds: [],
      windowIds: [1],
    };

    const byUrl = fuzzyMatchGroupDetailed('tglazar', group);
    expect(byUrl).not.toBeNull();
    expect(byUrl!.cardUrlIndices.map((i) => byUrl!.cardDisplayUrl[i]).join('')).toBe('tglazar');

    const byTitle = fuzzyMatchGroupDetailed('laka', group);
    expect(byTitle).not.toBeNull();
    expect(byTitle!.cardTitleIndices.map((i) => byTitle!.cardTitle[i]).join('')).toBe('Łąka');
    expect(byTitle!.tabMatches.get(1)?.titleIndices.length).toBeGreaterThan(0);

    expect(fuzzyMatchGroup('docs', group)).not.toBeNull();
    expect(fuzzyMatchGroup('nonexistent', group)).toBeNull();
  });
});
