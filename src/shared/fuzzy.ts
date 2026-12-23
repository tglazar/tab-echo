import { t, type ResolvedLocale } from './i18n';
import type { DuplicateGroup, TabSnapshot } from './types';
import { extractHostname, formatDisplayUrl } from './url-normalizer';

export interface FuzzyMatch {
  score: number;
  indices: number[];
}

export interface FuzzyQueryToken {
  value: string;
  exact: boolean;
}

export interface PreparedFuzzyQuery {
  raw: string;
  tokens: FuzzyQueryToken[];
}

export interface WeightedField {
  text: string;
  weight: number;
}

export interface MultiFieldMatch {
  score: number;
  fieldIndices: number[][];
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

export interface TabFuzzyMatch {
  tab: TabSnapshot;
  score: number;
  titleIndices: number[];
  urlIndices: number[];
}

export interface GroupFuzzyMatch {
  group: DuplicateGroup;
  score: number;
  cardTitle: string;
  cardDisplayUrl: string;
  cardTitleIndices: number[];
  cardUrlIndices: number[];
  tabMatches: Map<number, TabFuzzyMatch>;
  matchedTabIds?: ReadonlySet<number>;
}

const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;
const COMBINING_MARK_RE = /\p{M}/u;
const NON_WORD_CHAR_RE = /[^\p{L}\p{N}]/u;
const LOWER_OR_DIGIT_RE = /[\p{Ll}\p{Nd}]/u;
const UPPER_CHAR_RE = /\p{Lu}/u;

interface FoldedText {
  original: string;
  folded: string;
  indexMap: number[];
}

function foldChar(ch: string): string {
  if (ch === 'ł' || ch === 'Ł') return 'l';
  if (/\s/.test(ch)) return ' ';
  return ch.normalize('NFD').replace(COMBINING_MARKS_RE, '').toLowerCase();
}

function foldWithMap(text: string): FoldedText {
  let folded = '';
  const indexMap: number[] = [];
  for (let i = 0; i < text.length;) {
    const codePoint = text.codePointAt(i);
    if (codePoint === undefined) break;
    const ch = String.fromCodePoint(codePoint);
    const f = foldChar(ch);
    for (let j = 0; j < f.length; j += 1) {
      folded += f[j];
      indexMap.push(i);
    }
    i += ch.length;
  }
  return { original: text, folded, indexMap };
}

export function foldText(text: string): string {
  let out = '';
  for (let i = 0; i < text.length;) {
    const codePoint = text.codePointAt(i);
    if (codePoint === undefined) break;
    const ch = String.fromCodePoint(codePoint);
    out += foldChar(ch);
    i += ch.length;
  }
  return out;
}

export function getTabDisplayTitle(tab: TabSnapshot, locale?: ResolvedLocale): string {
  return tab.title.trim() || extractHostname(tab.url) || t('common.untitled', undefined, locale);
}

function getPreviousCodePointChar(text: string, origIndex: number): string {
  let cursor = origIndex;
  while (cursor > 0) {
    let charStart = cursor - 1;
    const prevUnit = text.charCodeAt(charStart);
    if (prevUnit >= 0xdc00 && prevUnit <= 0xdfff && cursor >= 2) {
      const highUnit = text.charCodeAt(cursor - 2);
      if (highUnit >= 0xd800 && highUnit <= 0xdbff) {
        charStart = cursor - 2;
      }
    }
    const ch = text.slice(charStart, cursor);
    if (!COMBINING_MARK_RE.test(ch)) {
      return ch;
    }
    cursor = charStart;
  }
  return '';
}

function isBoundaryPosition(original: string, origIndex: number): boolean {
  if (origIndex <= 0) return true;
  const prev = getPreviousCodePointChar(original, origIndex);
  if (!prev || NON_WORD_CHAR_RE.test(prev)) return true;

  const currCodePoint = original.codePointAt(origIndex);
  const curr = currCodePoint !== undefined ? String.fromCodePoint(currCodePoint) : '';
  if (LOWER_OR_DIGIT_RE.test(prev) && UPPER_CHAR_RE.test(curr)) return true;
  return false;
}

function matchSubsequence(token: string, target: FoldedText): FuzzyMatch | null {
  const { folded, original, indexMap } = target;
  const tokenLen = token.length;
  const textLen = folded.length;
  if (tokenLen === 0) return { score: 0, indices: [] };
  if (tokenLen > textLen) return null;

  // Compute rightmost valid index for every token character so greedy boundary jumps
  // can never skip past the last feasible completion of the remaining subsequence.
  const maxPos: number[] = Array.from({ length: tokenLen }, () => -1);
  let rightIdx = textLen - 1;
  for (let t = tokenLen - 1; t >= 0; t -= 1) {
    const found = folded.lastIndexOf(token[t]!, rightIdx);
    if (found === -1) return null;
    maxPos[t] = found;
    rightIdx = found - 1;
  }

  const matchedPositions: number[] = [];
  let searchFrom = 0;
  for (let t = 0; t < tokenLen; t += 1) {
    const ch = token[t]!;
    const limit = maxPos[t]!;
    let chosen = -1;
    let cursor = searchFrom;

    while (cursor <= limit) {
      const pos = folded.indexOf(ch, cursor);
      if (pos === -1 || pos > limit) break;

      const isConsecutive = t > 0 && pos === matchedPositions[t - 1]! + 1;
      const origPos = indexMap[pos] ?? pos;
      const isBoundary = isBoundaryPosition(original, origPos);

      if (chosen === -1) {
        chosen = pos;
        if (isConsecutive || isBoundary) break;
      } else if (isConsecutive || isBoundary) {
        chosen = pos;
        break;
      }

      cursor = pos + 1;
    }

    if (chosen === -1) return null;
    matchedPositions.push(chosen);
    searchFrom = chosen + 1;
  }

  let score = 0;
  let consecutiveRun = 0;
  for (let i = 0; i < matchedPositions.length; i += 1) {
    const pos = matchedPositions[i]!;
    const origPos = indexMap[pos] ?? pos;
    score += 10;

    if (pos === 0) {
      score += 15;
    }
    if (isBoundaryPosition(original, origPos)) {
      score += 12;
    }
    if (i > 0) {
      const prevPos = matchedPositions[i - 1]!;
      const gap = pos - prevPos - 1;
      if (gap === 0) {
        consecutiveRun += 1;
        score += 8 + Math.min(consecutiveRun * 2, 8);
      } else {
        consecutiveRun = 0;
        score -= Math.min(gap, 12);
      }
    }
  }

  const firstPos = matchedPositions[0] ?? 0;
  score -= Math.min(firstPos, 20) * 0.25;
  score -= Math.max(0, textLen - tokenLen) * 0.05;

  return {
    score,
    indices: matchedPositions.map((p) => indexMap[p] ?? p),
  };
}

function matchToken(token: FuzzyQueryToken, target: FoldedText): FuzzyMatch | null {
  const { value, exact } = token;
  if (!value) return { score: 0, indices: [] };
  const { folded, original, indexMap } = target;

  let bestStart = -1;
  let bestBonus = -Infinity;
  let cursor = 0;
  while (cursor <= folded.length - value.length) {
    const idx = folded.indexOf(value, cursor);
    if (idx === -1) break;
    const origIdx = indexMap[idx] ?? idx;
    let bonus = 0;
    if (idx === 0) bonus += 40;
    else if (isBoundaryPosition(original, origIdx)) bonus += 24;
    if (idx === 0 && value.length === folded.length) bonus += 35;
    bonus -= Math.min(idx, 60) * 0.3;

    if (bonus > bestBonus) {
      bestBonus = bonus;
      bestStart = idx;
    }
    if (idx === 0) break;
    cursor = idx + 1;
  }

  if (bestStart !== -1) {
    const indices: number[] = [];
    for (let i = 0; i < value.length; i += 1) {
      const origIdx = indexMap[bestStart + i];
      if (origIdx !== undefined) indices.push(origIdx);
    }
    const score =
      60 + value.length * 10 + bestBonus - Math.max(0, folded.length - value.length) * 0.05;
    return { score, indices };
  }

  if (exact) return null;
  return matchSubsequence(value, target);
}

function dedupeSorted(indices: number[]): number[] {
  if (indices.length <= 1) return indices;
  const sorted = [...indices].sort((a, b) => a - b);
  const out: number[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] !== out[out.length - 1]) {
      out.push(sorted[i]!);
    }
  }
  return out;
}

export function prepareFuzzyQuery(raw: string): PreparedFuzzyQuery {
  const tokens: FuzzyQueryToken[] = [];
  let inQuotes = false;
  let buffer = '';

  const flush = (exact: boolean): void => {
    if (buffer.length === 0) return;
    const folded = foldText(buffer);
    buffer = '';
    if (folded.trim().length > 0) {
      tokens.push({ value: folded, exact });
    }
  };

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch === '"') {
      flush(inQuotes);
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && /\s/.test(ch)) {
      flush(false);
      continue;
    }
    buffer += ch;
  }

  flush(inQuotes);

  return { raw, tokens };
}

export function hasFuzzyTokens(raw: string): boolean {
  return prepareFuzzyQuery(raw).tokens.length > 0;
}

function toPreparedQuery(query: string | PreparedFuzzyQuery): PreparedFuzzyQuery {
  return typeof query === 'string' ? prepareFuzzyQuery(query) : query;
}

function matchAllTokens(tokens: FuzzyQueryToken[], target: FoldedText): FuzzyMatch | null {
  if (tokens.length === 0) return { score: 0, indices: [] };
  if (!target.original) return null;

  let totalScore = 0;
  const allIndices: number[] = [];
  for (const token of tokens) {
    const res = matchToken(token, target);
    if (!res) return null;
    totalScore += res.score;
    allIndices.push(...res.indices);
  }

  return {
    score: totalScore,
    indices: dedupeSorted(allIndices),
  };
}

export function fuzzyMatch(query: string | PreparedFuzzyQuery, text: string): FuzzyMatch | null {
  const prepared = toPreparedQuery(query);
  if (prepared.tokens.length === 0) return { score: 0, indices: [] };
  if (!text) return null;
  return matchAllTokens(prepared.tokens, foldWithMap(text));
}

export function fuzzyMatchFields(
  query: string | PreparedFuzzyQuery,
  fields: WeightedField[]
): MultiFieldMatch | null {
  const prepared = toPreparedQuery(query);
  if (prepared.tokens.length === 0) {
    return {
      score: 0,
      fieldIndices: fields.map(() => []),
    };
  }

  const foldedFields = fields.map((field) => foldWithMap(field.text));
  const fieldCount = fields.length;
  const perFieldTokenMatches: Array<Array<FuzzyMatch | null>> = foldedFields.map((folded) =>
    prepared.tokens.map((token) => matchToken(token, folded))
  );

  // Check if any single field matched all tokens
  let bestScore: number | null = null;
  for (let f = 0; f < fieldCount; f += 1) {
    const matches = perFieldTokenMatches[f]!;
    if (matches.every((m) => m !== null)) {
      const sum = matches.reduce((acc, m) => acc + (m?.score ?? 0), 0);
      const weighted = sum * fields[f]!.weight;
      if (bestScore === null || weighted > bestScore) {
        bestScore = weighted;
      }
    }
  }

  // Fallback to cross-field AND: every token must match at least one field
  if (bestScore === null) {
    let crossScore = 0;
    for (let t = 0; t < prepared.tokens.length; t += 1) {
      let tokenBest: number | null = null;
      for (let f = 0; f < fieldCount; f += 1) {
        const match = perFieldTokenMatches[f]![t];
        if (!match) continue;
        const weighted = match.score * fields[f]!.weight;
        if (tokenBest === null || weighted > tokenBest) {
          tokenBest = weighted;
        }
      }
      if (tokenBest === null) return null;
      crossScore += tokenBest;
    }
    bestScore = crossScore * 0.9;
  }

  const fieldIndices = perFieldTokenMatches.map((matches) => {
    const collected: number[] = [];
    for (const m of matches) {
      if (m) collected.push(...m.indices);
    }
    return dedupeSorted(collected);
  });

  return {
    score: bestScore,
    fieldIndices,
  };
}

export function buildHighlightSegments(text: string, indices?: number[]): HighlightSegment[] {
  if (!text) return [];
  if (!indices || indices.length === 0) return [{ text, match: false }];

  const validSet = new Set<number>();
  for (const idx of indices) {
    if (idx >= 0 && idx < text.length) {
      let end = idx + 1;
      const code = text.charCodeAt(idx);
      if (code >= 0xd800 && code <= 0xdbff && end < text.length) {
        const low = text.charCodeAt(end);
        if (low >= 0xdc00 && low <= 0xdfff) {
          end += 1;
        }
      }
      for (let i = idx; i < end; i += 1) {
        validSet.add(i);
      }
      while (end < text.length) {
        const cp = text.codePointAt(end);
        if (cp === undefined) break;
        const ch = String.fromCodePoint(cp);
        if (!COMBINING_MARK_RE.test(ch)) break;
        for (let i = end; i < end + ch.length; i += 1) {
          validSet.add(i);
        }
        end += ch.length;
      }
    }
  }

  if (validSet.size === 0) return [{ text, match: false }];

  const segments: HighlightSegment[] = [];
  let runStart = 0;
  let inMatch = validSet.has(0);
  for (let i = 1; i <= text.length; i += 1) {
    const nextMatch = i < text.length ? validSet.has(i) : !inMatch;
    if (nextMatch !== inMatch) {
      segments.push({ text: text.slice(runStart, i), match: inMatch });
      runStart = i;
      inMatch = nextMatch;
    }
  }

  return segments;
}

export interface TabFieldsFuzzyMatch {
  displayTitle: string;
  displayUrl: string;
  score: number;
  titleIndices: number[];
  urlIndices: number[];
}

export function fuzzyMatchTabFields(
  query: string | PreparedFuzzyQuery,
  item: { title?: string; url: string },
  displayUrl?: string,
  locale?: ResolvedLocale
): TabFieldsFuzzyMatch | null {
  const prepared = toPreparedQuery(query);
  const host = extractHostname(item.url);
  const displayTitle = item.title?.trim() || host || t('common.untitled', undefined, locale);
  const visibleUrl = displayUrl ?? formatDisplayUrl(item.url, 60);

  if (prepared.tokens.length === 0) {
    return {
      displayTitle,
      displayUrl: visibleUrl,
      score: 0,
      titleIndices: [],
      urlIndices: [],
    };
  }

  const match = fuzzyMatchFields(prepared, [
    { text: displayTitle, weight: 1.3 },
    { text: host, weight: 1.15 },
    { text: visibleUrl, weight: 1.05 },
    { text: item.url, weight: 1.0 },
  ]);

  if (!match) return null;

  return {
    displayTitle,
    displayUrl: visibleUrl,
    score: match.score,
    titleIndices: match.fieldIndices[0] ?? [],
    urlIndices: match.fieldIndices[2] ?? [],
  };
}

export function fuzzyMatchTab(
  query: string | PreparedFuzzyQuery,
  tab: TabSnapshot,
  displayUrl?: string
): TabFuzzyMatch | null {
  const match = fuzzyMatchTabFields(query, tab, displayUrl);
  if (!match) return null;

  return {
    tab,
    score: match.score,
    titleIndices: match.titleIndices,
    urlIndices: match.urlIndices,
  };
}

export function fuzzyMatchGroupDetailed(
  query: string | PreparedFuzzyQuery,
  group: DuplicateGroup
): GroupFuzzyMatch | null {
  const prepared = toPreparedQuery(query);
  const keeperTab = group.tabs.find((tab) => tab.id === group.keeperId) ?? group.tabs[0];
  const cardTitle = keeperTab ? getTabDisplayTitle(keeperTab) : group.hostname || t('common.page');
  const cardDisplayUrl = formatDisplayUrl(group.displayUrl, 68);

  if (prepared.tokens.length === 0) {
    return {
      group,
      score: 0,
      cardTitle,
      cardDisplayUrl,
      cardTitleIndices: [],
      cardUrlIndices: [],
      tabMatches: new Map(),
    };
  }

  const allSameUrl = group.tabs.every((tab) => tab.url === group.tabs[0]?.url);
  const headerMatch = fuzzyMatchFields(prepared, [
    { text: cardTitle, weight: 1.25 },
    { text: group.hostname, weight: 1.15 },
    { text: cardDisplayUrl, weight: 1.05 },
    { text: group.displayUrl, weight: 1.0 },
  ]);

  let bestScore: number | null = headerMatch ? headerMatch.score : null;
  const tabMatches = new Map<number, TabFuzzyMatch>();

  for (const tab of group.tabs) {
    const visibleTabUrl = allSameUrl ? cardDisplayUrl : formatDisplayUrl(tab.url, 60);
    const tabMatch = fuzzyMatchTab(prepared, tab, visibleTabUrl);
    if (tabMatch) {
      tabMatches.set(tab.id, tabMatch);
      if (bestScore === null || tabMatch.score > bestScore) {
        bestScore = tabMatch.score;
      }
    }
  }

  if (bestScore === null) return null;

  return {
    group,
    score: bestScore,
    cardTitle,
    cardDisplayUrl,
    cardTitleIndices: headerMatch?.fieldIndices[0] ?? [],
    cardUrlIndices: headerMatch?.fieldIndices[2] ?? [],
    tabMatches,
  };
}

export function fuzzyMatchGroup(
  query: string | PreparedFuzzyQuery,
  group: DuplicateGroup
): number | null {
  return fuzzyMatchGroupDetailed(query, group)?.score ?? null;
}
