import { applyKeeperOverride } from '../shared/dedup';
import type { DuplicateGroup, PopupStatePayload, TabSnapshot } from '../shared/types';

export type ActiveView = 'duplicates' | 'all';

export interface UiState {
  data: PopupStatePayload | null;
  view: ActiveView;
  query: string;
  busy: boolean;
  keeperOverrides: Map<string, number>;
  focusedRowIndex: number;
}

export function createInitialUiState(): UiState {
  return {
    data: null,
    view: 'duplicates',
    query: '',
    busy: false,
    keeperOverrides: new Map(),
    focusedRowIndex: -1,
  };
}

export function normalizeQuery(raw: string): string {
  return raw.trim().toLowerCase();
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

function tabMatchesQuery(tab: TabSnapshot, q: string): boolean {
  if (!q) return true;
  return tab.title.toLowerCase().includes(q) || tab.url.toLowerCase().includes(q);
}

function groupMatchesQuery(group: DuplicateGroup, q: string): boolean {
  if (!q) return true;
  if (group.displayUrl.toLowerCase().includes(q)) return true;
  if (group.hostname.toLowerCase().includes(q)) return true;
  return group.tabs.some((tab) => tabMatchesQuery(tab, q));
}

export function getFilteredTabs(ui: UiState): TabSnapshot[] {
  const data = ui.data;
  if (!data) return [];
  const q = normalizeQuery(ui.query);
  return data.allTabs.filter((tab) => tabMatchesQuery(tab, q));
}

export function getFilteredGroups(groups: DuplicateGroup[], query: string): DuplicateGroup[] {
  const q = normalizeQuery(query);
  return groups.filter((group) => groupMatchesQuery(group, q));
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
