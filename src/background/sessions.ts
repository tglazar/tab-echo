import { loadSettings } from '../shared/settings';
import {
  capSavedSessions,
  compareSavedSessions,
  normalizeGroupTitle,
  normalizeSavedSessionGroups,
  normalizeSavedSessions,
  normalizeSessionTitle,
  normalizeTabGroupColor,
  pruneUnusedSessionGroups,
  suggestSessionTitle,
} from '../shared/sessions';
import {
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
import { isSavableTabUrl } from '../shared/url-normalizer';
import { normalizeWindowName } from '../shared/window-names';
import { refreshBadge } from './badge';
import { executeRestorePlan, resolveNormalTargetWindowId } from './restore-tabs';

export {
  LOCAL_SAVED_SESSIONS_KEY,
  MAX_SAVED_SESSIONS,
  MAX_SESSION_TITLE_LEN,
  MAX_TABS_PER_SESSION,
  capSavedSessions,
  compareSavedSessions,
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

  // Persist durably FIRST; if storage write throws or all slots are pinned, no tabs are closed.
  const saved = await withSessionsLock(async () => {
    const data = await chrome.storage.local.get(LOCAL_SAVED_SESSIONS_KEY);
    const existing = normalizeSavedSessions(data[LOCAL_SAVED_SESSIONS_KEY]);
    const pinnedExisting = existing.filter((item) => Boolean(item.pinned));
    if (pinnedExisting.length >= MAX_SAVED_SESSIONS) {
      return false;
    }
    const unpinnedExisting = existing.filter((item) => !item.pinned);
    const remaining = MAX_SAVED_SESSIONS - pinnedExisting.length;
    const next = [...pinnedExisting, ...[session, ...unpinnedExisting].slice(0, remaining)].sort(
      compareSavedSessions
    );
    await chrome.storage.local.set({ [LOCAL_SAVED_SESSIONS_KEY]: next });
    return true;
  });

  if (!saved) {
    return {
      closedCount: 0,
      skippedIncognitoCount,
      limitReachedPinned: true,
    };
  }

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
  const targetWindowId = options?.openInNewWindow
    ? undefined
    : await resolveNormalTargetWindowId(options?.windowId);

  const openInNewWindow = Boolean(options?.openInNewWindow) || targetWindowId === undefined;
  const restoredWindowName =
    openInNewWindow && options?.tabIds === undefined ? normalizeWindowName(session.title) : '';

  const result = await executeRestorePlan({
    windows: [
      {
        tabs: tabsToOpen,
        groups: session.groups,
        targetWindowId,
        openInNewWindow,
        ...(restoredWindowName ? { windowName: restoredWindowName } : {}),
      },
    ],
    skipAlreadyOpen,
    lazyRestore: options?.lazyRestore,
    preferredWindowId: targetWindowId,
    focusExistingSingleTab: true,
    settings,
    logPrefix: 'restoreSavedSession',
  });

  if (result.focusedExisting) {
    return { restoredCount: 0, skippedOpenCount: result.skippedOpenCount, focusedExisting: true };
  }

  if (result.allAlreadyOpen) {
    return { restoredCount: 0, skippedOpenCount: result.skippedOpenCount, allAlreadyOpen: true };
  }

  if (
    result.restoredCount > 0 &&
    !options?.openInNewWindow &&
    targetWindowId !== undefined &&
    options?.windowId !== undefined &&
    targetWindowId !== options.windowId
  ) {
    try {
      await chrome.windows.update?.(targetWindowId, { focused: true });
    } catch {
      // Ignore window focus errors
    }
  }

  await refreshBadge(true);
  return {
    restoredCount: result.restoredCount,
    ...(result.skippedOpenCount > 0 ? { skippedOpenCount: result.skippedOpenCount } : {}),
    ...(result.lazyRestored ? { lazyRestored: true, discardedCount: result.discardedCount } : {}),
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

export async function setSavedSessionPinned(
  sessionId: string,
  pinned: boolean
): Promise<SavedSession | null> {
  return withSessionsLock(async () => {
    const data = await chrome.storage.local.get(LOCAL_SAVED_SESSIONS_KEY);
    const existing = normalizeSavedSessions(data[LOCAL_SAVED_SESSIONS_KEY]);
    const target = existing.find((session) => session.id === sessionId);
    if (!target) return null;
    if (Boolean(target.pinned) === pinned) {
      return target;
    }

    const now = Date.now();
    let updated: SavedSession | null = null;
    const next = existing.map((session) => {
      if (session.id !== sessionId) return session;
      if (pinned) {
        updated = { ...session, pinned: true, updatedAt: now };
      } else {
        const { pinned: _removed, ...rest } = session;
        updated = { ...rest, updatedAt: now };
      }
      return updated;
    });

    if (!updated) return null;
    const sorted = capSavedSessions(next);
    await chrome.storage.local.set({ [LOCAL_SAVED_SESSIONS_KEY]: sorted });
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
    const existingIds = new Set(existing.map((item) => item.id));
    const next = capSavedSessions([normalized, ...existing], { priorityIds: existingIds });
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
      const pinned = raw.pinned === true;
      candidates.push({
        id: freshId,
        title,
        createdAt,
        updatedAt,
        tabs: validTabs,
        ...(groups ? { groups } : {}),
        ...(pinned ? { pinned: true } : {}),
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

    const existingIds = new Set(existing.map((session) => session.id));
    const merged = capSavedSessions([...candidates, ...existing], { priorityIds: existingIds });
    const keptIds = new Set(merged.map((session) => session.id));
    const imported = candidates.filter((session) => keptIds.has(session.id));
    const truncatedSessionCount = candidates.length - imported.length;
    const truncatedTabCount =
      truncatedSessionCount > 0
        ? candidates
            .filter((session) => !keptIds.has(session.id))
            .reduce((sum, session) => sum + session.tabs.length, 0)
        : 0;

    if (imported.length > 0) {
      await chrome.storage.local.set({ [LOCAL_SAVED_SESSIONS_KEY]: merged });
    }

    return {
      importedSessionIds: imported.map((session) => session.id),
      importedCount: imported.length,
      importedTabCount: imported.reduce((sum, session) => sum + session.tabs.length, 0),
      skippedDuplicateCount,
      truncatedSessionCount,
      ...(truncatedTabCount > 0 ? { truncatedTabCount } : {}),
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
