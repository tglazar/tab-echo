import { loadSettings } from '../shared/settings';
import {
  LOCAL_SAVED_SESSIONS_KEY,
  MAX_SESSION_TITLE_LEN,
  MAX_TABS_PER_SESSION,
  type DeleteSavedSessionResult,
  type RestoreSavedSessionResult,
  type SaveSessionResult,
  type SavedSession,
  type SavedSessionTab,
  type TabSnapshot,
} from '../shared/types';
import {
  extractHostname,
  isGroupableHttpUrl,
  isSavableTabUrl,
  normalizeTabUrl,
} from '../shared/url-normalizer';
import { isPlainObject } from '../shared/utils';
import { refreshBadge } from './badge';
import { getFocusedWindowId, queryTabSnapshots } from './snapshots';
import { markRestoredTab, withRestoringGuard } from './undo';

export { LOCAL_SAVED_SESSIONS_KEY, MAX_SESSION_TITLE_LEN, MAX_TABS_PER_SESSION };
export const MAX_SAVED_SESSIONS = 200;

let sessionsQueue: Promise<void> = Promise.resolve();

function withSessionsLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = sessionsQueue.then(fn, fn);
  sessionsQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export function normalizeSessionTitle(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, MAX_SESSION_TITLE_LEN);
}

export function suggestSessionTitle(tabs: readonly TabSnapshot[], fallback: string): string {
  if (tabs.length === 1) {
    const single = tabs[0]!;
    const trimmed = single.title?.trim().replace(/\s+/g, ' ');
    if (trimmed) return trimmed.slice(0, 48);
    const host = extractHostname(single.url);
    return host || fallback;
  }

  const httpHosts: string[] = [];
  const seenHttp = new Set<string>();
  const otherHosts: string[] = [];
  const seenOther = new Set<string>();

  for (const tab of tabs) {
    const host = extractHostname(tab.url);
    if (!host) continue;
    if (isGroupableHttpUrl(tab.url)) {
      if (!seenHttp.has(host)) {
        seenHttp.add(host);
        httpHosts.push(host);
      }
    } else if (!seenOther.has(host)) {
      seenOther.add(host);
      otherHosts.push(host);
    }
  }

  const hosts = httpHosts.length > 0 ? httpHosts : otherHosts;
  if (hosts.length === 1) return hosts[0]!;
  if (hosts.length > 1) return `${hosts[0]!} + ${hosts.length - 1}`;
  return fallback;
}

export function normalizeSavedSessions(raw: unknown): SavedSession[] {
  if (!Array.isArray(raw)) return [];
  const sessions: SavedSession[] = [];
  const seenSessionIds = new Set<string>();

  for (const item of raw) {
    if (
      !isPlainObject(item) ||
      typeof item.id !== 'string' ||
      !item.id ||
      seenSessionIds.has(item.id) ||
      typeof item.title !== 'string' ||
      typeof item.createdAt !== 'number' ||
      !Number.isFinite(item.createdAt) ||
      !Array.isArray(item.tabs)
    ) {
      continue;
    }

    const title = normalizeSessionTitle(item.title);
    if (!title) continue;

    const tabs: SavedSessionTab[] = [];
    const seenTabIds = new Set<string>();
    for (let i = 0; i < item.tabs.length && tabs.length < MAX_TABS_PER_SESSION; i += 1) {
      const rec = item.tabs[i];
      if (!isPlainObject(rec) || typeof rec.url !== 'string') continue;
      const url = rec.url.trim();
      if (!isSavableTabUrl(url)) continue;

      let id = typeof rec.id === 'string' && rec.id ? rec.id : `${item.id}:${i}`;
      if (seenTabIds.has(id)) {
        id = `${item.id}:${i}`;
        if (seenTabIds.has(id)) continue;
      }
      seenTabIds.add(id);

      const savedTab: SavedSessionTab = {
        id,
        url,
        pinned: Boolean(rec.pinned),
      };
      if (typeof rec.title === 'string' && rec.title.trim()) {
        savedTab.title = rec.title.trim();
      }
      tabs.push(savedTab);
    }

    if (tabs.length === 0) continue;

    const updatedAt =
      typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
        ? item.updatedAt
        : item.createdAt;

    seenSessionIds.add(item.id);
    sessions.push({
      id: item.id,
      title,
      createdAt: item.createdAt,
      updatedAt,
      tabs,
    });
  }

  return sessions.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_SAVED_SESSIONS);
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

  const savedTabs: SavedSessionTab[] = ordered.map((tab, index) => {
    const entry: SavedSessionTab = {
      id: `${sessionId}:${index}`,
      url: tab.url.trim(),
      pinned: Boolean(tab.pinned),
    };
    const trimmedTitle = tab.title?.trim();
    if (trimmedTitle) {
      entry.title = trimmedTitle;
    }
    return entry;
  });

  const session: SavedSession = {
    id: sessionId,
    title,
    createdAt: now,
    updatedAt: now,
    tabs: savedTabs,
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
        const key = normalizeTabUrl(tab.url, settings.matchMode);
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
      const key = normalizeTabUrl(single.url, settings.matchMode);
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
      const key = normalizeTabUrl(tab.url, settings.matchMode);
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
  const activateSingle = filteredTabs.length === 1;

  await withRestoringGuard(async () => {
    const createInWindow = async (
      windowId: number,
      items: readonly SavedSessionTab[],
      activateFirst = false
    ) => {
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i]!;
        try {
          const created = await chrome.tabs.create({
            url: item.url,
            windowId,
            pinned: item.pinned,
            active: activateFirst && i === 0,
          });
          if (created?.id !== undefined) {
            markRestoredTab(created.id, item.url);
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

    if (options?.openInNewWindow) {
      await openNewNormalWindow(filteredTabs);
      return;
    }

    if (targetWindowId === undefined) {
      await openNewNormalWindow(filteredTabs);
      return;
    }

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
  });

  await refreshBadge(true);
  return {
    restoredCount,
    ...(skippedOpenCount > 0 ? { skippedOpenCount } : {}),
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
