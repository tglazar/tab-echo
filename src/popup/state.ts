import { applyKeeperOverride } from '../shared/dedup';
import {
  fuzzyMatchFields,
  fuzzyMatchGroupDetailed,
  fuzzyMatchTab,
  fuzzyMatchTabFields,
  getTabDisplayTitle,
  prepareFuzzyQuery,
  type GroupFuzzyMatch,
  type TabFuzzyMatch,
} from '../shared/fuzzy';
import { t } from '../shared/i18n';
import {
  getActivePositiveOlderFilter,
  hasSearchQuery,
  matchesSearchFilters,
  parseSearchQuery,
  requiresDuplicateLookup,
  type ParsedSearchQuery,
} from '../shared/search-query';
import type {
  AutoSnapshot,
  ClosedTabRecord,
  DuplicateGroup,
  PopupStatePayload,
  SavedSession,
  SavedSessionTab,
  TabSnapshot,
  UndoBatch,
} from '../shared/types';
import { formatDisplayUrl } from '../shared/url-normalizer';
import { buildAllViewSections, getVisibleAllTabIds } from './all-groups';
import { isCommandQuery, type CommandItem } from './commands';

export type ActiveView = 'duplicates' | 'all' | 'saved' | 'history';
export type SavedSubView = 'sessions' | 'snapshots';

export interface AutoSnapshotTabMatch {
  tab: SavedSessionTab;
  displayTitle: string;
  displayUrl: string;
  titleIndices: number[];
  urlIndices: number[];
}

export interface AutoSnapshotWindowMatch {
  windowIndex: number;
  totalTabCount: number;
  tabs: AutoSnapshotTabMatch[];
}

export interface AutoSnapshotMatch {
  snapshot: AutoSnapshot;
  windows: AutoSnapshotWindowMatch[];
  partialMatch: boolean;
}

export interface SavedSessionTabMatch {
  tab: SavedSessionTab;
  displayTitle: string;
  displayUrl: string;
  titleIndices: number[];
  urlIndices: number[];
}

export interface SavedSessionMatch {
  session: SavedSession;
  titleIndices: number[];
  tabs: SavedSessionTabMatch[];
  partialTabMatch: boolean;
}

export interface HistoryRecordMatch {
  record: ClosedTabRecord;
  displayTitle: string;
  displayUrl: string;
  titleIndices: number[];
  urlIndices: number[];
}

export interface HistoryBatchMatch {
  batch: UndoBatch;
  records: HistoryRecordMatch[];
}

export interface UiState {
  data: PopupStatePayload | null;
  view: ActiveView;
  savedSubView: SavedSubView;
  query: string;
  prePaletteQuery: string | null;
  busy: boolean;
  keeperOverrides: Map<string, number>;
  selectedTabIds: Set<number>;
  selectionAnchorId: number | null;
  focusedRowIndex: number;
  renderedCommands: CommandItem[];
  confirmClearHistory: boolean;
  confirmClearSnapshots: boolean;
  expandedSnapshotIds: Set<string>;
  snapshotsExpandInitialized: boolean;
  editingSessionId: string | null;
  editingSessionDraft: string;
  editingWindowId: number | null;
  editingWindowDraft: string;
  collapsedWindowIds: Set<number>;
  collapsedTabGroupIds: Set<number>;
}

export function createInitialUiState(): UiState {
  return {
    data: null,
    view: 'duplicates',
    savedSubView: 'sessions',
    query: '',
    prePaletteQuery: null,
    busy: false,
    keeperOverrides: new Map(),
    selectedTabIds: new Set(),
    selectionAnchorId: null,
    focusedRowIndex: -1,
    renderedCommands: [],
    confirmClearHistory: false,
    confirmClearSnapshots: false,
    expandedSnapshotIds: new Set(),
    snapshotsExpandInitialized: false,
    editingSessionId: null,
    editingSessionDraft: '',
    editingWindowId: null,
    editingWindowDraft: '',
    collapsedWindowIds: new Set(),
    collapsedTabGroupIds: new Set(),
  };
}

export function pruneExpandedSnapshots(snapshots: readonly AutoSnapshot[], ui: UiState): void {
  if (snapshots.length === 0) {
    ui.expandedSnapshotIds.clear();
    ui.snapshotsExpandInitialized = false;
    return;
  }

  const validIds = new Set(snapshots.map((snapshot) => snapshot.id));
  for (const id of ui.expandedSnapshotIds) {
    if (!validIds.has(id)) {
      ui.expandedSnapshotIds.delete(id);
    }
  }

  if (!ui.snapshotsExpandInitialized) {
    ui.expandedSnapshotIds.add(snapshots[0]!.id);
    ui.snapshotsExpandInitialized = true;
  }
}

export function getEffectiveGroups(
  data: PopupStatePayload,
  keeperOverrides: Map<string, number>
): DuplicateGroup[] {
  return data.groups.map((group) => {
    const overrideId = keeperOverrides.get(group.key);
    if (overrideId === undefined) return group;
    return applyKeeperOverride(group, overrideId, data.settings);
  });
}

export function pruneKeeperOverrides(
  data: PopupStatePayload,
  keeperOverrides: Map<string, number>
): void {
  const validGroups = new Map(data.groups.map((group) => [group.key, group]));
  for (const [key, tabId] of keeperOverrides.entries()) {
    const group = validGroups.get(key);
    if (!group || !group.tabs.some((tab) => tab.id === tabId)) {
      keeperOverrides.delete(key);
    }
  }
}

export function remapKeeperOverrides(
  keeperOverrides: Map<string, number>,
  removedTabId: number,
  addedTabId: number
): void {
  for (const [key, tabId] of keeperOverrides.entries()) {
    if (tabId === removedTabId) {
      keeperOverrides.set(key, addedTabId);
    }
  }
}

export function getTabSearchQuery(rawQuery: string): string {
  return isCommandQuery(rawQuery) ? '' : rawQuery;
}

export function getFilteredTabResults(
  ui: UiState,
  now = Date.now(),
  precomputedParsed?: ParsedSearchQuery
): TabFuzzyMatch[] {
  const data = ui.data;
  if (!data) return [];
  const parsed = precomputedParsed ?? parseSearchQuery(getTabSearchQuery(ui.query));
  const hasFilters = parsed.filters.length > 0;
  const hasText = parsed.textQuery.tokens.length > 0;
  if (!hasFilters && !hasText) {
    return data.allTabs.map((tab) => ({
      tab,
      score: 0,
      titleIndices: [],
      urlIndices: [],
    }));
  }

  const duplicateTabIds =
    hasFilters && requiresDuplicateLookup(parsed.filters)
      ? new Set(data.groups.flatMap((group) => group.tabs.map((tab) => tab.id)))
      : null;

  const results: TabFuzzyMatch[] = [];
  for (const tab of data.allTabs) {
    if (
      hasFilters &&
      !matchesSearchFilters(
        parsed.filters,
        { ...tab, isDuplicate: duplicateTabIds?.has(tab.id) ?? false },
        now
      )
    ) {
      continue;
    }

    if (!hasText) {
      results.push({
        tab,
        score: 0,
        titleIndices: [],
        urlIndices: [],
      });
      continue;
    }

    const match = fuzzyMatchTab(parsed.textQuery, tab, formatDisplayUrl(tab.url, 60));
    if (match) results.push(match);
  }

  const hasPositiveOlder = Boolean(getActivePositiveOlderFilter(parsed.filters));

  if (hasText || hasPositiveOlder) {
    results.sort((a, b) => {
      if (hasText && b.score !== a.score) return b.score - a.score;
      if (hasPositiveOlder) {
        const aTs = a.tab.lastAccessed ?? 0;
        const bTs = b.tab.lastAccessed ?? 0;
        if (aTs !== bTs) return aTs - bTs;
      } else if (a.tab.active !== b.tab.active) {
        return a.tab.active ? -1 : 1;
      }
      if (a.tab.windowId !== b.tab.windowId) return a.tab.windowId - b.tab.windowId;
      if (a.tab.index !== b.tab.index) return a.tab.index - b.tab.index;
      return a.tab.id - b.tab.id;
    });
  }

  return results;
}

export function getFilteredGroupResults(
  groups: DuplicateGroup[],
  query: string,
  now = Date.now(),
  precomputedParsed?: ParsedSearchQuery
): GroupFuzzyMatch[] {
  const parsed = precomputedParsed ?? parseSearchQuery(getTabSearchQuery(query));
  const hasFilters = parsed.filters.length > 0;
  const hasText = parsed.textQuery.tokens.length > 0;

  if (!hasFilters) {
    if (!hasText) {
      return groups.map((group) => fuzzyMatchGroupDetailed(parsed.textQuery, group)!);
    }

    const scored: GroupFuzzyMatch[] = [];
    for (const group of groups) {
      const match = fuzzyMatchGroupDetailed(parsed.textQuery, group);
      if (match) scored.push(match);
    }

    scored.sort((a, b) => b.score - a.score);
    return scored;
  }

  const results: GroupFuzzyMatch[] = [];
  for (const group of groups) {
    const filterMatchedTabs = group.tabs.filter((tab) =>
      matchesSearchFilters(parsed.filters, { ...tab, isDuplicate: true }, now)
    );
    if (filterMatchedTabs.length === 0) continue;
    const matchedTabIds = new Set(filterMatchedTabs.map((tab) => tab.id));

    const keeperTab = group.tabs.find((tab) => tab.id === group.keeperId) ?? group.tabs[0];
    const cardTitle = keeperTab
      ? getTabDisplayTitle(keeperTab)
      : group.hostname || t('common.page');
    const cardDisplayUrl = formatDisplayUrl(group.displayUrl, 68);

    if (!hasText) {
      results.push({
        group,
        score: 0,
        cardTitle,
        cardDisplayUrl,
        cardTitleIndices: [],
        cardUrlIndices: [],
        tabMatches: new Map(),
        matchedTabIds,
      });
      continue;
    }

    const allSameUrl = group.tabs.every((tab) => tab.url === group.tabs[0]?.url);
    const keeperMatchedFilter = keeperTab
      ? filterMatchedTabs.some((tab) => tab.id === keeperTab.id)
      : false;
    const headerMatch = keeperMatchedFilter
      ? fuzzyMatchFields(parsed.textQuery, [
          { text: cardTitle, weight: 1.25 },
          { text: group.hostname, weight: 1.15 },
          { text: cardDisplayUrl, weight: 1.05 },
          { text: group.displayUrl, weight: 1.0 },
        ])
      : fuzzyMatchFields(parsed.textQuery, [
          { text: group.hostname, weight: 1.15 },
          { text: cardDisplayUrl, weight: 1.05 },
          { text: group.displayUrl, weight: 1.0 },
        ]);

    let bestScore: number | null = headerMatch ? headerMatch.score : null;
    const tabMatches = new Map<number, TabFuzzyMatch>();

    for (const tab of filterMatchedTabs) {
      const visibleTabUrl = allSameUrl ? cardDisplayUrl : formatDisplayUrl(tab.url, 60);
      const tabMatch = fuzzyMatchTab(parsed.textQuery, tab, visibleTabUrl);
      if (tabMatch) {
        tabMatches.set(tab.id, tabMatch);
        if (bestScore === null || tabMatch.score > bestScore) {
          bestScore = tabMatch.score;
        }
      }
    }

    if (bestScore === null) continue;

    results.push({
      group,
      score: bestScore,
      cardTitle,
      cardDisplayUrl,
      cardTitleIndices: keeperMatchedFilter ? (headerMatch?.fieldIndices[0] ?? []) : [],
      cardUrlIndices: keeperMatchedFilter
        ? (headerMatch?.fieldIndices[2] ?? [])
        : (headerMatch?.fieldIndices[1] ?? []),
      tabMatches,
      matchedTabIds,
    });
  }

  if (hasText) {
    results.sort((a, b) => b.score - a.score);
  }
  return results;
}

export function buildDuplicateCountByTabId(groups: DuplicateGroup[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const group of groups) {
    for (const tab of group.tabs) {
      map.set(tab.id, group.tabs.length);
    }
  }
  return map;
}

export function findTabById(ui: UiState, tabId: number): TabSnapshot | undefined {
  return ui.data?.allTabs.find((tab) => tab.id === tabId);
}

export function groupMatchesByWindow(
  matches: TabFuzzyMatch[],
  currentWindowId: number
): Array<{ windowId: number; matches: TabFuzzyMatch[] }> {
  const byWindow = new Map<number, TabFuzzyMatch[]>();
  for (const match of matches) {
    const list = byWindow.get(match.tab.windowId);
    if (list) list.push(match);
    else byWindow.set(match.tab.windowId, [match]);
  }

  return Array.from(byWindow.keys())
    .sort((a, b) => {
      if (a === currentWindowId) return -1;
      if (b === currentWindowId) return 1;
      return a - b;
    })
    .map((windowId) => ({
      windowId,
      matches: byWindow.get(windowId) ?? [],
    }));
}

export function getRemainingMatchingTabs(
  ui: UiState,
  groupResults: GroupFuzzyMatch[],
  now = Date.now(),
  precomputedParsed?: ParsedSearchQuery
): TabFuzzyMatch[] {
  const groupTabIds = new Set(groupResults.flatMap((result) => result.group.tabs.map((t) => t.id)));
  return getFilteredTabResults(ui, now, precomputedParsed).filter(
    (match) => !groupTabIds.has(match.tab.id)
  );
}

export function getFilteredUndoBatches(
  batches: readonly UndoBatch[],
  query: string,
  now = Date.now()
): HistoryBatchMatch[] {
  const parsed = parseSearchQuery(getTabSearchQuery(query));
  const hasFilters = parsed.filters.length > 0;
  const results: HistoryBatchMatch[] = [];

  for (const batch of batches) {
    const records: HistoryRecordMatch[] = [];
    for (const record of batch.tabs) {
      if (
        hasFilters &&
        !matchesSearchFilters(
          parsed.filters,
          {
            url: record.url,
            pinned: record.pinned,
            groupId: record.groupId,
            splitViewId: record.splitViewId,
            incognito: record.incognito,
            lastAccessed: batch.createdAt,
            isDuplicate: batch.source === 'duplicates',
          },
          now
        )
      ) {
        continue;
      }

      const match = fuzzyMatchTabFields(parsed.textQuery, record, formatDisplayUrl(record.url, 60));
      if (!match) continue;

      records.push({
        record,
        displayTitle: match.displayTitle,
        displayUrl: match.displayUrl,
        titleIndices: match.titleIndices,
        urlIndices: match.urlIndices,
      });
    }

    if (records.length > 0) {
      results.push({ batch, records });
    }
  }

  return results;
}

export function getFilteredSavedSessions(
  sessions: readonly SavedSession[],
  query: string,
  now = Date.now()
): SavedSessionMatch[] {
  const parsed = parseSearchQuery(getTabSearchQuery(query));
  const hasFilters = parsed.filters.length > 0;
  const hasTokens = parsed.textQuery.tokens.length > 0;
  const results: SavedSessionMatch[] = [];

  for (const session of sessions) {
    const filterMatchedTabs = hasFilters
      ? session.tabs.filter((tab) =>
          matchesSearchFilters(
            parsed.filters,
            {
              url: tab.url,
              pinned: tab.pinned,
              lastAccessed: session.createdAt,
            },
            now
          )
        )
      : session.tabs;

    if (hasFilters && filterMatchedTabs.length === 0) {
      continue;
    }

    const titleMatch = hasTokens
      ? fuzzyMatchFields(parsed.textQuery, [{ text: session.title, weight: 1.3 }])
      : null;

    const matchedTabs: SavedSessionTabMatch[] = [];
    for (const tab of filterMatchedTabs) {
      const match = fuzzyMatchTabFields(parsed.textQuery, tab, formatDisplayUrl(tab.url, 60));
      if (!match) continue;
      matchedTabs.push({
        tab,
        displayTitle: match.displayTitle,
        displayUrl: match.displayUrl,
        titleIndices: match.titleIndices,
        urlIndices: match.urlIndices,
      });
    }

    if (!hasTokens) {
      results.push({
        session,
        titleIndices: [],
        tabs: matchedTabs,
        partialTabMatch: filterMatchedTabs.length < session.tabs.length,
      });
      continue;
    }

    if (matchedTabs.length > 0) {
      results.push({
        session,
        titleIndices: titleMatch?.fieldIndices[0] ?? [],
        tabs: matchedTabs,
        partialTabMatch: matchedTabs.length < session.tabs.length,
      });
    } else if (titleMatch) {
      const allTabs: SavedSessionTabMatch[] = filterMatchedTabs.map((tab) => {
        const match = fuzzyMatchTabFields(
          prepareFuzzyQuery(''),
          tab,
          formatDisplayUrl(tab.url, 60)
        );
        return {
          tab,
          displayTitle: match?.displayTitle ?? (tab.title || tab.url),
          displayUrl: match?.displayUrl ?? formatDisplayUrl(tab.url, 60),
          titleIndices: [],
          urlIndices: [],
        };
      });
      results.push({
        session,
        titleIndices: titleMatch.fieldIndices[0] ?? [],
        tabs: allTabs,
        partialTabMatch: filterMatchedTabs.length < session.tabs.length,
      });
    }
  }

  return results;
}

export function getFilteredAutoSnapshots(
  snapshots: readonly AutoSnapshot[],
  query: string,
  now = Date.now()
): AutoSnapshotMatch[] {
  const parsed = parseSearchQuery(getTabSearchQuery(query));
  const hasFilters = parsed.filters.length > 0;
  const hasTokens = parsed.textQuery.tokens.length > 0;
  const emptyPreparedQuery = prepareFuzzyQuery('');
  const results: AutoSnapshotMatch[] = [];

  for (const snapshot of snapshots) {
    const matchedWindows: AutoSnapshotWindowMatch[] = [];
    let matchedTabCount = 0;

    for (let windowIndex = 0; windowIndex < snapshot.windows.length; windowIndex += 1) {
      const win = snapshot.windows[windowIndex]!;
      const groupTitleByKey = new Map<string, string>();
      for (const group of win.groups ?? []) {
        if (group.title) {
          groupTitleByKey.set(group.id, group.title);
        }
      }

      const windowNameMatched =
        hasTokens &&
        Boolean(
          win.customName &&
          fuzzyMatchFields(parsed.textQuery, [{ text: win.customName, weight: 1.2 }])
        );
      const matchedGroupKeys = new Set<string>();
      if (hasTokens) {
        for (const [groupKey, title] of groupTitleByKey.entries()) {
          if (fuzzyMatchFields(parsed.textQuery, [{ text: title, weight: 1.15 }])) {
            matchedGroupKeys.add(groupKey);
          }
        }
      }

      const matchedTabs: AutoSnapshotTabMatch[] = [];
      for (const tab of win.tabs) {
        if (
          hasFilters &&
          !matchesSearchFilters(
            parsed.filters,
            {
              url: tab.url,
              pinned: tab.pinned,
              groupId: !tab.pinned && tab.groupKey ? 1 : -1,
              lastAccessed: snapshot.createdAt,
            },
            now
          )
        ) {
          continue;
        }

        if (!hasTokens) {
          const match = fuzzyMatchTabFields(emptyPreparedQuery, tab, formatDisplayUrl(tab.url, 60));
          matchedTabs.push({
            tab,
            displayTitle: match?.displayTitle ?? (tab.title || tab.url),
            displayUrl: match?.displayUrl ?? formatDisplayUrl(tab.url, 60),
            titleIndices: [],
            urlIndices: [],
          });
          continue;
        }

        const tabMatch = fuzzyMatchTabFields(parsed.textQuery, tab, formatDisplayUrl(tab.url, 60));
        if (tabMatch) {
          matchedTabs.push({
            tab,
            displayTitle: tabMatch.displayTitle,
            displayUrl: tabMatch.displayUrl,
            titleIndices: tabMatch.titleIndices,
            urlIndices: tabMatch.urlIndices,
          });
          continue;
        }

        if (
          windowNameMatched ||
          (!tab.pinned && tab.groupKey && matchedGroupKeys.has(tab.groupKey))
        ) {
          const base = fuzzyMatchTabFields(emptyPreparedQuery, tab, formatDisplayUrl(tab.url, 60));
          matchedTabs.push({
            tab,
            displayTitle: base?.displayTitle ?? (tab.title || tab.url),
            displayUrl: base?.displayUrl ?? formatDisplayUrl(tab.url, 60),
            titleIndices: [],
            urlIndices: [],
          });
        }
      }

      if (matchedTabs.length > 0) {
        matchedTabCount += matchedTabs.length;
        matchedWindows.push({
          windowIndex,
          totalTabCount: win.tabs.length,
          tabs: matchedTabs,
        });
      }
    }

    if (matchedWindows.length > 0) {
      results.push({
        snapshot,
        windows: matchedWindows,
        partialMatch: matchedTabCount < snapshot.tabCount,
      });
    }
  }

  return results;
}

export function getVisibleTabIds(
  ui: UiState,
  effectiveGroups: DuplicateGroup[],
  now = Date.now(),
  precomputedParsed?: ParsedSearchQuery
): number[] {
  const data = ui.data;
  if (!data || ui.view === 'history' || ui.view === 'saved') return [];

  const searchQuery = getTabSearchQuery(ui.query);
  const parsed = precomputedParsed ?? parseSearchQuery(searchQuery);
  const hasQuery =
    precomputedParsed !== undefined
      ? parsed.filters.length > 0 || parsed.textQuery.tokens.length > 0
      : hasSearchQuery(searchQuery);

  if (ui.view === 'duplicates') {
    const ids: number[] = [];
    const groupResults = getFilteredGroupResults(effectiveGroups, searchQuery, now, parsed);
    for (const result of groupResults) {
      for (const tab of result.group.tabs) {
        if (!result.matchedTabIds || result.matchedTabIds.has(tab.id)) {
          ids.push(tab.id);
        }
      }
    }
    if (hasQuery) {
      for (const match of getRemainingMatchingTabs(ui, groupResults, now, parsed)) {
        ids.push(match.tab.id);
      }
    }
    return ids;
  }

  const matches = getFilteredTabResults(ui, now, parsed);
  if (getActivePositiveOlderFilter(parsed.filters)) {
    return matches.map((match) => match.tab.id);
  }
  const sections = buildAllViewSections(
    matches,
    data.tabGroups,
    data.currentWindowId,
    data.settings
  );
  return getVisibleAllTabIds(sections, ui.collapsedWindowIds, ui.collapsedTabGroupIds, hasQuery);
}
