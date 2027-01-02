import type { ResolvedLocale } from './i18n';
import type { TabGroupSnapshot, TabSnapshot, TabSortBy, TabSortDirection } from './types';
import { extractHostname, isGroupableHttpUrl } from './url-normalizer';
import { hasValidLastAccessed, isValidSplitViewId } from './utils';

export interface SortPlanOptions {
  sortBy: TabSortBy;
  direction?: TabSortDirection;
  locale?: ResolvedLocale;
}

export interface GroupSortPlan {
  baseIndex: number;
  orderedTabIds: number[];
  changed: boolean;
}

export interface WindowGroupSortBlock {
  groupId: number;
  targetIndex: number;
  tabIds: number[];
}

export interface WindowSortPlan {
  baseIndex: number;
  groups: WindowGroupSortBlock[];
  ungroupedStartIndex: number;
  ungroupedTabIds: number[];
  finalUnpinnedOrder: number[];
  changed: boolean;
}

interface SortUnit {
  tabs: TabSnapshot[];
  firstIndex: number;
}

interface DomainSortKey {
  isHttp: boolean;
  host: string;
  url: string;
}

export function stripWwwPrefix(hostname: string): string {
  const lower = hostname.toLowerCase();
  if (lower.startsWith('www.')) {
    const rest = lower.slice(4);
    if (rest.includes('.')) return rest;
  }
  return lower;
}

function getDomainSortKey(tab: TabSnapshot): DomainSortKey {
  const isHttp = isGroupableHttpUrl(tab.url);
  if (!isHttp) {
    return { isHttp: false, host: '', url: tab.url.toLowerCase() };
  }
  const host = stripWwwPrefix(extractHostname(tab.url));
  return { isHttp: true, host, url: tab.url.toLowerCase() };
}

function buildSplitViewUnits(tabs: readonly TabSnapshot[]): SortUnit[] {
  const units: SortUnit[] = [];
  const unitBySplitId = new Map<number, SortUnit>();

  for (const tab of tabs) {
    if (isValidSplitViewId(tab.splitViewId)) {
      const existing = unitBySplitId.get(tab.splitViewId);
      if (existing) {
        existing.tabs.push(tab);
        continue;
      }
      const unit: SortUnit = { tabs: [tab], firstIndex: tab.index };
      unitBySplitId.set(tab.splitViewId, unit);
      units.push(unit);
      continue;
    }
    units.push({ tabs: [tab], firstIndex: tab.index });
  }

  return units;
}

function getUnitTimestamp(
  tabs: readonly TabSnapshot[],
  direction: TabSortDirection
): number | null {
  let best: number | null = null;
  for (const tab of tabs) {
    if (!hasValidLastAccessed(tab.lastAccessed)) continue;
    if (best === null) {
      best = tab.lastAccessed;
    } else if (direction === 'desc') {
      if (tab.lastAccessed > best) best = tab.lastAccessed;
    } else if (tab.lastAccessed < best) {
      best = tab.lastAccessed;
    }
  }
  return best;
}

function compareDomainKeys(
  a: DomainSortKey,
  b: DomainSortKey,
  direction: TabSortDirection,
  collator: Intl.Collator
): number {
  if (a.isHttp !== b.isHttp) return a.isHttp ? -1 : 1;
  const dir = direction === 'desc' ? -1 : 1;
  if (a.isHttp && b.isHttp) {
    const hostCmp = collator.compare(a.host, b.host);
    if (hostCmp !== 0) return hostCmp * dir;
  }
  const urlCmp = collator.compare(a.url, b.url);
  if (urlCmp !== 0) return urlCmp * dir;
  return 0;
}

function compareTimestamps(
  aTs: number | null,
  bTs: number | null,
  direction: TabSortDirection
): number {
  if (aTs === null && bTs === null) return 0;
  // Missing/invalid timestamps always sort at the end regardless of direction.
  if (aTs === null) return 1;
  if (bTs === null) return -1;
  if (aTs === bTs) return 0;
  return direction === 'desc' ? bTs - aTs : aTs - bTs;
}

function resolveDirection(sortBy: TabSortBy, direction?: TabSortDirection): TabSortDirection {
  return direction ?? (sortBy === 'lastAccessed' ? 'desc' : 'asc');
}

function makeCollator(locale?: ResolvedLocale): Intl.Collator {
  return new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
}

function compareSortUnits(
  a: SortUnit,
  b: SortUnit,
  sortBy: TabSortBy,
  direction: TabSortDirection,
  collator: Intl.Collator
): number {
  const aFirst = a.tabs[0]!;
  const bFirst = b.tabs[0]!;

  if (sortBy === 'domain') {
    const cmp = compareDomainKeys(
      getDomainSortKey(aFirst),
      getDomainSortKey(bFirst),
      direction,
      collator
    );
    if (cmp !== 0) return cmp;
  } else if (sortBy === 'title') {
    const dir = direction === 'desc' ? -1 : 1;
    const aTitle = (aFirst.title || aFirst.url).trim();
    const bTitle = (bFirst.title || bFirst.url).trim();
    const cmp = collator.compare(aTitle, bTitle);
    if (cmp !== 0) return cmp * dir;
  } else {
    const cmp = compareTimestamps(
      getUnitTimestamp(a.tabs, direction),
      getUnitTimestamp(b.tabs, direction),
      direction
    );
    if (cmp !== 0) return cmp;
  }

  if (a.firstIndex !== b.firstIndex) return a.firstIndex - b.firstIndex;
  return aFirst.id - bFirst.id;
}

function sortTabPool(
  pool: readonly TabSnapshot[],
  sortBy: TabSortBy,
  direction: TabSortDirection,
  collator: Intl.Collator
): TabSnapshot[] {
  const units = buildSplitViewUnits(pool);
  units.sort((a, b) => compareSortUnits(a, b, sortBy, direction, collator));
  return units.flatMap((unit) => unit.tabs);
}

export function planGroupTabSort(
  windowTabs: readonly TabSnapshot[],
  groupId: number,
  options: SortPlanOptions
): GroupSortPlan {
  const groupTabs = [...windowTabs]
    .filter((tab) => !tab.pinned && tab.groupId === groupId)
    .sort((a, b) => a.index - b.index);

  if (groupTabs.length <= 1) {
    return { baseIndex: 0, orderedTabIds: [], changed: false };
  }

  const direction = resolveDirection(options.sortBy, options.direction);
  const collator = makeCollator(options.locale);
  const sortedTabs = sortTabPool(groupTabs, options.sortBy, direction, collator);
  const orderedTabIds = sortedTabs.map((tab) => tab.id);
  const baseIndex = groupTabs[0]!.index;
  const changed = orderedTabIds.some((id, idx) => id !== groupTabs[idx]!.id);

  return { baseIndex, orderedTabIds, changed };
}

export function planWindowTabSort(
  windowTabs: readonly TabSnapshot[],
  tabGroups: readonly TabGroupSnapshot[],
  options: SortPlanOptions
): WindowSortPlan {
  const sorted = [...windowTabs].sort((a, b) => a.index - b.index);
  const pinnedCount = sorted.filter((tab) => tab.pinned).length;
  const unpinned = sorted.filter((tab) => !tab.pinned);

  if (unpinned.length <= 1) {
    return {
      baseIndex: pinnedCount,
      groups: [],
      ungroupedStartIndex: pinnedCount,
      ungroupedTabIds: [],
      finalUnpinnedOrder: [],
      changed: false,
    };
  }

  const direction = resolveDirection(options.sortBy, options.direction);
  const collator = makeCollator(options.locale);
  const groupMetaById = new Map<number, TabGroupSnapshot>();
  for (const meta of tabGroups) {
    groupMetaById.set(meta.id, meta);
  }

  const tabsByGroup = new Map<number, TabSnapshot[]>();
  const ungrouped: TabSnapshot[] = [];
  for (const tab of unpinned) {
    if (tab.groupId > -1) {
      const list = tabsByGroup.get(tab.groupId);
      if (list) list.push(tab);
      else tabsByGroup.set(tab.groupId, [tab]);
    } else {
      ungrouped.push(tab);
    }
  }

  const groupEntries = Array.from(tabsByGroup.entries()).map(([groupId, rawTabs]) => {
    const sortedTabs = sortTabPool(rawTabs, options.sortBy, direction, collator);
    return {
      groupId,
      meta: groupMetaById.get(groupId),
      firstOriginalIndex: rawTabs[0]!.index,
      sortedTabs,
    };
  });

  groupEntries.sort((a, b) => {
    const aFirst = a.sortedTabs[0]!;
    const bFirst = b.sortedTabs[0]!;

    if (options.sortBy === 'domain') {
      const cmp = compareDomainKeys(
        getDomainSortKey(aFirst),
        getDomainSortKey(bFirst),
        direction,
        collator
      );
      if (cmp !== 0) return cmp;
    } else if (options.sortBy === 'title') {
      const dir = direction === 'desc' ? -1 : 1;
      const aTitle = (a.meta?.title.trim() || aFirst.title || aFirst.url).trim();
      const bTitle = (b.meta?.title.trim() || bFirst.title || bFirst.url).trim();
      const cmp = collator.compare(aTitle, bTitle);
      if (cmp !== 0) return cmp * dir;
    } else {
      const cmp = compareTimestamps(
        getUnitTimestamp(a.sortedTabs, direction),
        getUnitTimestamp(b.sortedTabs, direction),
        direction
      );
      if (cmp !== 0) return cmp;
    }

    if (a.firstOriginalIndex !== b.firstOriginalIndex) {
      return a.firstOriginalIndex - b.firstOriginalIndex;
    }
    return a.groupId - b.groupId;
  });

  let cursor = pinnedCount;
  const groups: WindowGroupSortBlock[] = [];
  const finalUnpinnedOrder: number[] = [];

  for (const entry of groupEntries) {
    const tabIds = entry.sortedTabs.map((tab) => tab.id);
    groups.push({
      groupId: entry.groupId,
      targetIndex: cursor,
      tabIds,
    });
    finalUnpinnedOrder.push(...tabIds);
    cursor += tabIds.length;
  }

  const ungroupedStartIndex = cursor;
  const sortedUngrouped = sortTabPool(ungrouped, options.sortBy, direction, collator);
  const ungroupedTabIds = sortedUngrouped.map((tab) => tab.id);
  finalUnpinnedOrder.push(...ungroupedTabIds);

  const changed = finalUnpinnedOrder.some((id, idx) => id !== unpinned[idx]!.id);

  return {
    baseIndex: pinnedCount,
    groups,
    ungroupedStartIndex,
    ungroupedTabIds,
    finalUnpinnedOrder,
    changed,
  };
}
