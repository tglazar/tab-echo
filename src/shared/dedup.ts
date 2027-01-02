import { t, type ResolvedLocale } from './i18n';
import type { DuplicateGroup, TabEchoSettings, TabSnapshot } from './types';
import {
  extractHostname,
  isDomainWhitelisted,
  isGroupableHttpUrl,
  normalizeTabUrl,
} from './url-normalizer';
import { hasValidLastAccessed, isValidSplitViewId } from './utils';

function compareTabsDeterministic(a: TabSnapshot, b: TabSnapshot): number {
  if (a.windowId !== b.windowId) return a.windowId - b.windowId;
  if (a.index !== b.index) return a.index - b.index;
  return a.id - b.id;
}

export function isInSplitView(tab: Pick<TabSnapshot, 'splitViewId'>): boolean {
  return isValidSplitViewId(tab.splitViewId);
}

export function isProtectedTab(tab: TabSnapshot, settings: TabEchoSettings): boolean {
  return (
    (settings.protectPinned && tab.pinned) ||
    (settings.protectAudible && tab.audible) ||
    (settings.protectSplitView && isInSplitView(tab))
  );
}

function getKeeperCandidates(sortedTabs: TabSnapshot[], settings: TabEchoSettings): TabSnapshot[] {
  if (settings.protectPinned) {
    const pinnedTabs = sortedTabs.filter((tab) => tab.pinned);
    if (pinnedTabs.length > 0) return pinnedTabs;
  }
  const protectedTabs = sortedTabs.filter((tab) => isProtectedTab(tab, settings));
  if (protectedTabs.length > 0) return protectedTabs;
  return sortedTabs;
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
    const candidates = getKeeperCandidates(sortedTabs, settings);
    return preferNewest ? candidates[candidates.length - 1] : candidates[0];
  };

  const pickByLastAccessed = (): TabSnapshot => {
    const candidates = getKeeperCandidates(sortedTabs, settings);
    const withTimestamp = candidates.filter((tab): tab is TabSnapshot & { lastAccessed: number } =>
      hasValidLastAccessed(tab.lastAccessed)
    );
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
      return tab.incognito ? `all:inc|${normalizedUrl}` : `all|${normalizedUrl}`;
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

export function normalizeDomainKey(domain: string): string {
  const cleaned = domain.trim().toLowerCase().replace(/\.$/, '');
  if (cleaned.startsWith('www.') && cleaned.indexOf('.', 4) !== -1) {
    return cleaned.slice(4);
  }
  return cleaned;
}

export function getDomainCloseSummary(
  tabs: readonly TabSnapshot[],
  domain: string,
  settings: TabEchoSettings,
  currentWindowId?: number,
  isIncognitoWindow = false
): { domain: string; closableIds: number[]; protectedIds: number[] } {
  const normalizedDomain = normalizeDomainKey(domain);
  if (!normalizedDomain) {
    return { domain: '', closableIds: [], protectedIds: [] };
  }

  const closableIds: number[] = [];
  const protectedIds: number[] = [];

  for (const tab of tabs) {
    if (
      settings.scope !== 'all-windows' &&
      currentWindowId !== undefined &&
      tab.windowId !== currentWindowId
    ) {
      continue;
    }
    if (Boolean(tab.incognito) !== isIncognitoWindow) {
      continue;
    }
    if (!isGroupableHttpUrl(tab.url)) {
      continue;
    }
    if (extractHostname(tab.url) !== normalizedDomain) {
      continue;
    }
    if (isProtectedTab(tab, settings)) {
      protectedIds.push(tab.id);
    } else {
      closableIds.push(tab.id);
    }
  }

  return { domain: normalizedDomain, closableIds, protectedIds };
}

export function findDuplicateGroups(
  tabs: TabSnapshot[],
  settings: TabEchoSettings,
  currentWindowId?: number,
  ignoredGroupKeys?: ReadonlySet<string>
): DuplicateGroup[] {
  const buckets = new Map<string, { displayUrl: string; tabs: TabSnapshot[] }>();
  const normalizeOptions = { domainQueryRules: settings.domainQueryRules };

  for (const tab of tabs) {
    if (
      currentWindowId !== undefined &&
      settings.scope !== 'all-windows' &&
      tab.windowId !== currentWindowId
    ) {
      continue;
    }

    const normalizedUrl = normalizeTabUrl(tab.url, settings.matchMode, normalizeOptions);
    if (!normalizedUrl) continue;
    if (isDomainWhitelisted(tab.url, settings.whitelistDomains)) continue;

    const key = buildGroupKey(tab, normalizedUrl, settings);
    if (ignoredGroupKeys?.has(key)) continue;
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
  settings: TabEchoSettings,
  ignoredGroupKeys?: ReadonlySet<string>
): DuplicateGroup | null {
  const targetTab = tabs.find((tab) => tab.id === targetTabId);
  if (!targetTab) return null;

  const normalizeOptions = { domainQueryRules: settings.domainQueryRules };
  const normalizedUrl = normalizeTabUrl(targetTab.url, settings.matchMode, normalizeOptions);
  if (!normalizedUrl) return null;
  if (isDomainWhitelisted(targetTab.url, settings.whitelistDomains)) return null;

  const targetKey = buildGroupKey(targetTab, normalizedUrl, settings);
  if (ignoredGroupKeys?.has(targetKey)) return null;
  const matching = tabs.filter((tab) => {
    const candidateNormalized = normalizeTabUrl(tab.url, settings.matchMode, normalizeOptions);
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
  settings: TabEchoSettings,
  ignoredGroupKeys?: ReadonlySet<string>
): TabSnapshot | null {
  if (settings.protectPinned && newTab.pinned) return null;
  if (settings.protectAudible && newTab.audible) return null;
  if (settings.protectSplitView && isInSplitView(newTab)) return null;

  const normalizeOptions = { domainQueryRules: settings.domainQueryRules };
  const normalizedUrl = normalizeTabUrl(newTab.url, settings.matchMode, normalizeOptions);
  if (!normalizedUrl) return null;
  if (isDomainWhitelisted(newTab.url, settings.whitelistDomains)) return null;

  const targetKey = buildGroupKey(newTab, normalizedUrl, settings);
  if (ignoredGroupKeys?.has(targetKey)) return null;
  const candidates = tabs
    .filter((tab) => {
      if (tab.id === newTab.id) return false;
      const candidateNormalized = normalizeTabUrl(tab.url, settings.matchMode, normalizeOptions);
      if (!candidateNormalized) return false;
      return buildGroupKey(tab, candidateNormalized, settings) === targetKey;
    })
    .sort((a, b) => {
      // Prefer keeping protected, pinned (when protected), or active existing tabs, then last-accessed or oldest
      const aProtected = isProtectedTab(a, settings);
      const bProtected = isProtectedTab(b, settings);
      if (aProtected !== bProtected) return aProtected ? -1 : 1;
      if (settings.protectPinned && a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.active !== b.active) return a.active ? -1 : 1;
      if (settings.keepStrategy === 'last-accessed') {
        const aTime = hasValidLastAccessed(a.lastAccessed) ? a.lastAccessed : null;
        const bTime = hasValidLastAccessed(b.lastAccessed) ? b.lastAccessed : null;
        if (aTime !== null && bTime !== null && aTime !== bTime) {
          return bTime - aTime;
        }
        if ((aTime !== null) !== (bTime !== null)) return aTime !== null ? -1 : 1;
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

export function buildWindowLabelMapFromIds(
  windowIds: Iterable<number>,
  currentWindowId: number,
  locale?: ResolvedLocale,
  windowNames?: Readonly<Record<number, string>>
): Map<number, string> {
  const uniqueIds = Array.from(new Set(windowIds)).sort((a, b) => a - b);
  const map = new Map<number, string>();
  const hasCurrent = uniqueIds.includes(currentWindowId);

  let nextNumber = hasCurrent ? 2 : 1;
  for (const id of uniqueIds) {
    const customName = windowNames?.[id]?.trim();
    if (hasCurrent && id === currentWindowId) {
      map.set(id, customName || t('window.current', undefined, locale));
    } else {
      map.set(id, customName || t('window.numbered', { index: nextNumber }, locale));
      nextNumber += 1;
    }
  }

  return map;
}

export function buildWindowLabelMap(
  tabs: TabSnapshot[],
  currentWindowId: number,
  locale?: ResolvedLocale,
  windowNames?: Readonly<Record<number, string>>
): Map<number, string> {
  return buildWindowLabelMapFromIds(
    tabs.map((tab) => tab.windowId),
    currentWindowId,
    locale,
    windowNames
  );
}
