import {
  STARTUP_CRASH_GUARD_MS,
  STARTUP_GUARD_MAX_CURRENT_TABS,
  STARTUP_GUARD_MIN_LATEST_TABS,
  computeAutoSnapshotSignature,
  normalizeAutoSnapshots,
  trimAutoSnapshotsToBudget,
} from '../shared/auto-snapshots';
import {
  normalizeGroupTitle,
  normalizeTabGroupColor,
  pruneUnusedSessionGroups,
} from '../shared/sessions';
import { loadSettings } from '../shared/settings';
import {
  AUTO_SNAPSHOT_ALARM,
  LOCAL_AUTO_SNAPSHOTS_KEY,
  MAX_AUTO_SNAPSHOTS_BYTES,
  MAX_TABS_PER_SNAPSHOT,
  MAX_WINDOWS_PER_SNAPSHOT,
  SESSION_STARTUP_AT_KEY,
  type AutoSnapshot,
  type AutoSnapshotReason,
  type AutoSnapshotWindow,
  type CaptureAutoSnapshotResult,
  type DeleteAutoSnapshotResult,
  type SavedSessionGroup,
  type SavedSessionTab,
  type TabEchoSettings,
} from '../shared/types';
import { isOptionsPageUrl, isSavableTabUrl } from '../shared/url-normalizer';
import { invalidatePopupCache } from './cache';

export {
  AUTO_SNAPSHOT_ALARM,
  LOCAL_AUTO_SNAPSHOTS_KEY,
  MAX_AUTO_SNAPSHOTS_BYTES,
  MAX_TABS_PER_SNAPSHOT,
  MAX_WINDOWS_PER_SNAPSHOT,
  SESSION_STARTUP_AT_KEY,
};

let autoSnapshotsQueue: Promise<void> = Promise.resolve();
let pendingStartupWrite: Promise<void> | null = null;
let cachedSnapshots: AutoSnapshot[] | null = null;

export function invalidateAutoSnapshotsCache(): void {
  cachedSnapshots = null;
}

export function withAutoSnapshotsLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = autoSnapshotsQueue.then(fn, fn);
  autoSnapshotsQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return typeof err === 'string' && /quota/i.test(err);
  }
  const maybeErr = err as { name?: unknown; message?: unknown };
  const name = typeof maybeErr.name === 'string' ? maybeErr.name : '';
  const message = typeof maybeErr.message === 'string' ? maybeErr.message : '';
  return name === 'QuotaExceededError' || /quota|QUOTA_BYTES/i.test(message);
}

export async function recordStartupTimestamp(now = Date.now()): Promise<void> {
  if (!chrome.storage?.session?.set) return;
  const writePromise = chrome.storage.session.set({ [SESSION_STARTUP_AT_KEY]: now }).catch(() => {
    // Ignore session storage errors on startup
  });
  pendingStartupWrite = writePromise;
  try {
    await writePromise;
  } finally {
    if (pendingStartupWrite === writePromise) {
      pendingStartupWrite = null;
    }
  }
}

export async function syncAutoSnapshotAlarm(settings: TabEchoSettings): Promise<void> {
  if (!chrome.alarms?.create || !chrome.alarms?.clear || !chrome.alarms?.get) return;

  if (!settings.autoSnapshot.enabled) {
    await chrome.alarms.clear(AUTO_SNAPSHOT_ALARM);
    return;
  }

  const intervalMinutes = settings.autoSnapshot.intervalMinutes;
  const existing = await chrome.alarms.get(AUTO_SNAPSHOT_ALARM);
  if (existing && existing.periodInMinutes === intervalMinutes) {
    return;
  }

  await chrome.alarms.create(AUTO_SNAPSHOT_ALARM, {
    delayInMinutes: intervalMinutes,
    periodInMinutes: intervalMinutes,
  });
}

async function readStoredAutoSnapshots(): Promise<AutoSnapshot[]> {
  if (cachedSnapshots !== null) {
    return cachedSnapshots;
  }
  if (!chrome.storage?.local?.get) return [];
  try {
    const data = await chrome.storage.local.get(LOCAL_AUTO_SNAPSHOTS_KEY);
    const normalized = normalizeAutoSnapshots(data[LOCAL_AUTO_SNAPSHOTS_KEY]);
    cachedSnapshots = normalized;
    return normalized;
  } catch {
    return [];
  }
}

export async function getAutoSnapshots(): Promise<AutoSnapshot[]> {
  return readStoredAutoSnapshots();
}

async function persistAutoSnapshotsWithRetry(
  snapshots: readonly AutoSnapshot[],
  reason: AutoSnapshotReason
): Promise<boolean> {
  let candidate = [...snapshots];

  try {
    await chrome.storage.local.set({ [LOCAL_AUTO_SNAPSHOTS_KEY]: candidate });
    return true;
  } catch (err) {
    if (!isQuotaExceededError(err)) throw err;

    // Stage 1: evict ephemeral popup cache and retry full candidate set
    await invalidatePopupCache();
    try {
      await chrome.storage.local.set({ [LOCAL_AUTO_SNAPSHOTS_KEY]: candidate });
      return true;
    } catch (retryErr) {
      if (!isQuotaExceededError(retryErr)) throw retryErr;

      // Stage 2: drop oldest snapshots one by one down to [newest]
      let lastErr: unknown = retryErr;
      while (candidate.length > 1) {
        candidate = candidate.slice(0, -1);
        try {
          await chrome.storage.local.set({ [LOCAL_AUTO_SNAPSHOTS_KEY]: candidate });
          return true;
        } catch (trimErr) {
          if (!isQuotaExceededError(trimErr)) throw trimErr;
          lastErr = trimErr;
        }
      }

      if (reason === 'auto') {
        console.warn('[TabEcho] Auto-snapshot skipped: storage quota exceeded:', lastErr);
      }
      return false;
    }
  }
}

async function collectNormalWindowSnapshots(snapshotId: string): Promise<{
  windows: AutoSnapshotWindow[];
  totalTabs: number;
}> {
  if (!chrome.windows?.getAll || !chrome.tabs?.query) {
    return { windows: [], totalTabs: 0 };
  }

  let rawWindows: chrome.windows.Window[];
  try {
    rawWindows = await chrome.windows.getAll({ populate: false, windowTypes: ['normal'] });
  } catch {
    return { windows: [], totalTabs: 0 };
  }

  const normalWindows = rawWindows
    .filter(
      (win): win is chrome.windows.Window & { id: number } =>
        win.incognito !== true && typeof win.id === 'number' && Number.isFinite(win.id)
    )
    .sort((a, b) => a.id - b.id);

  if (normalWindows.length === 0) {
    return { windows: [], totalTabs: 0 };
  }

  const noneGroupId = chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1;
  let allChromeGroups: chrome.tabGroups.TabGroup[] = [];
  if (chrome.tabGroups?.query) {
    try {
      allChromeGroups = await chrome.tabGroups.query({});
    } catch {
      allChromeGroups = [];
    }
  }

  const chromeGroupByWinAndId = new Map<string, chrome.tabGroups.TabGroup>();
  for (const group of allChromeGroups) {
    if (typeof group.windowId === 'number' && typeof group.id === 'number') {
      chromeGroupByWinAndId.set(`${group.windowId}:${group.id}`, group);
    }
  }

  const windows: AutoSnapshotWindow[] = [];
  let totalTabs = 0;

  for (const win of normalWindows) {
    if (windows.length >= MAX_WINDOWS_PER_SNAPSHOT || totalTabs >= MAX_TABS_PER_SNAPSHOT) break;

    let rawTabs: chrome.tabs.Tab[];
    try {
      rawTabs = await chrome.tabs.query({ windowId: win.id });
    } catch {
      continue;
    }

    const sortedTabs = [...rawTabs]
      .filter((tab) => tab.incognito !== true)
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

    const windowIndex = windows.length;
    const savedTabs: SavedSessionTab[] = [];
    const savedGroups: SavedSessionGroup[] = [];
    const groupKeyByChromeId = new Map<number, string>();

    for (const tab of sortedTabs) {
      if (totalTabs + savedTabs.length >= MAX_TABS_PER_SNAPSHOT) break;

      const rawUrl = tab.url || tab.pendingUrl || '';
      const url = rawUrl.trim();
      if (!url || !isSavableTabUrl(url) || isOptionsPageUrl(url)) {
        continue;
      }

      const pinned = Boolean(tab.pinned);
      const entry: SavedSessionTab = {
        id: `${snapshotId}:w${windowIndex}:${savedTabs.length}`,
        url,
        pinned,
      };
      const title = tab.title?.trim();
      if (title) {
        entry.title = title;
      }

      if (!pinned && typeof tab.groupId === 'number' && tab.groupId > noneGroupId) {
        let groupKey = groupKeyByChromeId.get(tab.groupId);
        if (!groupKey) {
          const chromeGroup = chromeGroupByWinAndId.get(`${win.id}:${tab.groupId}`);
          if (chromeGroup) {
            groupKey = `${snapshotId}:w${windowIndex}:g${savedGroups.length}`;
            const savedGroup: SavedSessionGroup = {
              id: groupKey,
              color: normalizeTabGroupColor(chromeGroup.color),
              collapsed: Boolean(chromeGroup.collapsed),
            };
            const groupTitle = normalizeGroupTitle(chromeGroup.title);
            if (groupTitle) {
              savedGroup.title = groupTitle;
            }
            savedGroups.push(savedGroup);
            groupKeyByChromeId.set(tab.groupId, groupKey);
          }
        }
        if (groupKey) {
          entry.groupKey = groupKey;
        }
      }

      savedTabs.push(entry);
    }

    if (savedTabs.length === 0) continue;

    const groups = pruneUnusedSessionGroups(savedTabs, savedGroups);
    windows.push({
      tabs: savedTabs,
      ...(groups ? { groups } : {}),
    });
    totalTabs += savedTabs.length;
  }

  return { windows, totalTabs };
}

async function shouldSkipForStartupGuard(
  currentTabCount: number,
  latestSnapshot: AutoSnapshot | undefined,
  now: number
): Promise<boolean> {
  if (pendingStartupWrite) {
    await pendingStartupWrite;
  }
  if (!latestSnapshot || latestSnapshot.tabCount < STARTUP_GUARD_MIN_LATEST_TABS) {
    return false;
  }
  if (currentTabCount > STARTUP_GUARD_MAX_CURRENT_TABS) {
    return false;
  }
  if (!chrome.storage?.session?.get) {
    return false;
  }
  try {
    const data = await chrome.storage.session.get(SESSION_STARTUP_AT_KEY);
    const startupAt = data[SESSION_STARTUP_AT_KEY];
    if (typeof startupAt !== 'number' || !Number.isFinite(startupAt)) {
      return false;
    }
    const elapsed = now - startupAt;
    return elapsed >= 0 && elapsed < STARTUP_CRASH_GUARD_MS;
  } catch {
    return false;
  }
}

export async function captureAutoSnapshot(options: {
  reason: AutoSnapshotReason;
  now?: number;
  bypassStartupGuard?: boolean;
}): Promise<CaptureAutoSnapshotResult> {
  const { reason, bypassStartupGuard = false } = options;

  return withAutoSnapshotsLock(async () => {
    const now = options.now ?? Date.now();
    const settings = await loadSettings();

    if (reason === 'auto' && !settings.autoSnapshot.enabled) {
      await chrome.alarms?.clear?.(AUTO_SNAPSHOT_ALARM);
      return { status: 'skipped_disabled' };
    }

    const snapshotId = `snap-${now}-${Math.random().toString(36).slice(2, 8)}`;
    const { windows, totalTabs } = await collectNormalWindowSnapshots(snapshotId);
    if (totalTabs === 0) {
      return { status: 'empty' };
    }

    const existing = await readStoredAutoSnapshots();
    const latest = existing[0];

    if (
      reason === 'auto' &&
      !bypassStartupGuard &&
      (await shouldSkipForStartupGuard(totalTabs, latest, now))
    ) {
      return { status: 'skipped_startup_guard' };
    }

    const signature = computeAutoSnapshotSignature(windows);
    const effectiveCreatedAt = latest ? Math.max(now, latest.createdAt) : now;

    if (latest && latest.signature === signature) {
      if (reason === 'auto') {
        return { status: 'unchanged', snapshot: latest };
      }

      const refreshed: AutoSnapshot = {
        ...latest,
        createdAt: effectiveCreatedAt,
        reason: 'manual',
        windowCount: windows.length,
        tabCount: totalTabs,
        windows,
      };
      const next = trimAutoSnapshotsToBudget(
        [refreshed, ...existing.slice(1)],
        settings.autoSnapshot.maxSnapshots,
        MAX_AUTO_SNAPSHOTS_BYTES
      );
      const written = await persistAutoSnapshotsWithRetry(next, reason);
      if (!written) {
        return { status: 'quota_error' };
      }
      invalidateAutoSnapshotsCache();
      return { status: 'refreshed', snapshot: refreshed };
    }

    const snapshot: AutoSnapshot = {
      id: snapshotId,
      createdAt: effectiveCreatedAt,
      reason,
      signature,
      windowCount: windows.length,
      tabCount: totalTabs,
      windows,
    };

    const next = trimAutoSnapshotsToBudget(
      [snapshot, ...existing],
      settings.autoSnapshot.maxSnapshots,
      MAX_AUTO_SNAPSHOTS_BYTES
    );

    const written = await persistAutoSnapshotsWithRetry(next, reason);
    if (!written) {
      return { status: 'quota_error' };
    }
    invalidateAutoSnapshotsCache();

    return { status: 'saved', snapshot };
  });
}

export async function deleteAutoSnapshot(snapshotId: string): Promise<DeleteAutoSnapshotResult> {
  return withAutoSnapshotsLock(async () => {
    const existing = await readStoredAutoSnapshots();
    let deleted: AutoSnapshot | undefined;
    const next: AutoSnapshot[] = [];

    for (const snapshot of existing) {
      if (snapshot.id === snapshotId) {
        deleted = snapshot;
      } else {
        next.push(snapshot);
      }
    }

    if (!deleted) return {};
    await chrome.storage.local.set({ [LOCAL_AUTO_SNAPSHOTS_KEY]: next });
    invalidateAutoSnapshotsCache();
    return { deleted };
  });
}

export async function reinsertAutoSnapshot(
  rawSnapshot: AutoSnapshot
): Promise<AutoSnapshot | null> {
  const [normalized] = normalizeAutoSnapshots([rawSnapshot]);
  if (!normalized) return null;

  return withAutoSnapshotsLock(async () => {
    const [settings, existing] = await Promise.all([loadSettings(), readStoredAutoSnapshots()]);
    const alreadyPresent = existing.find((item) => item.id === normalized.id);
    if (alreadyPresent) {
      return alreadyPresent;
    }

    const next = trimAutoSnapshotsToBudget(
      [normalized, ...existing],
      settings.autoSnapshot.maxSnapshots,
      MAX_AUTO_SNAPSHOTS_BYTES
    );
    if (!next.some((item) => item.id === normalized.id)) {
      return null;
    }
    try {
      await chrome.storage.local.set({ [LOCAL_AUTO_SNAPSHOTS_KEY]: next });
    } catch (err) {
      if (!isQuotaExceededError(err)) throw err;
      await invalidatePopupCache();
      await chrome.storage.local.set({ [LOCAL_AUTO_SNAPSHOTS_KEY]: next });
    }
    invalidateAutoSnapshotsCache();
    return normalized;
  });
}

export async function clearAutoSnapshots(): Promise<void> {
  await withAutoSnapshotsLock(async () => {
    if (!chrome.storage?.local?.remove) return;
    await chrome.storage.local.remove(LOCAL_AUTO_SNAPSHOTS_KEY);
    invalidateAutoSnapshotsCache();
  });
}
