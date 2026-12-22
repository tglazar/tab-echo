import { t, type ResolvedLocale } from './i18n';
import {
  SPLIT_VIEW_ID_NONE,
  type DuplicateGroup,
  type TabEchoSettings,
  type TabSnapshot,
} from './types';
import { extractHostname, isDomainWhitelisted, normalizeTabUrl } from './url-normalizer';

function compareTabsDeterministic(a: TabSnapshot, b: TabSnapshot): number {
  if (a.windowId !== b.windowId) return a.windowId - b.windowId;
  if (a.index !== b.index) return a.index - b.index;
  return a.id - b.id;
}

export function isInSplitView(tab: Pick<TabSnapshot, 'splitViewId'>): boolean {
  return (
    typeof tab.splitViewId === 'number' &&
    Number.isFinite(tab.splitViewId) &&
    tab.splitViewId !== SPLIT_VIEW_ID_NONE &&
    tab.splitViewId >= 0
  );
}

function isProtectedTab(tab: TabSnapshot, settings: TabEchoSettings): boolean {
  return (
    (settings.protectPinned && tab.pinned) ||
    (settings.protectAudible && tab.audible) ||
    (settings.protectSplitView && isInSplitView(tab))
  );
}

function hasValidLastAccessed(tab: TabSnapshot): tab is TabSnapshot & { lastAccessed: number } {
  return typeof tab.lastAccessed === 'number' && Number.isFinite(tab.lastAccessed);
}

function chooseKeeper(
  sortedTabs: TabSnapshot[],
  settings: TabEchoSettings,
  currentWindowId?: number
): TabSnapshot {
  const activeCandidate =
    currentWindowId !== undefined
      ? (sortedTabs.find((tab) => tab.active && tab.windowId === currentWindowId) ??
        sortedTabs.find((tab) => tab.active))
      : sortedTabs.find((tab) => tab.active);

  const pickByPosition = (preferNewest: boolean): TabSnapshot => {
    if (settings.protectPinned) {
      const pinnedTabs = sortedTabs.filter((tab) => tab.pinned);
      if (pinnedTabs.length > 0) {
        return preferNewest ? pinnedTabs[pinnedTabs.length - 1] : pinnedTabs[0];
      }
    }
    return preferNewest ? sortedTabs[sortedTabs.length - 1] : sortedTabs[0];
  };

  const pickByLastAccessed = (): TabSnapshot => {
    const pinnedTabs = settings.protectPinned ? sortedTabs.filter((tab) => tab.pinned) : [];
    const candidates = pinnedTabs.length > 0 ? pinnedTabs : sortedTabs;
    const withTimestamp = candidates.filter(hasValidLastAccessed);
    if (withTimestamp.length > 0) {
      let best = withTimestamp[0];
      for (const candidate of withTimestamp.slice(1)) {
        if (candidate.lastAccessed > best.lastAccessed) {
          best = candidate;
        } else if (candidate.lastAccessed === best.lastAccessed) {
          const candidateCurrentActive =
            currentWindowId !== undefined &&
            candidate.active &&
            candidate.windowId === currentWindowId;
          const bestCurrentActive =
            currentWindowId !== undefined && best.active && best.windowId === currentWindowId;
          if (candidateCurrentActive && !bestCurrentActive) {
            best = candidate;
          } else if (
            candidateCurrentActive === bestCurrentActive &&
            candidate.active &&
            !best.active
          ) {
            best = candidate;
          }
        }
      }
      return best;
    }

    const candidateActive =
      currentWindowId !== undefined
        ? (candidates.find((tab) => tab.active && tab.windowId === currentWindowId) ??
          candidates.find((tab) => tab.active))
        : candidates.find((tab) => tab.active);
    return candidateActive ?? candidates[0];
  };

  switch (settings.keepStrategy) {
    case 'active-or-oldest':
      return activeCandidate ?? pickByPosition(false);
    case 'active-or-newest':
      return activeCandidate ?? pickByPosition(true);
    case 'last-accessed':
      return pickByLastAccessed();
    case 'oldest':
      return pickByPosition(false);
    case 'newest':
      return pickByPosition(true);
  }
}

function buildGroupKey(tab: TabSnapshot, normalizedUrl: string, settings: TabEchoSettings): string {
  switch (settings.scope) {
    case 'window':
      return `w:${tab.windowId}|${normalizedUrl}`;
    case 'tab-group':
      return `w:${tab.windowId}:g:${tab.groupId}|${normalizedUrl}`;
    case 'all-windows':
      return `all|${normalizedUrl}`;
  }
}

function buildDuplicateGroup(
  key: string,
  normalizedUrl: string,
  tabs: TabSnapshot[],
  settings: TabEchoSettings,
  currentWindowId?: number,
  forcedKeeperId?: number
): DuplicateGroup {
  const sorted = [...tabs].sort(compareTabsDeterministic);
  const forcedKeeper =
    forcedKeeperId !== undefined ? sorted.find((t) => t.id === forcedKeeperId) : undefined;
  const keeper = forcedKeeper ?? chooseKeeper(sorted, settings, currentWindowId);

  const closableIds: number[] = [];
  const protectedIds: number[] = [];

  for (const tab of sorted) {
    if (tab.id === keeper.id) continue;
    if (isProtectedTab(tab, settings)) {
      protectedIds.push(tab.id);
    } else {
      closableIds.push(tab.id);
    }
  }

  const windowIds = Array.from(new Set(sorted.map((t) => t.windowId)));

  return {
    key,
    displayUrl: normalizedUrl,
    hostname: extractHostname(keeper.url),
    tabs: sorted,
    keeperId: keeper.id,
    closableIds,
    protectedIds,
    windowIds,
  };
}

export function findDuplicateGroups(
  tabs: TabSnapshot[],
  settings: TabEchoSettings,
  currentWindowId?: number
): DuplicateGroup[] {
  const buckets = new Map<string, { displayUrl: string; tabs: TabSnapshot[] }>();

  for (const tab of tabs) {
    if (
      currentWindowId !== undefined &&
      settings.scope !== 'all-windows' &&
      tab.windowId !== currentWindowId
    ) {
      continue;
    }

    const normalizedUrl = normalizeTabUrl(tab.url, settings.matchMode);
    if (!normalizedUrl) continue;
    if (isDomainWhitelisted(tab.url, settings.whitelistDomains)) continue;

    const key = buildGroupKey(tab, normalizedUrl, settings);
    const existing = buckets.get(key);
    if (existing) {
      existing.tabs.push(tab);
    } else {
      buckets.set(key, { displayUrl: normalizedUrl, tabs: [tab] });
    }
  }

  const groups: DuplicateGroup[] = [];
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.tabs.length > 1) {
      groups.push(
        buildDuplicateGroup(key, bucket.displayUrl, bucket.tabs, settings, currentWindowId)
      );
    }
  }

  return groups.sort((a, b) => {
    if (b.tabs.length !== a.tabs.length) return b.tabs.length - a.tabs.length;
    return a.displayUrl.localeCompare(b.displayUrl);
  });
}

export function findDuplicatesForTab(
  tabs: TabSnapshot[],
  targetTabId: number,
  settings: TabEchoSettings
): DuplicateGroup | null {
  const targetTab = tabs.find((tab) => tab.id === targetTabId);
  if (!targetTab) return null;

  const normalizedUrl = normalizeTabUrl(targetTab.url, settings.matchMode);
  if (!normalizedUrl) return null;
  if (isDomainWhitelisted(targetTab.url, settings.whitelistDomains)) return null;

  const targetKey = buildGroupKey(targetTab, normalizedUrl, settings);
  const matching = tabs.filter((tab) => {
    const candidateNormalized = normalizeTabUrl(tab.url, settings.matchMode);
    if (!candidateNormalized) return false;
    return buildGroupKey(tab, candidateNormalized, settings) === targetKey;
  });

  if (matching.length < 2) return null;

  return buildDuplicateGroup(
    targetKey,
    normalizedUrl,
    matching,
    settings,
    targetTab.windowId,
    targetTab.id
  );
}

export function findExistingDuplicateForNewTab(
  tabs: TabSnapshot[],
  newTab: TabSnapshot,
  settings: TabEchoSettings
): TabSnapshot | null {
  if (settings.protectPinned && newTab.pinned) return null;
  if (settings.protectAudible && newTab.audible) return null;
  if (settings.protectSplitView && isInSplitView(newTab)) return null;

  const normalizedUrl = normalizeTabUrl(newTab.url, settings.matchMode);
  if (!normalizedUrl) return null;
  if (isDomainWhitelisted(newTab.url, settings.whitelistDomains)) return null;

  const targetKey = buildGroupKey(newTab, normalizedUrl, settings);
  const candidates = tabs
    .filter((tab) => {
      if (tab.id === newTab.id) return false;
      const candidateNormalized = normalizeTabUrl(tab.url, settings.matchMode);
      if (!candidateNormalized) return false;
      return buildGroupKey(tab, candidateNormalized, settings) === targetKey;
    })
    .sort((a, b) => {
      // Prefer keeping an active or pinned existing tab, then last-accessed (when configured) or oldest
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.active !== b.active) return a.active ? -1 : 1;
      if (settings.keepStrategy === 'last-accessed') {
        const aHas = hasValidLastAccessed(a);
        const bHas = hasValidLastAccessed(b);
        if (aHas && bHas && a.lastAccessed !== b.lastAccessed) {
          return b.lastAccessed - a.lastAccessed;
        }
        if (aHas !== bHas) return aHas ? -1 : 1;
      }
      return compareTabsDeterministic(a, b);
    });

  return candidates[0] ?? null;
}

export function countTotalExtras(groups: DuplicateGroup[]): number {
  return groups.reduce((sum, group) => sum + Math.max(0, group.tabs.length - 1), 0);
}

export function countTotalClosable(groups: DuplicateGroup[]): number {
  return groups.reduce((sum, group) => sum + group.closableIds.length, 0);
}

export function applyKeeperOverride(
  group: DuplicateGroup,
  keeperTabId: number,
  settings: TabEchoSettings
): DuplicateGroup {
  const target = group.tabs.find((tab) => tab.id === keeperTabId);
  if (!target) return group;

  const closableIds: number[] = [];
  const protectedIds: number[] = [];

  for (const tab of group.tabs) {
    if (tab.id === keeperTabId) continue;
    if (isProtectedTab(tab, settings)) {
      protectedIds.push(tab.id);
    } else {
      closableIds.push(tab.id);
    }
  }

  return {
    ...group,
    keeperId: keeperTabId,
    closableIds,
    protectedIds,
  };
}

export function getKeeperReasonLabel(
  group: DuplicateGroup,
  settings: TabEchoSettings,
  isManualOverride = false,
  locale?: ResolvedLocale
): string {
  if (isManualOverride) return t('keeper.selected', undefined, locale);

  const keeper = group.tabs.find((tab) => tab.id === group.keeperId);
  if (
    keeper?.active &&
    (settings.keepStrategy === 'active-or-oldest' || settings.keepStrategy === 'active-or-newest')
  ) {
    return t('keeper.active', undefined, locale);
  }
  if (settings.protectPinned && keeper?.pinned) {
    return t('keeper.pinned', undefined, locale);
  }
  if (settings.keepStrategy === 'last-accessed') {
    return t('keeper.lastAccessed', undefined, locale);
  }
  if (settings.keepStrategy === 'newest' || settings.keepStrategy === 'active-or-newest') {
    return t('keeper.newest', undefined, locale);
  }
  return t('keeper.oldest', undefined, locale);
}

export function buildWindowLabelMap(
  tabs: TabSnapshot[],
  currentWindowId: number,
  locale?: ResolvedLocale
): Map<number, string> {
  const uniqueIds = Array.from(new Set(tabs.map((tab) => tab.windowId))).sort((a, b) => a - b);
  const map = new Map<number, string>();
  const hasCurrent = uniqueIds.includes(currentWindowId);

  let nextNumber = hasCurrent ? 2 : 1;
  for (const id of uniqueIds) {
    if (hasCurrent && id === currentWindowId) {
      map.set(id, t('window.current', undefined, locale));
    } else {
      map.set(id, t('window.numbered', { index: nextNumber }, locale));
      nextNumber += 1;
    }
  }

  return map;
}
