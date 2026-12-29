import {
  SESSION_UNDO_KEY,
  type ClosedTabRecord,
  type NormalizeUrlOptions,
  type RestoreClosedTabsResult,
  type TabSnapshot,
  type UndoBatch,
  type UndoBatchSource,
  type UrlMatchMode,
} from '../shared/types';
import { normalizeTabUrl } from '../shared/url-normalizer';
import { isPlainObject, isValidSplitViewId } from '../shared/utils';
import { refreshBadge } from './badge';
import { getFocusedWindowId } from './snapshots';

export { SESSION_UNDO_KEY };
export const MAX_UNDO_BATCHES = 15;
export const RESTORED_TAB_GRACE_MS = 15_000;

const VALID_SOURCES = new Set<UndoBatchSource>(['duplicates', 'bulk', 'single']);

let undoQueue: Promise<void> = Promise.resolve();

function withUndoLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = undoQueue.then(fn, fn);
  undoQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export function normalizeUndoBatches(raw: unknown): UndoBatch[] {
  if (!Array.isArray(raw)) return [];
  const batches: UndoBatch[] = [];

  for (const item of raw) {
    if (
      !isPlainObject(item) ||
      typeof item.id !== 'string' ||
      !item.id ||
      typeof item.createdAt !== 'number' ||
      !Number.isFinite(item.createdAt) ||
      !Array.isArray(item.tabs)
    ) {
      continue;
    }

    const tabs: ClosedTabRecord[] = [];
    for (let i = 0; i < item.tabs.length; i += 1) {
      const rec = item.tabs[i];
      if (
        !isPlainObject(rec) ||
        typeof rec.url !== 'string' ||
        !rec.url ||
        typeof rec.windowId !== 'number' ||
        !Number.isFinite(rec.windowId) ||
        typeof rec.index !== 'number' ||
        !Number.isFinite(rec.index)
      ) {
        continue;
      }

      const id = typeof rec.id === 'string' && rec.id ? rec.id : `${item.id}:${i}`;
      const record: ClosedTabRecord = {
        id,
        url: rec.url,
        windowId: rec.windowId,
        index: rec.index,
        pinned: Boolean(rec.pinned),
        groupId: typeof rec.groupId === 'number' && Number.isFinite(rec.groupId) ? rec.groupId : -1,
      };
      if (typeof rec.title === 'string') {
        record.title = rec.title;
      }
      if (isValidSplitViewId(rec.splitViewId)) {
        record.splitViewId = rec.splitViewId;
      }
      if (rec.incognito === true) {
        record.incognito = true;
      }
      tabs.push(record);
    }

    if (tabs.length === 0) continue;

    const batch: UndoBatch = {
      id: item.id,
      createdAt: item.createdAt,
      tabs,
    };
    if (typeof item.source === 'string' && VALID_SOURCES.has(item.source as UndoBatchSource)) {
      batch.source = item.source as UndoBatchSource;
    }
    batches.push(batch);
  }

  return batches;
}

function filterBatchesByPrivacy(batches: UndoBatch[], includeIncognito: boolean): UndoBatch[] {
  if (includeIncognito) return batches;
  const filtered: UndoBatch[] = [];
  for (const batch of batches) {
    const tabs = batch.tabs.filter((tab) => tab.incognito !== true);
    if (tabs.length > 0) {
      filtered.push({ ...batch, tabs });
    }
  }
  return filtered;
}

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
  matchMode?: UrlMatchMode,
  options?: NormalizeUrlOptions
): boolean {
  if (restoringCount > 0) return true;
  const now = Date.now();
  pruneExpiredRestoredTabs(now);
  const entry = recentlyRestoredTabs.get(tabId);
  if (!entry || entry.expiresAt <= now) return false;
  if (currentUrl !== undefined && matchMode !== undefined) {
    return (
      normalizeTabUrl(entry.url, matchMode, options) ===
      normalizeTabUrl(currentUrl, matchMode, options)
    );
  }
  return true;
}

export function clearRestoredTabGuard(tabId: number): void {
  recentlyRestoredTabs.delete(tabId);
}

export function markRestoredTab(tabId: number, url: string): void {
  recentlyRestoredTabs.set(tabId, {
    url,
    expiresAt: Date.now() + RESTORED_TAB_GRACE_MS,
  });
}

export async function withRestoringGuard<T>(fn: () => Promise<T>): Promise<T> {
  restoringCount += 1;
  try {
    return await fn();
  } finally {
    restoringCount = Math.max(0, restoringCount - 1);
  }
}

export async function getUndoBatches(includeIncognito = false): Promise<UndoBatch[]> {
  try {
    const data = await chrome.storage.session.get(SESSION_UNDO_KEY);
    const normalized = normalizeUndoBatches(data[SESSION_UNDO_KEY]);
    return filterBatchesByPrivacy(normalized, includeIncognito).reverse();
  } catch {
    return [];
  }
}

export async function recordUndoBatch(
  tabs: TabSnapshot[],
  source?: UndoBatchSource
): Promise<string | undefined> {
  const batchId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const records: ClosedTabRecord[] = tabs
    .filter((tab) => Boolean(tab.url))
    .map((tab, index) => {
      const record: ClosedTabRecord = {
        id: `${batchId}:${index}`,
        url: tab.url,
        windowId: tab.windowId,
        index: tab.index,
        pinned: tab.pinned,
        groupId: tab.groupId,
      };
      if (tab.title) {
        record.title = tab.title;
      }
      if (isValidSplitViewId(tab.splitViewId)) {
        record.splitViewId = tab.splitViewId;
      }
      if (tab.incognito) {
        record.incognito = true;
      }
      return record;
    });

  if (records.length === 0) return undefined;

  const batch: UndoBatch = {
    id: batchId,
    createdAt: Date.now(),
    tabs: records,
  };
  if (source) {
    batch.source = source;
  }

  return withUndoLock(async () => {
    try {
      const data = await chrome.storage.session.get(SESSION_UNDO_KEY);
      const existing = normalizeUndoBatches(data[SESSION_UNDO_KEY]);
      const next = [...existing, batch].slice(-MAX_UNDO_BATCHES);
      await chrome.storage.session.set({ [SESSION_UNDO_KEY]: next });
      return batch.id;
    } catch (err) {
      console.warn('[TabEcho] recordUndoBatch error:', err);
      return undefined;
    }
  });
}

export async function deleteUndoBatch(batchId: string, includeIncognito = false): Promise<void> {
  await withUndoLock(async () => {
    const data = await chrome.storage.session.get(SESSION_UNDO_KEY);
    const existing = normalizeUndoBatches(data[SESSION_UNDO_KEY]);
    const next: UndoBatch[] = [];

    for (const batch of existing) {
      if (batch.id !== batchId) {
        next.push(batch);
        continue;
      }
      if (!includeIncognito) {
        const remainingIncognito = batch.tabs.filter((tab) => tab.incognito === true);
        if (remainingIncognito.length > 0) {
          next.push({ ...batch, tabs: remainingIncognito });
        }
      }
    }

    await chrome.storage.session.set({ [SESSION_UNDO_KEY]: next });
  });
}

export async function clearUndoHistory(includeIncognito = false): Promise<void> {
  await withUndoLock(async () => {
    if (includeIncognito) {
      await chrome.storage.session.set({ [SESSION_UNDO_KEY]: [] });
      return;
    }
    const data = await chrome.storage.session.get(SESSION_UNDO_KEY);
    const existing = normalizeUndoBatches(data[SESSION_UNDO_KEY]);
    const remaining: UndoBatch[] = [];
    for (const batch of existing) {
      const incognitoTabs = batch.tabs.filter((tab) => tab.incognito === true);
      if (incognitoTabs.length > 0) {
        remaining.push({ ...batch, tabs: incognitoTabs });
      }
    }
    await chrome.storage.session.set({ [SESSION_UNDO_KEY]: remaining });
  });
}

export async function restoreClosedTabs(
  batchId: string,
  recordIds?: string[],
  includeIncognito = false
): Promise<RestoreClosedTabsResult> {
  const claimed = await withUndoLock(async () => {
    const data = await chrome.storage.session.get(SESSION_UNDO_KEY);
    const existing = normalizeUndoBatches(data[SESSION_UNDO_KEY]);
    const batch = existing.find((item) => item.id === batchId);
    if (!batch) return null;

    const targetIdSet = recordIds !== undefined ? new Set(recordIds) : null;
    const tabsToRestore: ClosedTabRecord[] = [];
    const remainingTabs: ClosedTabRecord[] = [];

    for (const record of batch.tabs) {
      const allowed = includeIncognito || record.incognito !== true;
      const matches = targetIdSet === null || targetIdSet.has(record.id);
      if (allowed && matches) {
        tabsToRestore.push(record);
      } else {
        remainingTabs.push(record);
      }
    }

    if (tabsToRestore.length === 0) {
      return null;
    }

    const nextBatches: UndoBatch[] = [];
    for (const item of existing) {
      if (item.id !== batchId) {
        nextBatches.push(item);
      } else if (remainingTabs.length > 0) {
        nextBatches.push({ ...item, tabs: remainingTabs });
      }
    }

    await chrome.storage.session.set({
      [SESSION_UNDO_KEY]: nextBatches,
    });

    return {
      createdAt: batch.createdAt,
      source: batch.source,
      tabsToRestore,
    };
  });

  if (!claimed) {
    return { restoredCount: 0 };
  }

  const windows = await chrome.windows.getAll({ populate: false });
  const windowsById = new Map<number, chrome.windows.Window>();
  for (const win of windows) {
    if (win.id !== undefined) {
      windowsById.set(win.id, win);
    }
  }
  const focusedWindowId = await getFocusedWindowId();

  const sortedTabs = [...claimed.tabsToRestore].sort((a, b) => {
    if (a.windowId !== b.windowId) return a.windowId - b.windowId;
    return a.index - b.index;
  });

  let restoredCount = 0;
  const failedRecords: ClosedTabRecord[] = [];
  restoringCount += 1;
  try {
    for (const record of sortedTabs) {
      const wantIncognito = Boolean(record.incognito);
      const originalWindow = windowsById.get(record.windowId);
      const hasOriginalWindow =
        originalWindow !== undefined && Boolean(originalWindow.incognito) === wantIncognito;

      let fallbackWindowId: number | undefined;
      if (focusedWindowId !== undefined) {
        const focusedWin = windowsById.get(focusedWindowId);
        if (focusedWin && Boolean(focusedWin.incognito) === wantIncognito) {
          fallbackWindowId = focusedWindowId;
        }
      }
      if (fallbackWindowId === undefined) {
        const matchingWin = windows.find(
          (win) => win.id !== undefined && Boolean(win.incognito) === wantIncognito
        );
        fallbackWindowId = matchingWin?.id;
      }

      const targetWindowId = hasOriginalWindow ? record.windowId : fallbackWindowId;
      if (targetWindowId === undefined) {
        // Keep record in session history rather than leaking across profiles or dropping it permanently.
        failedRecords.push(record);
        continue;
      }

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
        if (fallbackWindowId !== undefined) {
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
            failedRecords.push(record);
          }
        } else {
          console.warn('[TabEcho] restoreClosedTabs item error:', err);
          failedRecords.push(record);
        }
      }

      if (createdTab?.id !== undefined) {
        markRestoredTab(createdTab.id, record.url);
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

  if (failedRecords.length > 0) {
    await withUndoLock(async () => {
      try {
        const data = await chrome.storage.session.get(SESSION_UNDO_KEY);
        const existing = normalizeUndoBatches(data[SESSION_UNDO_KEY]);
        const target = existing.find((item) => item.id === batchId);

        let nextBatches: UndoBatch[];
        if (target) {
          const existingIds = new Set(target.tabs.map((tab) => tab.id));
          const toReinsert = failedRecords.filter((rec) => !existingIds.has(rec.id));
          nextBatches = existing.map((item) =>
            item.id === batchId ? { ...item, tabs: [...toReinsert, ...item.tabs] } : item
          );
        } else {
          const restoredBatch: UndoBatch = {
            id: batchId,
            createdAt: claimed.createdAt,
            tabs: failedRecords,
          };
          if (claimed.source) {
            restoredBatch.source = claimed.source;
          }
          nextBatches = [...existing, restoredBatch]
            .sort((a, b) => a.createdAt - b.createdAt)
            .slice(-MAX_UNDO_BATCHES);
        }
        await chrome.storage.session.set({ [SESSION_UNDO_KEY]: nextBatches });
      } catch (err) {
        console.warn('[TabEcho] restoreClosedTabs re-insert error:', err);
      }
    });
  }

  await refreshBadge(true);
  return { restoredCount };
}
