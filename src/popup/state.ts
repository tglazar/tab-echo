import { applyKeeperOverride } from '../shared/dedup';
import {
  fuzzyMatchFields,
  fuzzyMatchGroupDetailed,
  fuzzyMatchTab,
  fuzzyMatchTabFields,
  hasFuzzyTokens,
  prepareFuzzyQuery,
  type GroupFuzzyMatch,
  type TabFuzzyMatch,
} from '../shared/fuzzy';
import type {
  ClosedTabRecord,
  DuplicateGroup,
  PopupStatePayload,
  SavedSession,
  SavedSessionTab,
  TabSnapshot,
  UndoBatch,
} from '../shared/types';
import { formatDisplayUrl } from '../shared/url-normalizer';
import { isCommandQuery, type CommandItem } from './commands';

export type ActiveView = 'duplicates' | 'all' | 'saved' | 'history';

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
  query: string;
  busy: boolean;
  keeperOverrides: Map<string, number>;
  selectedTabIds: Set<number>;
  selectionAnchorId: number | null;
  focusedRowIndex: number;
  renderedCommands: CommandItem[];
  confirmClearHistory: boolean;
  editingSessionId: string | null;
  editingSessionDraft: string;
}

export function createInitialUiState(): UiState {
  return {
    data: null,
    view: 'duplicates',
    query: '',
    busy: false,
    keeperOverrides: new Map(),
    selectedTabIds: new Set(),
    selectionAnchorId: null,
    focusedRowIndex: -1,
    renderedCommands: [],
    confirmClearHistory: false,
    editingSessionId: null,
    editingSessionDraft: '',
  };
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

export function getTabSearchQuery(rawQuery: string): string {
  return isCommandQuery(rawQuery) ? '' : rawQuery;
}

export function getFilteredTabResults(ui: UiState): TabFuzzyMatch[] {
  const data = ui.data;
  if (!data) return [];
  const prepared = prepareFuzzyQuery(getTabSearchQuery(ui.query));
  if (prepared.tokens.length === 0) {
    return data.allTabs.map((tab) => ({
      tab,
      score: 0,
      titleIndices: [],
      urlIndices: [],
    }));
  }

  const results: TabFuzzyMatch[] = [];
  for (const tab of data.allTabs) {
    const match = fuzzyMatchTab(prepared, tab, formatDisplayUrl(tab.url, 60));
    if (match) results.push(match);
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.tab.active !== b.tab.active) return a.tab.active ? -1 : 1;
    if (a.tab.windowId !== b.tab.windowId) return a.tab.windowId - b.tab.windowId;
    return a.tab.index - b.tab.index;
  });

  return results;
}

export function getFilteredGroupResults(
  groups: DuplicateGroup[],
  query: string
): GroupFuzzyMatch[] {
  const prepared = prepareFuzzyQuery(query);
  if (prepared.tokens.length === 0) {
    return groups.map((group) => fuzzyMatchGroupDetailed(prepared, group)!);
  }

  const scored: GroupFuzzyMatch[] = [];
  for (const group of groups) {
    const match = fuzzyMatchGroupDetailed(prepared, group);
    if (match) scored.push(match);
  }

  scored.sort((a, b) => b.score - a.score);
  return scored;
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
  groupResults: GroupFuzzyMatch[]
): TabFuzzyMatch[] {
  const groupTabIds = new Set(groupResults.flatMap((result) => result.group.tabs.map((t) => t.id)));
  return getFilteredTabResults(ui).filter((match) => !groupTabIds.has(match.tab.id));
}

export function getFilteredUndoBatches(
  batches: readonly UndoBatch[],
  query: string
): HistoryBatchMatch[] {
  const prepared = prepareFuzzyQuery(getTabSearchQuery(query));
  const results: HistoryBatchMatch[] = [];

  for (const batch of batches) {
    const records: HistoryRecordMatch[] = [];
    for (const record of batch.tabs) {
      const match = fuzzyMatchTabFields(prepared, record, formatDisplayUrl(record.url, 60));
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
  query: string
): SavedSessionMatch[] {
  const prepared = prepareFuzzyQuery(getTabSearchQuery(query));
  const hasTokens = prepared.tokens.length > 0;
  const results: SavedSessionMatch[] = [];

  for (const session of sessions) {
    const titleMatch = hasTokens
      ? fuzzyMatchFields(prepared, [{ text: session.title, weight: 1.3 }])
      : null;

    const matchedTabs: SavedSessionTabMatch[] = [];
    for (const tab of session.tabs) {
      const match = fuzzyMatchTabFields(prepared, tab, formatDisplayUrl(tab.url, 60));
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
        partialTabMatch: false,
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
      const allTabs: SavedSessionTabMatch[] = session.tabs.map((tab) => {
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
        partialTabMatch: false,
      });
    }
  }

  return results;
}

export function getVisibleTabIds(ui: UiState, effectiveGroups: DuplicateGroup[]): number[] {
  const data = ui.data;
  if (!data || ui.view === 'history' || ui.view === 'saved') return [];

  const searchQuery = getTabSearchQuery(ui.query);

  if (ui.view === 'duplicates') {
    const ids: number[] = [];
    const groupResults = getFilteredGroupResults(effectiveGroups, searchQuery);
    for (const result of groupResults) {
      for (const tab of result.group.tabs) {
        ids.push(tab.id);
      }
    }
    if (hasFuzzyTokens(searchQuery)) {
      for (const match of getRemainingMatchingTabs(ui, groupResults)) {
        ids.push(match.tab.id);
      }
    }
    return ids;
  }

  const matches = getFilteredTabResults(ui);
  const distinctWindowIds = new Set(matches.map((m) => m.tab.windowId));
  if (data.settings.scope === 'all-windows' && distinctWindowIds.size > 1) {
    return groupMatchesByWindow(matches, data.currentWindowId).flatMap((entry) =>
      entry.matches.map((match) => match.tab.id)
    );
  }
  return matches.map((match) => match.tab.id);
}
