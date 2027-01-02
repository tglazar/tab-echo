import {
  applyKeeperOverride,
  countTotalExtras,
  findDuplicateGroups,
  findDuplicatesForTab,
  findExistingDuplicateForNewTab,
  getDomainCloseSummary,
  isProtectedTab,
  normalizeDomainKey,
} from '../shared/dedup';
import { GROUP_COLORS, pickGroupColor, planDomainGroups } from '../shared/domain-grouping';
import { resolveLocale, t, tCount } from '../shared/i18n';
import { isTabDiscardable } from '../shared/selection';
import { loadSettings } from '../shared/settings';
import {
  MAX_TABS_PER_SESSION,
  type CloseDomainTabsResult,
  type CloseDuplicatesResult,
  type CloseTabsResult,
  type DiscardTabsResult,
  type DuplicateGroup,
  type GroupByDomainResult,
  type GroupTabsResult,
  type HighlightTabsResult,
  type MoveTabsToGroupResult,
  type MoveTabsToWindowResult,
  type PopupStatePayload,
  type ProfileWindowSummary,
  type SaveSessionResult,
  type SetTabsPinnedResult,
  type TabGroupColor,
  type TabGroupSnapshot,
  type TabSnapshot,
  type UndoReplaceWindowSessionResult,
  type UngroupAllResult,
} from '../shared/types';
import {
  extractHostname,
  isGroupableHttpUrl,
  isOptionsPageUrl,
  isSavableTabUrl,
} from '../shared/url-normalizer';
import {
  BADGE_COLOR_MUTED,
  BADGE_COLOR_NORMAL,
  BADGE_COLOR_SUCCESS,
  flashBadgeFeedback,
  refreshBadge,
} from './badge';
import { getAutoSnapshots } from './auto-snapshots';
import { getIgnoredGroupKeys, getIgnoredGroups } from './ignored-groups';
import { invalidatePopupCache } from './cache';
import { executeRestorePlan, resolveNormalTargetWindowId } from './restore-tabs';
import { deleteSavedSession, getSavedSessions, saveTabsAsSession } from './sessions';
import { getFocusedWindowId, queryTabSnapshots, toTabSnapshot } from './snapshots';
import { getUndoBatches, isRecentlyRestoredTab, recordUndoBatch } from './undo';
import { getWindowName, getWindowNames, removeWindowName, setWindowName } from './window-names';

export { invalidatePopupCache };

// Synchronous in-memory lock guards against same-tick onCreated + onUpdated races before the first await.
const dedupInFlight = new Set<number>();

export async function resolveWindowIncognito(windowId?: number): Promise<boolean> {
  if (windowId === undefined || windowId === chrome.windows.WINDOW_ID_NONE) {
    return false;
  }
  try {
    const windows = await chrome.windows.getAll({ populate: false });
    const match = windows.find((win) => win.id === windowId);
    return match?.incognito === true;
  } catch {
    return false;
  }
}

function filterTabsByProfile(tabs: TabSnapshot[], isIncognito: boolean): TabSnapshot[] {
  return tabs.filter((tab) => Boolean(tab.incognito) === isIncognito);
}

const VALID_GROUP_COLORS = new Set<string>(GROUP_COLORS);

async function queryVisibleTabGroups(
  visibleWindowIds: ReadonlySet<number>
): Promise<TabGroupSnapshot[]> {
  if (visibleWindowIds.size === 0 || !chrome.tabGroups?.query) return [];
  try {
    const rawGroups = await chrome.tabGroups.query({});
    const snapshots: TabGroupSnapshot[] = [];
    for (const group of rawGroups) {
      if (!visibleWindowIds.has(group.windowId)) continue;
      const color: TabGroupColor = VALID_GROUP_COLORS.has(group.color) ? group.color : 'grey';
      snapshots.push({
        id: group.id,
        windowId: group.windowId,
        title: (group.title ?? '').trim(),
        color,
        collapsed: Boolean(group.collapsed),
      });
    }
    return snapshots;
  } catch {
    return [];
  }
}

export async function buildPopupState(requestedWindowId?: number): Promise<PopupStatePayload> {
  const settings = await loadSettings();
  const currentWindowId =
    requestedWindowId ?? (await getFocusedWindowId()) ?? chrome.windows.WINDOW_ID_NONE;
  const allTabs = await queryTabSnapshots({});
  const scopedWindowId =
    currentWindowId !== chrome.windows.WINDOW_ID_NONE ? currentWindowId : undefined;
  const currentWindowTabs =
    scopedWindowId !== undefined ? allTabs.filter((tab) => tab.windowId === scopedWindowId) : [];
  const isIncognitoWindow =
    currentWindowTabs.length > 0
      ? currentWindowTabs.some((tab) => tab.incognito === true)
      : await resolveWindowIncognito(scopedWindowId);
  // Strictly partition by profile so all-windows scope never mixes normal and Incognito tabs/counts.
  const profileTabs = filterTabsByProfile(allTabs, isIncognitoWindow);

  const activeTab = profileTabs.find(
    (tab) => tab.active && (scopedWindowId === undefined || tab.windowId === scopedWindowId)
  );

  const visibleTabs =
    settings.scope === 'all-windows'
      ? profileTabs
      : profileTabs.filter(
          (tab) => scopedWindowId === undefined || tab.windowId === scopedWindowId
        );

  const visibleWindowIds = new Set(visibleTabs.map((tab) => tab.windowId));
  const normalProfileWindowIds = new Set<number>();
  try {
    if (chrome.windows?.getAll) {
      const allWindows = await chrome.windows.getAll({ populate: false });
      for (const win of allWindows) {
        if (
          win.id !== undefined &&
          Boolean(win.incognito) === isIncognitoWindow &&
          (win.type === undefined || win.type === 'normal')
        ) {
          normalProfileWindowIds.add(win.id);
        }
      }
    }
  } catch {
    // Fallback below derives window IDs from profileTabs.
  }
  if (normalProfileWindowIds.size === 0 && profileTabs.length > 0) {
    for (const tab of profileTabs) {
      normalProfileWindowIds.add(tab.windowId);
    }
  }

  const profileTabCounts = new Map<number, number>();
  for (const tab of profileTabs) {
    if (normalProfileWindowIds.has(tab.windowId)) {
      profileTabCounts.set(tab.windowId, (profileTabCounts.get(tab.windowId) ?? 0) + 1);
    }
  }
  const profileWindows: ProfileWindowSummary[] = Array.from(normalProfileWindowIds)
    .sort((a, b) => a - b)
    .map((id) => ({ id, tabCount: profileTabCounts.get(id) ?? 0 }));

  const allQueryWindowIds = new Set<number>([...visibleWindowIds, ...normalProfileWindowIds]);
  const [undoBatches, savedSessions, autoSnapshots, ignoredRecords, allTabGroups, allWindowNames] =
    await Promise.all([
      getUndoBatches(isIncognitoWindow),
      getSavedSessions(),
      getAutoSnapshots(),
      getIgnoredGroups(isIncognitoWindow),
      queryVisibleTabGroups(allQueryWindowIds),
      getWindowNames(isIncognitoWindow, allQueryWindowIds),
    ]);

  const tabGroups = allTabGroups.filter((group) => visibleWindowIds.has(group.windowId));
  const profileTabGroups = allTabGroups.filter((group) =>
    normalProfileWindowIds.has(group.windowId)
  );
  const windowNames: Record<number, string> = {};
  const profileWindowNames: Record<number, string> = {};
  for (const [key, value] of Object.entries(allWindowNames)) {
    const winId = Number(key);
    if (visibleWindowIds.has(winId)) windowNames[winId] = value;
    if (normalProfileWindowIds.has(winId)) profileWindowNames[winId] = value;
  }

  const ignoredKeySet = new Set(ignoredRecords.map((rec) => rec.key));
  const rawGroups = findDuplicateGroups(profileTabs, settings, scopedWindowId);
  const groups =
    ignoredKeySet.size > 0 ? rawGroups.filter((group) => !ignoredKeySet.has(group.key)) : rawGroups;
  const rawGroupKeys = new Set(rawGroups.map((group) => group.key));
  const seenIgnoredKeys = new Set<string>();
  const ignoredGroups = ignoredRecords.filter((rec) => {
    if (!rawGroupKeys.has(rec.key) || seenIgnoredKeys.has(rec.key)) return false;
    seenIgnoredKeys.add(rec.key);
    return true;
  });

  const totalDuplicateCount = countTotalExtras(groups);
  const allWindowsDuplicateCount =
    settings.scope === 'all-windows'
      ? totalDuplicateCount
      : countTotalExtras(
          findDuplicateGroups(
            profileTabs,
            { ...settings, scope: 'all-windows' },
            undefined,
            ignoredKeySet
          ).filter((group) => !isAllWindowsGroupIgnored(group, ignoredKeySet))
        );

  return {
    settings,
    currentWindowId,
    activeTabId: activeTab?.id ?? null,
    groups,
    totalDuplicateCount,
    allWindowsDuplicateCount,
    allTabs: visibleTabs.sort((a, b) => {
      if (a.windowId !== b.windowId) return a.windowId - b.windowId;
      return a.index - b.index;
    }),
    undoBatches,
    savedSessions,
    autoSnapshots,
    ignoredGroups,
    tabGroups,
    windowNames,
    profileWindows,
    profileTabGroups,
    profileWindowNames,
  };
}

function isAllWindowsGroupIgnored(
  group: DuplicateGroup,
  ignoredGroupKeys: ReadonlySet<string>
): boolean {
  if (ignoredGroupKeys.size === 0) return false;
  if (ignoredGroupKeys.has(group.key)) return true;
  const allWinKey = group.tabs.some((tab) => tab.incognito === true)
    ? `all:inc|${group.displayUrl}`
    : `all|${group.displayUrl}`;
  if (ignoredGroupKeys.has(allWinKey)) return true;
  if (group.windowIds.length === 1) {
    const winId = group.windowIds[0]!;
    if (ignoredGroupKeys.has(`w:${winId}|${group.displayUrl}`)) return true;
    const groupIds = new Set(group.tabs.map((tab) => tab.groupId));
    if (groupIds.size === 1) {
      const [groupId] = groupIds;
      if (ignoredGroupKeys.has(`w:${winId}:g:${groupId}|${group.displayUrl}`)) return true;
    }
  }
  return false;
}

export async function buildExportData(
  scope: 'all' | 'duplicates',
  requestedWindowId?: number
): Promise<{ tabs: TabSnapshot[]; groups: DuplicateGroup[] }> {
  const includeIncognito = await resolveWindowIncognito(requestedWindowId);
  const settings = await loadSettings();
  const allTabs = await queryTabSnapshots({});
  const optionsUrl = chrome.runtime?.getURL?.('options.html');

  const tabs = allTabs
    .filter((tab) => includeIncognito || tab.incognito !== true)
    .filter((tab) => !optionsUrl || tab.url !== optionsUrl)
    .sort((a, b) => {
      if (a.windowId !== b.windowId) return a.windowId - b.windowId;
      return a.index - b.index;
    });

  const ignoredGroupKeys =
    scope === 'duplicates' ? await getIgnoredGroupKeys(includeIncognito) : undefined;
  const groups =
    scope === 'duplicates'
      ? findDuplicateGroups(
          tabs,
          { ...settings, scope: 'all-windows' },
          undefined,
          ignoredGroupKeys
        ).filter((group) => !ignoredGroupKeys || !isAllWindowsGroupIgnored(group, ignoredGroupKeys))
      : [];

  return { tabs, groups };
}

export async function highlightTabs(
  windowId: number,
  tabIds: number[]
): Promise<HighlightTabsResult> {
  if (tabIds.length === 0) return { highlightedCount: 0 };

  const idSet = new Set(tabIds);
  const windowTabs = await queryTabSnapshots({ windowId });
  const targetTabs = windowTabs.filter((tab) => idSet.has(tab.id));

  if (targetTabs.length === 0) return { highlightedCount: 0 };

  // Keep an already-active tab first so Chrome preserves active tab focus when highlighting
  targetTabs.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.index - b.index;
  });

  const indices = targetTabs.map((tab) => tab.index);
  await chrome.windows.update(windowId, { focused: true });
  await chrome.tabs.highlight({ windowId, tabs: indices });

  return { highlightedCount: indices.length };
}

export async function highlightDuplicatesForTab(tabId?: number): Promise<HighlightTabsResult> {
  const settings = await loadSettings();
  const locale = resolveLocale(settings.language);
  const allTabs = await queryTabSnapshots({});
  const focusedWindowId = await getFocusedWindowId();

  let targetId = tabId;
  if (targetId === undefined) {
    const active = allTabs.find(
      (t) => t.active && (focusedWindowId === undefined || t.windowId === focusedWindowId)
    );
    targetId = active?.id;
  }
  if (targetId === undefined) return { highlightedCount: 0 };

  const targetTab = allTabs.find((t) => t.id === targetId);
  const ignoredGroupKeys = await getIgnoredGroupKeys(Boolean(targetTab?.incognito));
  const group = findDuplicatesForTab(allTabs, targetId, settings, ignoredGroupKeys);
  if (!group) {
    await flashBadgeFeedback(
      '0',
      t('badge.activeNoDuplicates', undefined, locale),
      BADGE_COLOR_MUTED
    );
    return { highlightedCount: 0 };
  }

  const windowId = targetTab?.windowId ?? group.windowIds[0];
  const idsInWindow = group.tabs.filter((t) => t.windowId === windowId).map((t) => t.id);

  const result = await highlightTabs(windowId, idsInWindow);
  await flashBadgeFeedback(
    `=${result.highlightedCount}`,
    t('badge.highlighted', { count: tCount(result.highlightedCount, 'tab', locale) }, locale),
    BADGE_COLOR_NORMAL
  );
  return result;
}

export async function closeDuplicates(options?: {
  groupKey?: string;
  targetTabId?: number;
  keeperTabId?: number;
  keeperOverrides?: Record<string, number>;
}): Promise<CloseDuplicatesResult> {
  const settings = await loadSettings();
  const currentWindowId = await getFocusedWindowId();
  const allTabs = await queryTabSnapshots({});

  let idsToClose: number[] = [];
  let protectedCount = 0;

  if (options?.targetTabId !== undefined) {
    const targetTab = allTabs.find((tab) => tab.id === options.targetTabId);
    const includeIncognito = targetTab
      ? Boolean(targetTab.incognito)
      : await resolveWindowIncognito(currentWindowId);
    const profileTabs = filterTabsByProfile(allTabs, includeIncognito);
    const ignoredGroupKeys = await getIgnoredGroupKeys(includeIncognito);
    const group = findDuplicatesForTab(
      profileTabs,
      options.targetTabId,
      settings,
      ignoredGroupKeys
    );
    if (group) {
      idsToClose = group.closableIds;
      protectedCount = group.protectedIds.length;
    }
  } else {
    const currentWindowTabs =
      currentWindowId !== undefined
        ? allTabs.filter((tab) => tab.windowId === currentWindowId)
        : [];
    const includeIncognito =
      currentWindowTabs.length > 0
        ? currentWindowTabs.some((tab) => tab.incognito === true)
        : await resolveWindowIncognito(currentWindowId);
    const profileTabs = filterTabsByProfile(allTabs, includeIncognito);
    const ignoredGroupKeys = await getIgnoredGroupKeys(includeIncognito);
    const groups = findDuplicateGroups(profileTabs, settings, currentWindowId, ignoredGroupKeys);
    const selected = options?.groupKey
      ? groups.filter((group) => group.key === options.groupKey)
      : groups;
    const adjusted = selected.map((group) => {
      if (options?.groupKey && options?.keeperTabId !== undefined) {
        return applyKeeperOverride(group, options.keeperTabId, settings);
      }
      const overrideId = options?.keeperOverrides?.[group.key];
      if (overrideId !== undefined) {
        return applyKeeperOverride(group, overrideId, settings);
      }
      return group;
    });
    idsToClose = Array.from(new Set(adjusted.flatMap((group) => group.closableIds)));
    protectedCount = adjusted.reduce((sum, group) => sum + group.protectedIds.length, 0);
  }

  let undoBatchId: string | undefined;
  if (idsToClose.length > 0) {
    const idSet = new Set(idsToClose);
    const tabsToClose = allTabs.filter((tab) => idSet.has(tab.id));
    undoBatchId = await recordUndoBatch(tabsToClose, 'duplicates');
    await chrome.tabs.remove(idsToClose);
  }

  return {
    closedCount: idsToClose.length,
    protectedCount,
    undoBatchId,
  };
}

export async function saveAndCloseTabs(
  tabIds: number[],
  options?: { title?: string; closeTabs?: boolean }
): Promise<SaveSessionResult> {
  const uniqueIds = new Set(tabIds);
  if (uniqueIds.size === 0) {
    return { closedCount: 0, skippedIncognitoCount: 0 };
  }

  const [settings, allTabs] = await Promise.all([loadSettings(), queryTabSnapshots({})]);
  const targetTabs = allTabs.filter((tab) => uniqueIds.has(tab.id));
  const fallbackTitle = t('saved.defaultTitle', undefined, resolveLocale(settings.language));

  return saveTabsAsSession(targetTabs, {
    title: options?.title,
    closeTabs: options?.closeTabs ?? true,
    fallbackTitle,
  });
}

const BLANK_NEWTAB_URLS = new Set([
  '',
  'about:blank',
  'chrome://newtab',
  'chrome://newtab/',
  'chrome://new-tab-page',
  'chrome://new-tab-page/',
]);

async function closeTabsSafelyKeepingWindowOpen(
  windowId: number,
  closingIds: readonly number[]
): Promise<number> {
  if (closingIds.length === 0) return 0;
  const closingSet = new Set(closingIds);
  try {
    const openInWindow = await chrome.tabs.query({ windowId });
    const allClosing =
      openInWindow.length > 0 &&
      openInWindow.every((t) => t.id !== undefined && closingSet.has(t.id));
    if (allClosing) {
      await chrome.tabs.create({ windowId, active: true });
    }
  } catch {
    // Proceed to remove saved tabs safely even if query/create fails
  }

  let closedCount = 0;
  try {
    await chrome.tabs.remove([...closingIds]);
    closedCount = closingIds.length;
  } catch {
    for (const id of closingIds) {
      try {
        await chrome.tabs.remove(id);
        closedCount += 1;
      } catch {
        // Tab already closed or inaccessible
      }
    }
  }
  return closedCount;
}

export async function saveWindowSession(
  windowId?: number,
  options?: { title?: string; closeTabs?: boolean; closeWindow?: boolean }
): Promise<SaveSessionResult> {
  const targetWindowId = windowId ?? (await getFocusedWindowId());
  if (targetWindowId === undefined || targetWindowId === chrome.windows.WINDOW_ID_NONE) {
    return { closedCount: 0, skippedIncognitoCount: 0 };
  }

  const [settings, tabs] = await Promise.all([
    loadSettings(),
    queryTabSnapshots({ windowId: targetWindowId }),
  ]);

  if (!options?.closeWindow) {
    const filtered = tabs.filter((tab) => !isOptionsPageUrl(tab.url));
    const fallbackTitle = t('saved.defaultTitle', undefined, resolveLocale(settings.language));
    // Strictly query non-incognito names so Incognito window names never leak to disk.
    const customWindowName = !options?.title
      ? await getWindowName(targetWindowId, false)
      : undefined;

    return saveTabsAsSession(filtered, {
      title: options?.title ?? customWindowName,
      closeTabs: options?.closeTabs ?? false,
      fallbackTitle,
    });
  }

  // Hard Incognito block: never save or close an Incognito window via replace-with-session.
  const isIncognito =
    tabs.some((tab) => tab.incognito === true) || (await resolveWindowIncognito(targetWindowId));
  if (isIncognito) {
    return { closedCount: 0, skippedIncognitoCount: Math.max(1, tabs.length) };
  }

  const hasOptionsTab = tabs.some((tab) => isOptionsPageUrl(tab.url));
  const filtered = tabs.filter((tab) => !isOptionsPageUrl(tab.url));
  const hasUnsavableNonBlankTab = filtered.some(
    (tab) => !isSavableTabUrl(tab.url) && !BLANK_NEWTAB_URLS.has(tab.url.trim().toLowerCase())
  );
  const savableTabs = filtered.filter((tab) => tab.incognito !== true && isSavableTabUrl(tab.url));
  const hasTruncatedTabs = savableTabs.length > MAX_TABS_PER_SESSION;
  const fallbackTitle = t('saved.defaultTitle', undefined, resolveLocale(settings.language));
  const previousWindowName = await getWindowName(targetWindowId, false);

  let otherNormalWindowCount = 0;
  try {
    const allWindows = await chrome.windows.getAll({ populate: false });
    otherNormalWindowCount = allWindows.filter(
      (win) =>
        win.id !== undefined &&
        win.id !== targetWindowId &&
        win.incognito !== true &&
        (win.type === undefined || win.type === 'normal')
    ).length;
  } catch {
    otherNormalWindowCount = 0;
  }

  const canRemoveWindow =
    otherNormalWindowCount > 0 && !hasOptionsTab && !hasTruncatedTabs && !hasUnsavableNonBlankTab;
  if (canRemoveWindow) {
    const res = await saveTabsAsSession(filtered, {
      title: options?.title ?? previousWindowName,
      closeTabs: false,
      fallbackTitle,
    });
    if (!res.session) {
      return res;
    }

    if (chrome.windows?.remove) {
      try {
        await chrome.windows.remove(targetWindowId);
        await removeWindowName(targetWindowId);
        await invalidatePopupCache();
        return {
          ...res,
          closedCount: res.session.tabs.length,
          closedWindow: true,
          replacedWithNewTab: false,
          ...(previousWindowName ? { previousWindowName } : {}),
        };
      } catch {
        // Fallback below closes the saved tabs while keeping the window open.
      }
    }

    const closingIds = savableTabs.slice(0, MAX_TABS_PER_SESSION).map((tab) => tab.id);
    const closedCount = await closeTabsSafelyKeepingWindowOpen(targetWindowId, closingIds);
    await invalidatePopupCache();
    return {
      ...res,
      closedCount,
      closedWindow: false,
      replacedWithNewTab: false,
      ...(previousWindowName ? { previousWindowName } : {}),
    };
  }

  const res = await saveTabsAsSession(filtered, {
    title: options?.title ?? previousWindowName,
    closeTabs: true,
    fallbackTitle,
  });
  if (!res.session) {
    return res;
  }

  const replacedWithNewTab =
    otherNormalWindowCount === 0 &&
    !hasOptionsTab &&
    !hasTruncatedTabs &&
    !hasUnsavableNonBlankTab &&
    res.closedCount > 0;
  if (replacedWithNewTab) {
    await removeWindowName(targetWindowId);
  }
  if (res.closedCount > 0) {
    await invalidatePopupCache();
  }
  return {
    ...res,
    closedWindow: false,
    replacedWithNewTab,
    ...(previousWindowName ? { previousWindowName } : {}),
  };
}

export async function undoReplaceWindowSession(params: {
  sessionId: string;
  closedWindow: boolean;
  replacedWithNewTab: boolean;
  previousWindowName?: string;
  targetWindowId?: number;
}): Promise<UndoReplaceWindowSessionResult> {
  const sessions = await getSavedSessions();
  const session = sessions.find((item) => item.id === params.sessionId);
  if (!session) {
    return { restoredCount: 0, deletedSession: false, windowsCreated: 0 };
  }

  const canReuseTargetWindow =
    !params.closedWindow &&
    params.targetWindowId !== undefined &&
    (await resolveNormalTargetWindowId(params.targetWindowId)) === params.targetWindowId;

  let starterTabId: number | undefined;
  if (canReuseTargetWindow && params.targetWindowId !== undefined) {
    try {
      const openTabs = await queryTabSnapshots({ windowId: params.targetWindowId });
      if (openTabs.length === 1 && BLANK_NEWTAB_URLS.has(openTabs[0]!.url.trim().toLowerCase())) {
        starterTabId = openTabs[0]!.id;
      }
    } catch {
      starterTabId = undefined;
    }
  }

  const result = await executeRestorePlan({
    windows: [
      {
        tabs: session.tabs,
        groups: session.groups,
        targetWindowId: canReuseTargetWindow ? params.targetWindowId : undefined,
        openInNewWindow: !canReuseTargetWindow,
        ...(params.previousWindowName && !canReuseTargetWindow
          ? { windowName: params.previousWindowName }
          : {}),
      },
    ],
    skipAlreadyOpen: false,
    lazyRestore: false,
    focusExistingSingleTab: false,
    logPrefix: 'undoReplaceWindowSession',
  });

  if (result.restoredCount === 0) {
    return { restoredCount: 0, deletedSession: false, windowsCreated: 0 };
  }

  if (canReuseTargetWindow && params.targetWindowId !== undefined) {
    if (params.previousWindowName) {
      await setWindowName(params.targetWindowId, params.previousWindowName, { incognito: false });
    }
    if (starterTabId !== undefined) {
      try {
        await chrome.tabs.remove(starterTabId);
      } catch {
        // Ignore if starter tab was already closed
      }
    }
  }

  const del = await deleteSavedSession(params.sessionId);
  await refreshBadge(true);
  return {
    restoredCount: result.restoredCount,
    deletedSession: Boolean(del.deleted),
    windowsCreated: result.windowsCreated,
  };
}

export async function closeDomainTabs(
  domain: string,
  requestedWindowId?: number
): Promise<CloseDomainTabsResult> {
  const [settings, allTabs] = await Promise.all([loadSettings(), queryTabSnapshots({})]);
  const targetWindowId = requestedWindowId ?? (await getFocusedWindowId());
  const scopedWindowId =
    targetWindowId !== undefined && targetWindowId !== chrome.windows.WINDOW_ID_NONE
      ? targetWindowId
      : undefined;

  if (settings.scope !== 'all-windows' && scopedWindowId === undefined) {
    return {
      domain: normalizeDomainKey(domain),
      closedCount: 0,
      protectedCount: 0,
    };
  }

  const targetWindowTabs =
    scopedWindowId !== undefined ? allTabs.filter((tab) => tab.windowId === scopedWindowId) : [];
  const isIncognitoWindow =
    targetWindowTabs.length > 0
      ? targetWindowTabs.some((tab) => tab.incognito === true)
      : await resolveWindowIncognito(scopedWindowId);

  const summary = getDomainCloseSummary(
    allTabs,
    domain,
    settings,
    scopedWindowId,
    isIncognitoWindow
  );
  if (!summary.domain || summary.closableIds.length === 0) {
    return {
      domain: summary.domain,
      closedCount: 0,
      protectedCount: summary.protectedIds.length,
    };
  }

  const idSet = new Set(summary.closableIds);
  const tabsToClose = allTabs.filter((tab) => idSet.has(tab.id));
  if (tabsToClose.length === 0) {
    return {
      domain: summary.domain,
      closedCount: 0,
      protectedCount: summary.protectedIds.length,
    };
  }

  const undoBatchId = await recordUndoBatch(tabsToClose, 'bulk');
  const ids = tabsToClose.map((tab) => tab.id);

  try {
    await chrome.tabs.remove(ids);
    return {
      domain: summary.domain,
      closedCount: ids.length,
      protectedCount: summary.protectedIds.length,
      undoBatchId,
    };
  } catch {
    // Fallback per tab if one of the tabs was closed concurrently.
    let closedCount = 0;
    for (const id of ids) {
      try {
        await chrome.tabs.remove(id);
        closedCount += 1;
      } catch {
        // Tab already closed or inaccessible
      }
    }
    return {
      domain: summary.domain,
      closedCount,
      protectedCount: summary.protectedIds.length,
      undoBatchId,
    };
  }
}

export async function closeTabs(tabIds: number[]): Promise<CloseTabsResult> {
  const uniqueIds = new Set(tabIds);
  if (uniqueIds.size === 0) return { closedCount: 0 };

  const allTabs = await queryTabSnapshots({});
  const tabsToClose = allTabs.filter((tab) => uniqueIds.has(tab.id));
  if (tabsToClose.length === 0) return { closedCount: 0 };

  const undoBatchId = await recordUndoBatch(tabsToClose, 'bulk');
  const ids = tabsToClose.map((tab) => tab.id);

  try {
    await chrome.tabs.remove(ids);
    return { closedCount: ids.length, undoBatchId };
  } catch {
    // Fallback per tab if one of the tabs was closed concurrently.
    let closedCount = 0;
    for (const id of ids) {
      try {
        await chrome.tabs.remove(id);
        closedCount += 1;
      } catch {
        // Tab already closed or inaccessible
      }
    }
    return { closedCount, undoBatchId };
  }
}

export async function groupSelectedTabs(
  tabIds: number[],
  title?: string
): Promise<GroupTabsResult> {
  const uniqueIds = new Set(tabIds);
  if (uniqueIds.size === 0) {
    return { groupCount: 0, tabCount: 0, skippedPinnedCount: 0 };
  }

  const allTabs = await queryTabSnapshots({});
  const selectedTabs = allTabs
    .filter((tab) => uniqueIds.has(tab.id))
    .sort((a, b) => {
      if (a.windowId !== b.windowId) return a.windowId - b.windowId;
      return a.index - b.index;
    });

  // Chrome rejects pinned tabs in chrome.tabs.group().
  const unpinned = selectedTabs.filter((tab) => !tab.pinned);
  const skippedPinnedCount = selectedTabs.length - unpinned.length;
  if (unpinned.length === 0) {
    return { groupCount: 0, tabCount: 0, skippedPinnedCount };
  }

  const byWindow = new Map<number, typeof unpinned>();
  for (const tab of unpinned) {
    const list = byWindow.get(tab.windowId);
    if (list) list.push(tab);
    else byWindow.set(tab.windowId, [tab]);
  }

  const trimmedTitle = title?.trim() || undefined;
  let groupCount = 0;
  let tabCount = 0;

  for (const [windowId, windowTabs] of byWindow.entries()) {
    const ids = windowTabs.map((tab) => tab.id) as [number, ...number[]];
    try {
      const groupId = await chrome.tabs.group({
        tabIds: ids,
        createProperties: { windowId },
      });

      const allHttp = windowTabs.every((tab) => isGroupableHttpUrl(tab.url));
      const httpHosts = allHttp
        ? Array.from(
            new Set(
              windowTabs.map((tab) => extractHostname(tab.url)).filter((host) => host.length > 0)
            )
          )
        : [];
      const groupTitle = trimmedTitle ?? (httpHosts.length === 1 ? httpHosts[0] : undefined);
      const color = pickGroupColor(groupTitle ?? httpHosts[0] ?? 'group');

      if (chrome.tabGroups?.update) {
        await chrome.tabGroups.update(
          groupId,
          groupTitle ? { title: groupTitle, color, collapsed: false } : { color, collapsed: false }
        );
      }

      groupCount += 1;
      tabCount += windowTabs.length;
    } catch (err) {
      // Windows of type 'popup' or 'app' reject chrome.tabs.group().
      console.warn(`[TabEcho] groupSelectedTabs skipped window ${windowId}:`, err);
    }
  }

  return { groupCount, tabCount, skippedPinnedCount };
}

async function moveTabsListToWindow(
  tabs: readonly TabSnapshot[],
  targetWindowId: number
): Promise<number> {
  if (tabs.length === 0 || !chrome.tabs?.move) return 0;
  let movedCount = 0;

  const pinnedTabs = tabs.filter((tab) => tab.pinned);
  const unpinnedTabs = tabs.filter((tab) => !tab.pinned);

  for (const tab of pinnedTabs) {
    try {
      await chrome.tabs.move(tab.id, { windowId: targetWindowId, index: -1 });
      movedCount += 1;
      try {
        await chrome.tabs.update(tab.id, { pinned: true });
      } catch {
        // Ignore pin restore error
      }
    } catch {
      // Tab closed or could not move
    }
  }

  if (unpinnedTabs.length > 0) {
    const unpinnedIds = unpinnedTabs.map((tab) => tab.id);
    try {
      await chrome.tabs.move(unpinnedIds, { windowId: targetWindowId, index: -1 });
      movedCount += unpinnedIds.length;
    } catch {
      for (const id of unpinnedIds) {
        try {
          await chrome.tabs.move(id, { windowId: targetWindowId, index: -1 });
          movedCount += 1;
        } catch {
          // Tab closed or could not move
        }
      }
    }
  }

  return movedCount;
}

export async function moveTabsToNewWindow(tabIds: number[]): Promise<MoveTabsToWindowResult> {
  const uniqueIds = new Set(tabIds);
  if (uniqueIds.size === 0) {
    return { movedCount: 0, skippedIncognitoMismatchCount: 0 };
  }

  const allTabs = await queryTabSnapshots({});
  const selectedTabs = allTabs
    .filter((tab) => uniqueIds.has(tab.id))
    .sort((a, b) => {
      if (a.windowId !== b.windowId) return a.windowId - b.windowId;
      return a.index - b.index;
    });
  if (selectedTabs.length === 0) {
    return { movedCount: 0, skippedIncognitoMismatchCount: 0 };
  }

  // Strict Incognito isolation: never mix Incognito and normal tabs in a new window.
  const targetIncognito = Boolean(selectedTabs[0]!.incognito);
  const eligible = selectedTabs.filter((tab) => Boolean(tab.incognito) === targetIncognito);
  const skippedIncognitoMismatchCount = selectedTabs.length - eligible.length;

  const first = eligible[0]!;
  let createdWin: chrome.windows.Window | undefined;
  try {
    createdWin = await chrome.windows.create({
      tabId: first.id,
      incognito: targetIncognito,
      focused: true,
    });
  } catch (err) {
    console.warn('[TabEcho] moveTabsToNewWindow create error:', err);
    return { movedCount: 0, skippedIncognitoMismatchCount };
  }
  if (createdWin?.id === undefined) {
    return { movedCount: 0, skippedIncognitoMismatchCount };
  }

  const newWindowId = createdWin.id;
  if (first.pinned) {
    try {
      await chrome.tabs.update(first.id, { pinned: true });
    } catch {
      // Ignore pin restore error
    }
  }

  const restMoved = await moveTabsListToWindow(eligible.slice(1), newWindowId);
  const movedCount = 1 + restMoved;
  await invalidatePopupCache();
  return { movedCount, windowId: newWindowId, skippedIncognitoMismatchCount };
}

async function resolveExistingNormalWindow(
  windowId: number
): Promise<chrome.windows.Window | null> {
  if (chrome.windows?.get) {
    try {
      const win = await chrome.windows.get(windowId);
      if (!win || (win.type !== undefined && win.type !== 'normal')) return null;
      return win;
    } catch {
      return null;
    }
  }
  if (chrome.windows?.getAll) {
    try {
      const all = await chrome.windows.getAll({ populate: false });
      const win = all.find((item) => item.id === windowId);
      if (!win || (win.type !== undefined && win.type !== 'normal')) return null;
      return win;
    } catch {
      return null;
    }
  }
  return null;
}

export async function moveTabsToWindow(
  tabIds: number[],
  targetWindowId: number
): Promise<MoveTabsToWindowResult> {
  const uniqueIds = new Set(tabIds);
  if (uniqueIds.size === 0) {
    return { movedCount: 0, skippedIncognitoMismatchCount: 0 };
  }

  const targetWin = await resolveExistingNormalWindow(targetWindowId);
  if (!targetWin) {
    return { movedCount: 0, skippedIncognitoMismatchCount: 0 };
  }

  const targetIncognito = Boolean(targetWin.incognito);
  const allTabs = await queryTabSnapshots({});
  const selectedTabs = allTabs
    .filter((tab) => uniqueIds.has(tab.id))
    .sort((a, b) => {
      if (a.windowId !== b.windowId) return a.windowId - b.windowId;
      return a.index - b.index;
    });

  // Strict Incognito isolation: never move tabs across profile boundaries.
  const sameProfile = selectedTabs.filter((tab) => Boolean(tab.incognito) === targetIncognito);
  const skippedIncognitoMismatchCount = selectedTabs.length - sameProfile.length;
  const toMove = sameProfile.filter((tab) => tab.windowId !== targetWindowId);

  if (toMove.length === 0) {
    return { movedCount: 0, windowId: targetWindowId, skippedIncognitoMismatchCount };
  }

  const movedCount = await moveTabsListToWindow(toMove, targetWindowId);
  if (movedCount > 0) {
    try {
      await chrome.windows.update?.(targetWindowId, { focused: true });
    } catch {
      // Ignore window focus errors
    }
    await invalidatePopupCache();
  }

  return { movedCount, windowId: targetWindowId, skippedIncognitoMismatchCount };
}

export async function moveTabsToGroup(
  tabIds: number[],
  groupId: number
): Promise<MoveTabsToGroupResult> {
  const uniqueIds = new Set(tabIds);
  if (uniqueIds.size === 0 || !chrome.tabs?.group) {
    return { movedCount: 0, skippedPinnedCount: 0, skippedIncognitoMismatchCount: 0 };
  }

  let targetGroup: chrome.tabGroups.TabGroup | undefined;
  if (chrome.tabGroups?.get) {
    try {
      targetGroup = await chrome.tabGroups.get(groupId);
    } catch {
      targetGroup = undefined;
    }
  } else if (chrome.tabGroups?.query) {
    try {
      const queried = await chrome.tabGroups.query({});
      targetGroup = queried.find((g) => g.id === groupId);
    } catch {
      targetGroup = undefined;
    }
  }

  if (!targetGroup) {
    return { movedCount: 0, skippedPinnedCount: 0, skippedIncognitoMismatchCount: 0 };
  }

  const targetWindowId = targetGroup.windowId;
  const allTabs = await queryTabSnapshots({});
  const targetWin = await resolveExistingNormalWindow(targetWindowId);
  if (!targetWin) {
    return { movedCount: 0, skippedPinnedCount: 0, skippedIncognitoMismatchCount: 0 };
  }
  const targetIncognito = Boolean(targetWin.incognito);

  const selectedTabs = allTabs
    .filter((tab) => uniqueIds.has(tab.id))
    .sort((a, b) => {
      if (a.windowId !== b.windowId) return a.windowId - b.windowId;
      return a.index - b.index;
    });

  // Strict Incognito isolation: never move/group tabs across profile boundaries.
  const sameProfile = selectedTabs.filter((tab) => Boolean(tab.incognito) === targetIncognito);
  const skippedIncognitoMismatchCount = selectedTabs.length - sameProfile.length;

  // Chrome rejects pinned tabs in chrome.tabs.group().
  const unpinned = sameProfile.filter((tab) => !tab.pinned);
  const skippedPinnedCount = sameProfile.length - unpinned.length;
  const toGroup = unpinned.filter((tab) => tab.groupId !== groupId);

  if (toGroup.length === 0) {
    return { movedCount: 0, groupId, skippedPinnedCount, skippedIncognitoMismatchCount };
  }

  // Critical MV3 order: move cross-window tabs into targetWindowId BEFORE calling tabs.group().
  const readyIdSet = new Set<number>();
  const crossWindowIds: number[] = [];
  for (const tab of toGroup) {
    if (tab.windowId === targetWindowId) {
      readyIdSet.add(tab.id);
    } else {
      crossWindowIds.push(tab.id);
    }
  }

  let crossWindowMoved = false;
  if (crossWindowIds.length > 0 && chrome.tabs?.move) {
    try {
      await chrome.tabs.move(crossWindowIds, { windowId: targetWindowId, index: -1 });
      crossWindowMoved = true;
      for (const id of crossWindowIds) readyIdSet.add(id);
    } catch {
      for (const id of crossWindowIds) {
        try {
          await chrome.tabs.move(id, { windowId: targetWindowId, index: -1 });
          crossWindowMoved = true;
          readyIdSet.add(id);
        } catch {
          // Tab closed or could not move
        }
      }
    }
  }

  const readyIds = toGroup.filter((tab) => readyIdSet.has(tab.id)).map((tab) => tab.id);
  if (readyIds.length === 0) {
    return { movedCount: 0, groupId, skippedPinnedCount, skippedIncognitoMismatchCount };
  }

  try {
    await chrome.tabs.group({
      tabIds: readyIds as [number, ...number[]],
      groupId,
    });
  } catch (err) {
    if (crossWindowMoved) {
      await invalidatePopupCache();
    }
    console.warn(`[TabEcho] moveTabsToGroup error for group ${groupId}:`, err);
    return { movedCount: 0, skippedPinnedCount, skippedIncognitoMismatchCount };
  }

  await invalidatePopupCache();
  return {
    movedCount: readyIds.length,
    groupId,
    skippedPinnedCount,
    skippedIncognitoMismatchCount,
  };
}

export async function setTabsPinned(
  tabIds: number[],
  pinned: boolean
): Promise<SetTabsPinnedResult> {
  const uniqueIds = new Set(tabIds);
  if (uniqueIds.size === 0) return { updatedCount: 0, pinned };

  const allTabs = await queryTabSnapshots({});
  const toUpdate = allTabs
    .filter((tab) => uniqueIds.has(tab.id) && tab.pinned !== pinned)
    .sort((a, b) => {
      if (a.windowId !== b.windowId) return a.windowId - b.windowId;
      return pinned ? a.index - b.index : b.index - a.index;
    });

  let updatedCount = 0;
  for (const tab of toUpdate) {
    try {
      await chrome.tabs.update(tab.id, { pinned });
      updatedCount += 1;
    } catch {
      // Tab may have been closed or become inaccessible
    }
  }

  return { updatedCount, pinned };
}

async function discardTabSnapshots(tabs: readonly TabSnapshot[]): Promise<DiscardTabsResult> {
  let skippedActiveCount = 0;
  let skippedAlreadyDiscardedCount = 0;
  const candidates: TabSnapshot[] = [];

  for (const tab of tabs) {
    if (tab.discarded) {
      skippedAlreadyDiscardedCount += 1;
    } else if (tab.active) {
      skippedActiveCount += 1;
    } else if (isTabDiscardable(tab)) {
      candidates.push(tab);
    }
  }

  candidates.sort((a, b) => {
    if (a.windowId !== b.windowId) return a.windowId - b.windowId;
    return a.index - b.index;
  });

  if (candidates.length === 0) {
    return {
      discardedCount: 0,
      skippedActiveCount,
      skippedAlreadyDiscardedCount,
      failedCount: 0,
    };
  }

  if (typeof chrome.tabs?.discard !== 'function') {
    return {
      discardedCount: 0,
      skippedActiveCount,
      skippedAlreadyDiscardedCount,
      failedCount: candidates.length,
    };
  }

  let discardedCount = 0;
  let failedCount = 0;
  for (const tab of candidates) {
    try {
      const discarded = await chrome.tabs.discard(tab.id);
      if (discarded) discardedCount += 1;
      else failedCount += 1;
    } catch {
      failedCount += 1;
    }
  }

  if (discardedCount > 0) {
    await invalidatePopupCache();
  }

  return {
    discardedCount,
    skippedActiveCount,
    skippedAlreadyDiscardedCount,
    failedCount,
  };
}

export async function discardTabs(tabIds: number[]): Promise<DiscardTabsResult> {
  const uniqueIds = new Set(tabIds);
  if (uniqueIds.size === 0) {
    return {
      discardedCount: 0,
      skippedActiveCount: 0,
      skippedAlreadyDiscardedCount: 0,
      failedCount: 0,
    };
  }

  const allTabs = await queryTabSnapshots({});
  const targetTabs = allTabs.filter((tab) => uniqueIds.has(tab.id));
  return discardTabSnapshots(targetTabs);
}

export async function discardInactiveTabs(windowId?: number): Promise<DiscardTabsResult> {
  const [settings, allTabs] = await Promise.all([loadSettings(), queryTabSnapshots({})]);
  const targetWindowId = windowId ?? (await getFocusedWindowId());
  const scopedWindowId =
    targetWindowId !== undefined && targetWindowId !== chrome.windows.WINDOW_ID_NONE
      ? targetWindowId
      : undefined;
  const targetWindowTabs =
    scopedWindowId !== undefined ? allTabs.filter((tab) => tab.windowId === scopedWindowId) : [];
  const isIncognitoWindow =
    targetWindowTabs.length > 0
      ? targetWindowTabs.some((tab) => tab.incognito === true)
      : await resolveWindowIncognito(scopedWindowId);
  const profileTabs = filterTabsByProfile(allTabs, isIncognitoWindow);
  const scopedTabs =
    settings.scope === 'all-windows'
      ? profileTabs
      : profileTabs.filter(
          (tab) => scopedWindowId === undefined || tab.windowId === scopedWindowId
        );
  const candidates = scopedTabs.filter(
    (tab) => isTabDiscardable(tab) && !isProtectedTab(tab, settings)
  );
  return discardTabSnapshots(candidates);
}

export async function switchToTab(tabId: number, windowId: number): Promise<void> {
  await chrome.windows.update(windowId, { focused: true });
  await chrome.tabs.update(tabId, { active: true });
}

export async function groupTabsByDomain(windowId?: number): Promise<GroupByDomainResult> {
  const settings = await loadSettings();
  const targetWindowId = windowId ?? (await getFocusedWindowId());
  if (targetWindowId === undefined) return { groupCount: 0, tabCount: 0 };

  const tabs = await queryTabSnapshots({ windowId: targetWindowId });
  const planned = planDomainGroups(tabs, settings.domainGrouping);

  const existingByTitle = new Map<string, number>();
  if (chrome.tabGroups?.query) {
    try {
      const existingGroups = await chrome.tabGroups.query({ windowId: targetWindowId });
      for (const group of existingGroups) {
        if (group.title && !existingByTitle.has(group.title)) {
          existingByTitle.set(group.title, group.id);
        }
      }
    } catch {
      // Proceed by creating fresh groups if tabGroups.query fails
    }
  }

  let tabCount = 0;
  for (const plan of planned) {
    const tabIds = plan.tabIds as [number, ...number[]];
    const existingGroupId = existingByTitle.get(plan.title);

    let groupId: number;
    if (existingGroupId !== undefined) {
      groupId = await chrome.tabs.group({
        groupId: existingGroupId,
        tabIds,
      });
    } else {
      groupId = await chrome.tabs.group({
        tabIds,
        createProperties: { windowId: targetWindowId },
      });
      existingByTitle.set(plan.title, groupId);
    }

    await chrome.tabGroups.update(groupId, {
      title: plan.title,
      color: plan.color,
      collapsed: settings.domainGrouping.collapseGroups,
    });
    tabCount += plan.tabIds.length;
  }

  return {
    groupCount: planned.length,
    tabCount,
  };
}

export async function ungroupAllTabs(windowId?: number): Promise<UngroupAllResult> {
  const targetWindowId = windowId ?? (await getFocusedWindowId());
  if (targetWindowId === undefined) return { ungroupedCount: 0 };

  const noneId = chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1;
  const tabs = await queryTabSnapshots({ windowId: targetWindowId });
  const groupedIds = tabs.filter((tab) => tab.groupId !== noneId).map((tab) => tab.id);

  if (groupedIds.length > 0) {
    await chrome.tabs.ungroup(groupedIds as [number, ...number[]]);
  }

  return { ungroupedCount: groupedIds.length };
}

export async function maybeAutoDedup(rawTab: chrome.tabs.Tab): Promise<void> {
  const url = rawTab.url || rawTab.pendingUrl;
  const tabId = rawTab.id;
  if (!url || tabId === undefined) return;

  if (dedupInFlight.has(tabId)) return;
  dedupInFlight.add(tabId);

  try {
    const settings = await loadSettings();
    if (!settings.autoDedup.enabled) return;
    if (
      isRecentlyRestoredTab(tabId, url, settings.matchMode, {
        domainQueryRules: settings.domainQueryRules,
      })
    ) {
      return;
    }

    const newTab = toTabSnapshot(rawTab);
    if (!newTab) return;

    const allTabs = await queryTabSnapshots({});
    const newTabIsIncognito = Boolean(newTab.incognito);
    const profileTabs = filterTabsByProfile(allTabs, newTabIsIncognito);
    const ignoredGroupKeys = await getIgnoredGroupKeys(newTabIsIncognito);
    const existing = findExistingDuplicateForNewTab(
      profileTabs,
      newTab,
      settings,
      ignoredGroupKeys
    );
    if (!existing) return;

    await chrome.tabs.remove(tabId);
    if (settings.autoDedup.focusExisting) {
      await switchToTab(existing.id, existing.windowId);
    }

    await flashBadgeFeedback(
      '↪1',
      t('badge.autoDedupClosed', undefined, resolveLocale(settings.language)),
      BADGE_COLOR_SUCCESS
    );
  } catch (err) {
    console.warn('[TabEcho] maybeAutoDedup error:', err);
  } finally {
    dedupInFlight.delete(tabId);
  }
}

export async function handleCloseFeedback(result: CloseDuplicatesResult): Promise<void> {
  const settings = await loadSettings();
  const locale = resolveLocale(settings.language);
  if (result.closedCount > 0) {
    await flashBadgeFeedback(
      `✓${result.closedCount}`,
      t(
        'badge.closedDuplicates',
        { count: tCount(result.closedCount, 'duplicate', locale) },
        locale
      ),
      BADGE_COLOR_SUCCESS
    );
  } else {
    const msg =
      result.protectedCount > 0
        ? t(
            'badge.noneClosableProtected',
            { count: tCount(result.protectedCount, 'protectedTab', locale) },
            locale
          )
        : t('badge.noDuplicatesToClose', undefined, locale);
    await flashBadgeFeedback('0', msg, BADGE_COLOR_MUTED);
  }
}
