import { applyKeeperOverride } from '../shared/dedup';
import {
  fuzzyMatchGroupDetailed,
  fuzzyMatchTab,
  prepareFuzzyQuery,
  type GroupFuzzyMatch,
  type TabFuzzyMatch,
} from '../shared/fuzzy';
import type { DuplicateGroup, PopupStatePayload, TabSnapshot } from '../shared/types';
import { formatDisplayUrl } from '../shared/url-normalizer';
import type { CommandItem } from './commands';

export type ActiveView = 'duplicates' | 'all';

export interface UiState {
  data: PopupStatePayload | null;
  view: ActiveView;
  query: string;
  busy: boolean;
  keeperOverrides: Map<string, number>;
  focusedRowIndex: number;
  renderedCommands: CommandItem[];
}

export function createInitialUiState(): UiState {
  return {
    data: null,
    view: 'duplicates',
    query: '',
    busy: false,
    keeperOverrides: new Map(),
    focusedRowIndex: -1,
    renderedCommands: [],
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

export function getFilteredTabResults(ui: UiState): TabFuzzyMatch[] {
  const data = ui.data;
  if (!data) return [];
  const prepared = prepareFuzzyQuery(ui.query);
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
