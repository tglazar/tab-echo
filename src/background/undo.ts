import {
  SESSION_UNDO_KEY,
  type ClosedTabRecord,
  type RestoreClosedTabsResult,
  type TabSnapshot,
  type UndoBatch,
  type UndoBatchSummary,
  type UrlMatchMode,
} from '../shared/types';
import { normalizeTabUrl } from '../shared/url-normalizer';
import { refreshBadge } from './badge';
import { getFocusedWindowId } from './snapshots';

export { SESSION_UNDO_KEY };
export const MAX_UNDO_BATCHES = 5;
export const RESTORED_TAB_GRACE_MS = 15_000;

interface RestoredTabGuard {
  url: string;
  expiresAt: number;
}

let restoringCount = 0;
const recentlyRestoredTabs = new Map<number, RestoredTabGuard>();

function pruneExpiredRestoredTabs(now: number): void {
  for (const [tabId, entry] of recentlyRestoredTabs.entries()) {
    if (entry.expiresAt <= now) {
      recentlyRestoredTabs.delete(tabId);
    }
  }
}

export function isRecentlyRestoredTab(
  tabId: number,
  currentUrl?: string,
  matchMode?: UrlMatchMode
): boolean {
  if (restoringCount > 0) return true;
  const now = Date.now();
  pruneExpiredRestoredTabs(now);
  const entry = recentlyRestoredTabs.get(tabId);
  if (!entry || entry.expiresAt <= now) return false;
  if (currentUrl !== undefined && matchMode !== undefined) {
    return normalizeTabUrl(entry.url, matchMode) === normalizeTabUrl(currentUrl, matchMode);
  }
  return true;
}

export function clearRestoredTabGuard(tabId: number): void {
  recentlyRestoredTabs.delete(tabId);
}

export async function getLatestUndoBatchMeta(): Promise<UndoBatchSummary | undefined> {
  try {
    const data = await chrome.storage.session.get(SESSION_UNDO_KEY);
    const existing = Array.isArray(data[SESSION_UNDO_KEY])
      ? (data[SESSION_UNDO_KEY] as UndoBatch[])
      : [];
    const last = existing[existing.length - 1];
    if (!last || !last.id || !Array.isArray(last.tabs) || last.tabs.length === 0) {
      return undefined;
    }
    return {
      id: last.id,
      tabCount: last.tabs.length,
    };
  } catch {
    return undefined;
  }
}

export async function recordUndoBatch(tabs: TabSnapshot[]): Promise<string | undefined> {
  const records: ClosedTabRecord[] = tabs
    .filter((tab) => Boolean(tab.url))
    .map((tab) => ({
      url: tab.url,
      windowId: tab.windowId,
      index: tab.index,
      pinned: tab.pinned,
      groupId: tab.groupId,
    }));

  if (records.length === 0) return undefined;

  const batch: UndoBatch = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
    tabs: records,
  };

  try {
    const data = await chrome.storage.session.get(SESSION_UNDO_KEY);
    const existing = Array.isArray(data[SESSION_UNDO_KEY])
      ? (data[SESSION_UNDO_KEY] as UndoBatch[])
      : [];
    const next = [...existing, batch].slice(-MAX_UNDO_BATCHES);
    await chrome.storage.session.set({ [SESSION_UNDO_KEY]: next });
    return batch.id;
  } catch (err) {
    console.warn('[TabEcho] recordUndoBatch error:', err);
    return undefined;
  }
}

export async function restoreClosedTabs(batchId: string): Promise<RestoreClosedTabsResult> {
  const data = await chrome.storage.session.get(SESSION_UNDO_KEY);
  const existing = Array.isArray(data[SESSION_UNDO_KEY])
    ? (data[SESSION_UNDO_KEY] as UndoBatch[])
    : [];
  const batch = existing.find((item) => item.id === batchId);
  if (!batch) return { restoredCount: 0 };

  await chrome.storage.session.set({
    [SESSION_UNDO_KEY]: existing.filter((item) => item.id !== batchId),
  });

  const windows = await chrome.windows.getAll({ populate: false });
  const validWindowIds = new Set(
    windows.map((win) => win.id).filter((id): id is number => id !== undefined)
  );
  const fallbackWindowId = await getFocusedWindowId();

  const sortedTabs = [...batch.tabs].sort((a, b) => {
    if (a.windowId !== b.windowId) return a.windowId - b.windowId;
    return a.index - b.index;
  });

  let restoredCount = 0;
  restoringCount += 1;
  try {
    for (const record of sortedTabs) {
      const hasOriginalWindow = validWindowIds.has(record.windowId);
      const targetWindowId = hasOriginalWindow ? record.windowId : fallbackWindowId;

      let createdTab: chrome.tabs.Tab | undefined;
      try {
        createdTab = await chrome.tabs.create(
          hasOriginalWindow
            ? {
                url: record.url,
                windowId: targetWindowId,
                index: record.index,
                pinned: record.pinned,
                active: false,
              }
            : {
                url: record.url,
                windowId: targetWindowId,
                pinned: record.pinned,
                active: false,
              }
        );
        restoredCount += 1;
      } catch (err) {
        try {
          createdTab = await chrome.tabs.create({
            url: record.url,
            windowId: fallbackWindowId,
            pinned: record.pinned,
            active: false,
          });
          restoredCount += 1;
        } catch {
          console.warn('[TabEcho] restoreClosedTabs item error:', err);
        }
      }

      if (createdTab?.id !== undefined) {
        recentlyRestoredTabs.set(createdTab.id, {
          url: record.url,
          expiresAt: Date.now() + RESTORED_TAB_GRACE_MS,
        });
      }

      if (
        hasOriginalWindow &&
        !record.pinned &&
        record.groupId > -1 &&
        createdTab?.id !== undefined
      ) {
        try {
          await chrome.tabs.group({
            groupId: record.groupId,
            tabIds: [createdTab.id],
          });
        } catch {
          // Original group may no longer exist
        }
      }
    }
  } finally {
    restoringCount = Math.max(0, restoringCount - 1);
  }

  await refreshBadge(true);
  return { restoredCount };
}
