import { resolveLocale } from '../shared/i18n';
import { loadSettings } from '../shared/settings';
import { planGroupTabSort, planWindowTabSort } from '../shared/tab-sort';
import {
  MAX_SORT_UNDO_ENTRIES,
  SESSION_SORT_UNDO_KEY,
  type SortTabsResult,
  type TabGroupSnapshot,
  type TabSortBy,
  type TabSortDirection,
  type UndoSortTabsResult,
} from '../shared/types';
import { isPlainObject } from '../shared/utils';
import { refreshBadge } from './badge';
import { invalidatePopupCache } from './cache';
import { queryTabSnapshots } from './snapshots';

export { SESSION_SORT_UNDO_KEY };

export interface SortUndoTabEntry {
  tabId: number;
  groupId: number;
}

export interface SortUndoRecord {
  id: string;
  windowId: number;
  groupId?: number;
  incognito: boolean;
  createdAt: number;
  entries: SortUndoTabEntry[];
}

let sortUndoQueue: Promise<void> = Promise.resolve();

function withSortUndoLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = sortUndoQueue.then(fn, fn);
  sortUndoQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function normalizeSortUndoRecords(raw: unknown): SortUndoRecord[] {
  if (!Array.isArray(raw)) return [];
  const records: SortUndoRecord[] = [];
  for (const item of raw) {
    if (
      !isPlainObject(item) ||
      typeof item.id !== 'string' ||
      !item.id ||
      typeof item.windowId !== 'number' ||
      !Number.isInteger(item.windowId) ||
      !Array.isArray(item.entries)
    ) {
      continue;
    }

    const entries: SortUndoTabEntry[] = [];
    for (const rec of item.entries) {
      if (
        isPlainObject(rec) &&
        typeof rec.tabId === 'number' &&
        Number.isInteger(rec.tabId) &&
        typeof rec.groupId === 'number' &&
        Number.isInteger(rec.groupId)
      ) {
        entries.push({ tabId: rec.tabId, groupId: rec.groupId });
      }
    }
    if (entries.length === 0) continue;

    records.push({
      id: item.id,
      windowId: item.windowId,
      ...(typeof item.groupId === 'number' && Number.isInteger(item.groupId)
        ? { groupId: item.groupId }
        : {}),
      incognito: Boolean(item.incognito),
      createdAt:
        typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : 0,
      entries,
    });
  }
  return records.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_SORT_UNDO_ENTRIES);
}

async function saveSortUndoRecord(record: SortUndoRecord): Promise<void> {
  if (!chrome.storage?.session?.get || !chrome.storage?.session?.set) return;
  await withSortUndoLock(async () => {
    const data = await chrome.storage.session.get(SESSION_SORT_UNDO_KEY);
    const existing = normalizeSortUndoRecords(data[SESSION_SORT_UNDO_KEY]);
    const next = [record, ...existing].slice(0, MAX_SORT_UNDO_ENTRIES);
    await chrome.storage.session.set({ [SESSION_SORT_UNDO_KEY]: next });
  });
}

async function popSortUndoRecord(
  undoId: string,
  includeIncognito: boolean
): Promise<SortUndoRecord | null> {
  if (!chrome.storage?.session?.get || !chrome.storage?.session?.set) return null;
  return withSortUndoLock(async () => {
    const data = await chrome.storage.session.get(SESSION_SORT_UNDO_KEY);
    const existing = normalizeSortUndoRecords(data[SESSION_SORT_UNDO_KEY]);
    const match = existing.find(
      (rec) => rec.id === undoId && Boolean(rec.incognito) === includeIncognito
    );
    if (!match) return null;
    const next = existing.filter((rec) => rec.id !== undoId);
    await chrome.storage.session.set({ [SESSION_SORT_UNDO_KEY]: next });
    return match;
  });
}

export async function clearSortUndoForWindow(windowId: number): Promise<void> {
  if (!chrome.storage?.session?.get || !chrome.storage?.session?.set) return;
  await withSortUndoLock(async () => {
    try {
      const data = await chrome.storage.session.get(SESSION_SORT_UNDO_KEY);
      const existing = normalizeSortUndoRecords(data[SESSION_SORT_UNDO_KEY]);
      const next = existing.filter((rec) => rec.windowId !== windowId);
      if (next.length === existing.length) return;
      await chrome.storage.session.set({ [SESSION_SORT_UNDO_KEY]: next });
    } catch {
      // Ignore cleanup errors on window close
    }
  });
}

async function queryWindowTabGroups(windowId: number): Promise<TabGroupSnapshot[]> {
  if (!chrome.tabGroups?.query) return [];
  try {
    const raw = await chrome.tabGroups.query({ windowId });
    return raw.map((g) => ({
      id: g.id,
      windowId: g.windowId,
      title: g.title ?? '',
      color: g.color,
      collapsed: Boolean(g.collapsed),
    }));
  } catch {
    return [];
  }
}

async function moveTabsSequentially(
  tabIds: readonly number[],
  startIndex: number
): Promise<number> {
  let moved = 0;
  for (const tabId of tabIds) {
    try {
      await chrome.tabs.move(tabId, { index: startIndex + moved });
      moved += 1;
    } catch {
      // Ignore tabs closed mid-sort
    }
  }
  return moved;
}

async function moveGroupBlock(
  groupId: number,
  tabIds: readonly number[],
  targetIndex: number,
  windowId: number
): Promise<{ moved: number; occupied: number }> {
  if (tabIds.length === 0) return { moved: 0, occupied: 0 };
  let movedGroup = false;
  if (chrome.tabGroups?.move) {
    try {
      await chrome.tabGroups.move(groupId, { index: targetIndex });
      movedGroup = true;
    } catch {
      movedGroup = false;
    }
  }

  let moved = 0;
  if (movedGroup) {
    moved = await moveTabsSequentially(tabIds, targetIndex);
  } else {
    moved = await moveTabsSequentially(tabIds, targetIndex);
    if (chrome.tabs?.group && moved > 0) {
      try {
        await chrome.tabs.group({
          tabIds: tabIds as [number, ...number[]],
          groupId,
        });
      } catch {
        // Proceed even if re-grouping fails
      }
    }
  }

  const liveInGroup = (await queryTabSnapshots({ windowId })).filter(
    (tab) => !tab.pinned && tab.groupId === groupId
  ).length;
  return { moved, occupied: liveInGroup > 0 ? liveInGroup : moved };
}

export async function sortTabs(params: {
  windowId: number;
  groupId?: number;
  sortBy: TabSortBy;
  direction?: TabSortDirection;
}): Promise<SortTabsResult> {
  if (!chrome.tabs?.move) {
    return { movedCount: 0 };
  }

  const windowTabs = (await queryTabSnapshots({ windowId: params.windowId })).sort(
    (a, b) => a.index - b.index
  );
  if (windowTabs.length <= 1) {
    return { movedCount: 0, alreadySorted: true };
  }

  const incognito = windowTabs.some((tab) => tab.incognito === true);
  const settings = await loadSettings();
  const locale = resolveLocale(settings.language);
  const now = Date.now();
  const undoId = `sort-${now}-${Math.random().toString(36).slice(2, 8)}`;

  if (params.groupId !== undefined) {
    const plan = planGroupTabSort(windowTabs, params.groupId, {
      sortBy: params.sortBy,
      direction: params.direction,
      locale,
    });
    if (!plan.changed) {
      return { movedCount: 0, alreadySorted: true };
    }

    const preSortEntries: SortUndoTabEntry[] = windowTabs
      .filter((tab) => !tab.pinned && tab.groupId === params.groupId)
      .map((tab) => ({ tabId: tab.id, groupId: tab.groupId }));

    await saveSortUndoRecord({
      id: undoId,
      windowId: params.windowId,
      groupId: params.groupId,
      incognito,
      createdAt: now,
      entries: preSortEntries,
    });

    const movedCount = await moveTabsSequentially(plan.orderedTabIds, plan.baseIndex);
    await invalidatePopupCache();
    await refreshBadge(true);
    return { movedCount, undoId };
  }

  const groupSnapshots = await queryWindowTabGroups(params.windowId);
  const plan = planWindowTabSort(windowTabs, groupSnapshots, {
    sortBy: params.sortBy,
    direction: params.direction,
    locale,
  });
  if (!plan.changed) {
    return { movedCount: 0, alreadySorted: true };
  }

  const preSortEntries: SortUndoTabEntry[] = windowTabs
    .filter((tab) => !tab.pinned)
    .map((tab) => ({ tabId: tab.id, groupId: tab.groupId }));

  await saveSortUndoRecord({
    id: undoId,
    windowId: params.windowId,
    incognito,
    createdAt: now,
    entries: preSortEntries,
  });

  let cursor = plan.baseIndex;
  let movedCount = 0;
  for (const group of plan.groups) {
    const res = await moveGroupBlock(group.groupId, group.tabIds, cursor, params.windowId);
    movedCount += res.moved;
    cursor += res.occupied;
  }
  movedCount += await moveTabsSequentially(plan.ungroupedTabIds, cursor);

  await invalidatePopupCache();
  await refreshBadge(true);
  return { movedCount, undoId };
}

export async function undoSortTabs(
  undoId: string,
  includeIncognito: boolean
): Promise<UndoSortTabsResult> {
  if (!chrome.tabs?.move) {
    return { restoredCount: 0 };
  }

  const record = await popSortUndoRecord(undoId, includeIncognito);
  if (!record) {
    return { restoredCount: 0 };
  }

  const currentTabs = (await queryTabSnapshots({ windowId: record.windowId })).sort(
    (a, b) => a.index - b.index
  );
  const currentById = new Map(currentTabs.map((tab) => [tab.id, tab]));

  const surviving = record.entries.filter((entry) => {
    const live = currentById.get(entry.tabId);
    if (!live || live.pinned) return false;
    if (record.groupId !== undefined && live.groupId !== record.groupId) return false;
    return true;
  });
  if (surviving.length === 0) {
    return { restoredCount: 0 };
  }

  let restoredCount = 0;

  if (record.groupId !== undefined) {
    const minIndex = Math.min(...surviving.map((entry) => currentById.get(entry.tabId)!.index));
    restoredCount = await moveTabsSequentially(
      surviving.map((entry) => entry.tabId),
      minIndex
    );
  } else {
    let cursor = currentTabs.filter((tab) => tab.pinned).length;
    let i = 0;
    while (i < surviving.length) {
      const current = surviving[i]!;
      if (current.groupId > -1) {
        const runIds: number[] = [];
        while (i < surviving.length && surviving[i]!.groupId === current.groupId) {
          runIds.push(surviving[i]!.tabId);
          i += 1;
        }
        const res = await moveGroupBlock(current.groupId, runIds, cursor, record.windowId);
        restoredCount += res.moved;
        cursor += res.occupied;
      } else {
        try {
          const movedTab = (await chrome.tabs.move(current.tabId, {
            index: cursor,
          })) as chrome.tabs.Tab | undefined;
          const previousGroupId = currentById.get(current.tabId)?.groupId ?? -1;
          const movedGroupId =
            movedTab && typeof movedTab === 'object' && typeof movedTab.groupId === 'number'
              ? movedTab.groupId
              : -1;
          if (chrome.tabs?.ungroup && (previousGroupId > -1 || movedGroupId > -1)) {
            try {
              await chrome.tabs.ungroup(current.tabId);
            } catch {
              // Ignore ungroup errors if tab cannot be ungrouped
            }
          }
          restoredCount += 1;
          cursor += 1;
        } catch {
          // Ignore tabs closed before undo
        }
        i += 1;
      }
    }
  }

  await invalidatePopupCache();
  await refreshBadge(true);
  return { restoredCount };
}
