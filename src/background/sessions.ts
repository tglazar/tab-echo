import { loadSettings } from '../shared/settings';
import {
  normalizeGroupTitle,
  normalizeSavedSessionGroups,
  normalizeSavedSessions,
  normalizeSessionTitle,
  normalizeTabGroupColor,
  pruneUnusedSessionGroups,
  suggestSessionTitle,
} from '../shared/sessions';
import {
  DEFAULT_LAZY_RESTORE_THRESHOLD,
  LOCAL_SAVED_SESSIONS_KEY,
  MAX_SAVED_SESSIONS,
  MAX_SESSION_TITLE_LEN,
  MAX_TABS_PER_SESSION,
  type DeleteSavedSessionResult,
  type ImportSavedSessionsResult,
  type RestoreSavedSessionResult,
  type SaveSessionResult,
  type SavedSession,
  type SavedSessionGroup,
  type SavedSessionTab,
  type TabSnapshot,
} from '../shared/types';
import { isSavableTabUrl, normalizeTabUrl } from '../shared/url-normalizer';
import { refreshBadge } from './badge';
import { invalidatePopupCache } from './cache';
import { getFocusedWindowId, queryTabSnapshots } from './snapshots';
import { markRestoredTab, withRestoringGuard } from './undo';

export {
  LOCAL_SAVED_SESSIONS_KEY,
  MAX_SAVED_SESSIONS,
  MAX_SESSION_TITLE_LEN,
  MAX_TABS_PER_SESSION,
  normalizeSavedSessions,
  normalizeSessionTitle,
  suggestSessionTitle,
};

let sessionsQueue: Promise<void> = Promise.resolve();

function withSessionsLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = sessionsQueue.then(fn, fn);
  sessionsQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export async function getSavedSessions(): Promise<SavedSession[]> {
  if (!chrome.storage?.local?.get) return [];
  try {
    const data = await chrome.storage.local.get(LOCAL_SAVED_SESSIONS_KEY);
    return normalizeSavedSessions(data[LOCAL_SAVED_SESSIONS_KEY]);
  } catch {
    return [];
  }
}

async function keepAffectedWindowsOpen(closingTabs: readonly TabSnapshot[]): Promise<void> {
  const closingIdsByWindow = new Map<number, Set<number>>();
  for (const tab of closingTabs) {
    let set = closingIdsByWindow.get(tab.windowId);
    if (!set) {
      set = new Set<number>();
      closingIdsByWindow.set(tab.windowId, set);
    }
    set.add(tab.id);
  }

  for (const [windowId, closingIds] of closingIdsByWindow.entries()) {
    try {
      const openInWindow = await chrome.tabs.query({ windowId });
      const allClosing =
        openInWindow.length > 0 &&
        openInWindow.every((t) => t.id !== undefined && closingIds.has(t.id));
      if (allClosing) {
        await chrome.tabs.create({ windowId, active: true });
      }
    } catch {
      // Ignore window query/create errors and proceed to close saved tabs safely
    }
  }
}

export async function saveTabsAsSession(
  tabs: readonly TabSnapshot[],
  options: { title?: string; closeTabs: boolean; fallbackTitle: string }
): Promise<SaveSessionResult> {
  const skippedIncognitoCount = tabs.filter((tab) => tab.incognito === true).length;
  const nonIncognito = tabs.filter((tab) => tab.incognito !== true && isSavableTabUrl(tab.url));

  if (nonIncognito.length === 0) {
    return {
      closedCount: 0,
      skippedIncognitoCount,
    };
  }

  const sorted = [...nonIncognito].sort((a, b) => {
    if (a.windowId !== b.windowId) return a.windowId - b.windowId;
    return a.index - b.index;
  });
  const truncatedTabCount = Math.max(0, sorted.length - MAX_TABS_PER_SESSION);
  const ordered = sorted.slice(0, MAX_TABS_PER_SESSION);

  const now = Date.now();
  const sessionId = `s-${now}-${Math.random().toString(36).slice(2, 8)}`;
  const normalizedCustomTitle = options.title ? normalizeSessionTitle(options.title) : '';
  const title = normalizedCustomTitle || suggestSessionTitle(ordered, options.fallbackTitle);

  const noneGroupId = chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1;
  const usedGroupIds = new Set<number>();
  const groupWindowById = new Map<number, number>();
  for (const tab of ordered) {
    if (!tab.pinned && tab.groupId > noneGroupId) {
      usedGroupIds.add(tab.groupId);
      if (!groupWindowById.has(tab.groupId)) {
        groupWindowById.set(tab.groupId, tab.windowId);
      }
    }
  }

  const savedGroups: SavedSessionGroup[] = [];
  const groupKeyByChromeId = new Map<number, string>();
  if (usedGroupIds.size > 0 && chrome.tabGroups?.query) {
    try {
      const queriedGroups = await chrome.tabGroups.query({});
      let groupIndex = 0;
      for (const group of queriedGroups) {
        if (!usedGroupIds.has(group.id) || groupKeyByChromeId.has(group.id)) continue;
        const expectedWindowId = groupWindowById.get(group.id);
        if (
          expectedWindowId !== undefined &&
          group.windowId !== undefined &&
          group.windowId !== expectedWindowId
        ) {
          continue;
        }
        const savedGroupId = `${sessionId}:g${groupIndex}`;
        groupIndex += 1;
        const savedGroup: SavedSessionGroup = {
          id: savedGroupId,
          color: normalizeTabGroupColor(group.color),
          collapsed: Boolean(group.collapsed),
        };
        const groupTitle = normalizeGroupTitle(group.title);
        if (groupTitle) {
          savedGroup.title = groupTitle;
        }
        savedGroups.push(savedGroup);
        groupKeyByChromeId.set(group.id, savedGroupId);
      }
    } catch {
      // Proceed without group metadata if chrome.tabGroups.query fails
    }
  }

  const savedTabs: SavedSessionTab[] = ordered.map((tab, index) => {
    const pinned = Boolean(tab.pinned);
    const entry: SavedSessionTab = {
      id: `${sessionId}:${index}`,
      url: tab.url.trim(),
      pinned,
    };
    const trimmedTitle = tab.title?.trim();
    if (trimmedTitle) {
      entry.title = trimmedTitle;
    }
    if (!pinned && tab.groupId > noneGroupId) {
      const groupKey = groupKeyByChromeId.get(tab.groupId);
      if (groupKey) {
        entry.groupKey = groupKey;
      }
    }
    return entry;
  });

  const groups = pruneUnusedSessionGroups(savedTabs, savedGroups);
  const session: SavedSession = {
    id: sessionId,
    title,
    createdAt: now,
    updatedAt: now,
    tabs: savedTabs,
    ...(groups ? { groups } : {}),
  };

  // Persist durably FIRST; if storage write throws, no tabs are closed.
  await withSessionsLock(async () => {
    const data = await chrome.storage.local.get(LOCAL_SAVED_SESSIONS_KEY);
    const existing = normalizeSavedSessions(data[LOCAL_SAVED_SESSIONS_KEY]);
    const next = [session, ...existing].slice(0, MAX_SAVED_SESSIONS);
    await chrome.storage.local.set({ [LOCAL_SAVED_SESSIONS_KEY]: next });
  });

  let closedCount = 0;
  if (options.closeTabs) {
    await keepAffectedWindowsOpen(ordered);
    const ids = ordered.map((tab) => tab.id);
    try {
      await chrome.tabs.remove(ids);
      closedCount = ids.length;
    } catch {
      for (const id of ids) {
        try {
          await chrome.tabs.remove(id);
          closedCount += 1;
        } catch {
          // Tab already closed or inaccessible
        }
      }
    }
  }

  return {
    session,
    closedCount,
    skippedIncognitoCount,
    ...(truncatedTabCount > 0 ? { truncatedTabCount } : {}),
  };
}

export async function restoreSavedSession(
  sessionId: string,
  options?: {
    tabIds?: string[];
    openInNewWindow?: boolean;
    windowId?: number;
    skipAlreadyOpen?: boolean;
    lazyRestore?: boolean;
  }
): Promise<RestoreSavedSessionResult> {
  const sessions = await getSavedSessions();
  const session = sessions.find((item) => item.id === sessionId);
  if (!session) return { restoredCount: 0 };

  const targetIdSet = options?.tabIds !== undefined ? new Set(options.tabIds) : null;
  const tabsToOpen =
    targetIdSet === null ? session.tabs : session.tabs.filter((tab) => targetIdSet.has(tab.id));
  if (tabsToOpen.length === 0) return { restoredCount: 0 };

  const settings = await loadSettings();
  const skipAlreadyOpen = options?.skipAlreadyOpen ?? settings.skipAlreadyOpenOnRestore;
  const normalizeOptions = { domainQueryRules: settings.domainQueryRules };

  let targetWindowId: number | undefined;
  if (!options?.openInNewWindow) {
    const windows = await chrome.windows.getAll({ populate: false });
    const nonIncognitoById = new Map<number, chrome.windows.Window>();
    for (const win of windows) {
      if (win.id !== undefined && !win.incognito) {
        nonIncognitoById.set(win.id, win);
      }
    }

    if (options?.windowId !== undefined && nonIncognitoById.has(options.windowId)) {
      targetWindowId = options.windowId;
    } else {
      const focusedId = await getFocusedWindowId();
      if (focusedId !== undefined && nonIncognitoById.has(focusedId)) {
        targetWindowId = focusedId;
      } else {
        targetWindowId = nonIncognitoById.keys().next().value;
      }
    }
  }

  let filteredTabs: SavedSessionTab[] = [...tabsToOpen];
  let skippedOpenCount = 0;

  if (skipAlreadyOpen) {
    const compareAllWindows = Boolean(options?.openInNewWindow) || settings.scope === 'all-windows';
    const openTabByKey = new Map<string, TabSnapshot>();

    if (compareAllWindows || targetWindowId !== undefined) {
      const openTabs = await queryTabSnapshots({});
      for (const tab of openTabs) {
        // Strict incognito isolation: never compare against or focus incognito tabs.
        if (tab.incognito === true) continue;
        if (!compareAllWindows && tab.windowId !== targetWindowId) continue;
        const key = normalizeTabUrl(tab.url, settings.matchMode, normalizeOptions);
        if (!key) continue;
        const existing = openTabByKey.get(key);
        const shouldReplace =
          !existing ||
          (targetWindowId !== undefined &&
          (existing.windowId === targetWindowId) !== (tab.windowId === targetWindowId)
            ? tab.windowId === targetWindowId
            : !existing.active && tab.active);
        if (shouldReplace) {
          openTabByKey.set(key, tab);
        }
      }
    }

    const seenKeys = new Set<string>(openTabByKey.keys());

    if (tabsToOpen.length === 1) {
      const single = tabsToOpen[0]!;
      const key = normalizeTabUrl(single.url, settings.matchMode, normalizeOptions);
      const existing = key ? openTabByKey.get(key) : undefined;
      if (existing) {
        try {
          await chrome.tabs.update(existing.id, { active: true });
          try {
            await chrome.windows.update?.(existing.windowId, { focused: true });
          } catch {
            // Ignore window focus errors once the tab is active.
          }
          return { restoredCount: 0, skippedOpenCount: 1, focusedExisting: true };
        } catch {
          // Existing tab may have closed concurrently; fall back to opening it.
          openTabByKey.delete(key!);
          seenKeys.delete(key!);
        }
      }
    }

    filteredTabs = [];
    for (const tab of tabsToOpen) {
      const key = normalizeTabUrl(tab.url, settings.matchMode, normalizeOptions);
      if (!key) {
        filteredTabs.push(tab);
        continue;
      }
      if (seenKeys.has(key)) {
        skippedOpenCount += 1;
        continue;
      }
      seenKeys.add(key);
      filteredTabs.push(tab);
    }

    if (filteredTabs.length === 0) {
      return { restoredCount: 0, skippedOpenCount, allAlreadyOpen: true };
    }
  }

  let restoredCount = 0;
  let discardedCount = 0;
  const activateSingle = filteredTabs.length === 1;
  const shouldLazyRestore =
    options?.lazyRestore ??
    (settings.lazyRestoreOnLargeSessions && filteredTabs.length >= DEFAULT_LAZY_RESTORE_THRESHOLD);

  const groupMetaByKey = new Map<string, SavedSessionGroup>();
  for (const group of session.groups ?? []) {
    groupMetaByKey.set(group.id, group);
  }

  interface CreatedTabEntry {
    tabId: number;
    url: string;
    pinned: boolean;
    active: boolean;
    groupKey?: string;
  }

  await withRestoringGuard(async () => {
    const createdByWindow = new Map<number, CreatedTabEntry[]>();
    const recordCreated = (
      windowId: number,
      tabId: number,
      url: string,
      pinned: boolean,
      active: boolean,
      groupKey?: string
    ) => {
      let list = createdByWindow.get(windowId);
      if (!list) {
        list = [];
        createdByWindow.set(windowId, list);
      }
      list.push({
        tabId,
        url,
        pinned,
        active,
        ...(pinned || !groupKey ? {} : { groupKey }),
      });
    };

    const createInWindow = async (
      windowId: number,
      items: readonly SavedSessionTab[],
      activateFirst = false
    ) => {
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i]!;
        const requestedActive = activateFirst && i === 0;
        try {
          const created = await chrome.tabs.create({
            url: item.url,
            windowId,
            pinned: item.pinned,
            active: requestedActive,
          });
          if (created?.id !== undefined) {
            markRestoredTab(created.id, item.url);
            recordCreated(
              windowId,
              created.id,
              item.url,
              item.pinned,
              Boolean(created.active ?? requestedActive),
              item.groupKey
            );
          }
          restoredCount += 1;
        } catch (err) {
          console.warn('[TabEcho] restoreSavedSession tab error:', err);
        }
      }
    };

    const openNewNormalWindow = async (items: readonly SavedSessionTab[]): Promise<void> => {
      const first = items[0]!;
      try {
        const createdWin = await chrome.windows.create({
          url: first.url,
          focused: true,
        });
        const firstTab = createdWin?.tabs?.[0];
        if (firstTab?.id !== undefined) {
          markRestoredTab(firstTab.id, first.url);
          if (first.pinned) {
            try {
              await chrome.tabs.update(firstTab.id, { pinned: true });
            } catch {
              // Ignore pinning errors on special URLs
            }
          }
          if (createdWin?.id !== undefined) {
            recordCreated(
              createdWin.id,
              firstTab.id,
              first.url,
              first.pinned,
              true,
              first.groupKey
            );
          }
        }
        restoredCount += 1;
        if (createdWin?.id !== undefined && items.length > 1) {
          await createInWindow(createdWin.id, items.slice(1));
        }
      } catch (err) {
        console.warn('[TabEcho] restoreSavedSession window.create fallback:', err);
        const fallbackWin = await chrome.windows.create({ focused: true });
        const starterTabId = fallbackWin?.tabs?.[0]?.id;
        if (fallbackWin?.id === undefined) return;
        const countBefore = restoredCount;
        await createInWindow(fallbackWin.id, items, true);
        if (restoredCount > countBefore && starterTabId !== undefined) {
          try {
            await chrome.tabs.remove(starterTabId);
          } catch {
            // Starter tab may already be closed
          }
        }
      }
    };

    if (options?.openInNewWindow || targetWindowId === undefined) {
      await openNewNormalWindow(filteredTabs);
    } else {
      await createInWindow(targetWindowId, filteredTabs, activateSingle);
      if (
        restoredCount > 0 &&
        options?.windowId !== undefined &&
        targetWindowId !== options.windowId
      ) {
        try {
          await chrome.windows.update?.(targetWindowId, { focused: true });
        } catch {
          // Ignore window focus errors
        }
      }
    }

    // Critical MV3 order: recreate Chrome tab groups BEFORE discarding tabs,
    // because chrome.tabs.discard(id) can return a Tab with a new id.
    if (groupMetaByKey.size > 0 && chrome.tabs?.group) {
      for (const [winId, entries] of createdByWindow.entries()) {
        const tabIdsByGroupKey = new Map<string, { tabIds: number[]; hasActive: boolean }>();
        for (const entry of entries) {
          if (entry.pinned || !entry.groupKey || !groupMetaByKey.has(entry.groupKey)) continue;
          let groupBucket = tabIdsByGroupKey.get(entry.groupKey);
          if (!groupBucket) {
            groupBucket = { tabIds: [], hasActive: false };
            tabIdsByGroupKey.set(entry.groupKey, groupBucket);
          }
          groupBucket.tabIds.push(entry.tabId);
          if (entry.active) {
            groupBucket.hasActive = true;
          }
        }

        for (const [groupKey, { tabIds, hasActive }] of tabIdsByGroupKey.entries()) {
          if (tabIds.length === 0) continue;
          const meta = groupMetaByKey.get(groupKey)!;
          try {
            const groupId = await chrome.tabs.group({
              tabIds: tabIds as [number, ...number[]],
              createProperties: { windowId: winId },
            });
            if (chrome.tabGroups?.update && groupId !== undefined) {
              try {
                const updateProps: chrome.tabGroups.UpdateProperties = {
                  color: meta.color,
                  // Never collapse a tab group over an active restored tab.
                  collapsed: meta.collapsed && !hasActive,
                };
                if (meta.title) {
                  updateProps.title = meta.title;
                }
                await chrome.tabGroups.update(groupId, updateProps);
              } catch (err) {
                console.warn('[TabEcho] restoreSavedSession tabGroups.update error:', err);
              }
            }
          } catch (err) {
            console.warn('[TabEcho] restoreSavedSession group error:', err);
          }
        }
      }
    }

    if (shouldLazyRestore && chrome.tabs?.discard) {
      for (const entries of createdByWindow.values()) {
        for (const entry of entries) {
          if (entry.active) continue;
          try {
            const discarded = await chrome.tabs.discard(entry.tabId);
            if (discarded?.id !== undefined) {
              markRestoredTab(discarded.id, entry.url);
            }
            if (discarded && discarded.discarded !== false) {
              discardedCount += 1;
            }
          } catch {
            // Skip active or undiscardable tabs (e.g., special/audible URLs) cleanly
          }
        }
      }
    }
  });

  if (restoredCount > 0) {
    await invalidatePopupCache();
  }
  await refreshBadge(true);
  const lazyRestored = shouldLazyRestore && discardedCount > 0;
  return {
    restoredCount,
    ...(skippedOpenCount > 0 ? { skippedOpenCount } : {}),
    ...(lazyRestored ? { lazyRestored: true, discardedCount } : {}),
  };
}

export async function renameSavedSession(
  sessionId: string,
  rawTitle: string
): Promise<SavedSession | null> {
  const title = normalizeSessionTitle(rawTitle);
  if (!title) return null;

  return withSessionsLock(async () => {
    const data = await chrome.storage.local.get(LOCAL_SAVED_SESSIONS_KEY);
    const existing = normalizeSavedSessions(data[LOCAL_SAVED_SESSIONS_KEY]);
    let updated: SavedSession | null = null;
    const now = Date.now();

    const next = existing.map((session) => {
      if (session.id !== sessionId) return session;
      updated = { ...session, title, updatedAt: now };
      return updated;
    });

    if (!updated) return null;
    await chrome.storage.local.set({ [LOCAL_SAVED_SESSIONS_KEY]: next });
    return updated;
  });
}

export async function deleteSavedSession(sessionId: string): Promise<DeleteSavedSessionResult> {
  return withSessionsLock(async () => {
    const data = await chrome.storage.local.get(LOCAL_SAVED_SESSIONS_KEY);
    const existing = normalizeSavedSessions(data[LOCAL_SAVED_SESSIONS_KEY]);
    let deleted: SavedSession | undefined;
    const next: SavedSession[] = [];

    for (const session of existing) {
      if (session.id === sessionId) {
        deleted = session;
      } else {
        next.push(session);
      }
    }

    if (!deleted) return {};
    await chrome.storage.local.set({ [LOCAL_SAVED_SESSIONS_KEY]: next });
    return { deleted };
  });
}

export async function reinsertSavedSession(rawSession: SavedSession): Promise<SavedSession | null> {
  const [normalized] = normalizeSavedSessions([rawSession]);
  if (!normalized) return null;

  return withSessionsLock(async () => {
    const data = await chrome.storage.local.get(LOCAL_SAVED_SESSIONS_KEY);
    const existing = normalizeSavedSessions(data[LOCAL_SAVED_SESSIONS_KEY]);
    const alreadyPresent = existing.find((item) => item.id === normalized.id);
    if (alreadyPresent) {
      return alreadyPresent;
    }
    const next = [normalized, ...existing]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_SAVED_SESSIONS);
    if (!next.some((item) => item.id === normalized.id)) {
      return null;
    }
    await chrome.storage.local.set({ [LOCAL_SAVED_SESSIONS_KEY]: next });
    return normalized;
  });
}

export async function importSavedSessions(
  rawSessions: readonly SavedSession[],
  options?: { preserveIds?: boolean }
): Promise<ImportSavedSessionsResult> {
  const preserveIds = Boolean(options?.preserveIds);
  const now = Date.now();

  return withSessionsLock(async () => {
    const data = await chrome.storage.local.get(LOCAL_SAVED_SESSIONS_KEY);
    const existing = normalizeSavedSessions(data[LOCAL_SAVED_SESSIONS_KEY]);
    const seenIds = new Set(existing.map((session) => session.id));

    const candidates: SavedSession[] = [];
    let skippedDuplicateCount = 0;

    for (let i = 0; i < rawSessions.length; i += 1) {
      const raw = rawSessions[i];
      if (!raw || typeof raw !== 'object') continue;

      if (preserveIds) {
        const [normalized] = normalizeSavedSessions([raw]);
        if (!normalized) continue;
        if (seenIds.has(normalized.id)) {
          skippedDuplicateCount += 1;
          continue;
        }
        seenIds.add(normalized.id);
        candidates.push(normalized);
        continue;
      }

      if (!Array.isArray(raw.tabs)) continue;
      const validTabs: SavedSessionTab[] = [];
      let freshId = `s-${now}-${i}-${Math.random().toString(36).slice(2, 8)}`;
      while (seenIds.has(freshId)) {
        freshId = `s-${now}-${i}-${Math.random().toString(36).slice(2, 8)}`;
      }

      const rawGroups = normalizeSavedSessionGroups(raw.groups);
      const remappedGroups: SavedSessionGroup[] = [];
      const groupIdMap = new Map<string, string>();
      for (let g = 0; g < rawGroups.length; g += 1) {
        const group = rawGroups[g]!;
        const freshGroupId = `${freshId}:g${g}`;
        groupIdMap.set(group.id, freshGroupId);
        remappedGroups.push({
          ...group,
          id: freshGroupId,
        });
      }

      for (let j = 0; j < raw.tabs.length && validTabs.length < MAX_TABS_PER_SESSION; j += 1) {
        const tab = raw.tabs[j];
        if (!tab || typeof tab.url !== 'string') continue;
        const url = tab.url.trim();
        if (!isSavableTabUrl(url)) continue;
        const pinned = Boolean(tab.pinned);
        const entry: SavedSessionTab = {
          id: `${freshId}:${validTabs.length}`,
          url,
          pinned,
        };
        if (typeof tab.title === 'string' && tab.title.trim()) {
          entry.title = tab.title.trim();
        }
        if (!pinned && typeof tab.groupKey === 'string') {
          const remappedKey = groupIdMap.get(tab.groupKey.trim());
          if (remappedKey) {
            entry.groupKey = remappedKey;
          }
        }
        validTabs.push(entry);
      }

      if (validTabs.length === 0) continue;
      const groups = pruneUnusedSessionGroups(validTabs, remappedGroups);
      const rawTitle = typeof raw.title === 'string' ? normalizeSessionTitle(raw.title) : '';
      const title = rawTitle || suggestSessionTitle(validTabs, 'Saved session');
      const createdAt =
        typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
          ? raw.createdAt
          : now - i;
      const updatedAt =
        typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
          ? raw.updatedAt
          : createdAt;

      seenIds.add(freshId);
      candidates.push({
        id: freshId,
        title,
        createdAt,
        updatedAt,
        tabs: validTabs,
        ...(groups ? { groups } : {}),
      });
    }

    if (candidates.length === 0) {
      return {
        importedSessionIds: [],
        importedCount: 0,
        importedTabCount: 0,
        skippedDuplicateCount,
        truncatedSessionCount: 0,
      };
    }

    const merged = [...candidates, ...existing]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_SAVED_SESSIONS);
    const keptIds = new Set(merged.map((session) => session.id));
    const imported = candidates.filter((session) => keptIds.has(session.id));
    const truncatedSessionCount = candidates.length - imported.length;

    if (imported.length > 0) {
      await chrome.storage.local.set({ [LOCAL_SAVED_SESSIONS_KEY]: merged });
    }

    return {
      importedSessionIds: imported.map((session) => session.id),
      importedCount: imported.length,
      importedTabCount: imported.reduce((sum, session) => sum + session.tabs.length, 0),
      skippedDuplicateCount,
      truncatedSessionCount,
    };
  });
}

export async function deleteSavedSessions(
  sessionIds: readonly string[]
): Promise<{ deletedCount: number }> {
  if (sessionIds.length === 0) return { deletedCount: 0 };
  const idSet = new Set(sessionIds);

  return withSessionsLock(async () => {
    const data = await chrome.storage.local.get(LOCAL_SAVED_SESSIONS_KEY);
    const existing = normalizeSavedSessions(data[LOCAL_SAVED_SESSIONS_KEY]);
    const next = existing.filter((session) => !idSet.has(session.id));
    const deletedCount = existing.length - next.length;

    if (deletedCount > 0) {
      await chrome.storage.local.set({ [LOCAL_SAVED_SESSIONS_KEY]: next });
    }
    return { deletedCount };
  });
}
