import {
  normalizeSavedSessionGroups,
  normalizeSessionTitle,
  pruneUnusedSessionGroups,
} from './sessions';
import { normalizeWindowName } from './window-names';
import {
  MAX_AUTO_SNAPSHOTS_LIMIT,
  MAX_SESSION_TITLE_LEN,
  MAX_TABS_PER_SESSION,
  MAX_TABS_PER_SNAPSHOT,
  MAX_WINDOWS_PER_SNAPSHOT,
  type AutoSnapshot,
  type AutoSnapshotWindow,
  type SavedSession,
  type SavedSessionGroup,
  type SavedSessionTab,
} from './types';
import { isSavableTabUrl } from './url-normalizer';
import { isPlainObject } from './utils';

export const STARTUP_CRASH_GUARD_MS = 3 * 60 * 1000;
export const STARTUP_GUARD_MAX_CURRENT_TABS = 2;
export const STARTUP_GUARD_MIN_LATEST_TABS = 5;

const FNV_PRIME_32 = 0x01000193;
const FNV_OFFSET_1 = 0x811c9dc5;
const FNV_OFFSET_2 = 0x050c5d1f;
const utf8Encoder = new TextEncoder();

function computeDualFnv1a32(data: string): string {
  const bytes = utf8Encoder.encode(data);
  let h1 = FNV_OFFSET_1;
  let h2 = FNV_OFFSET_2;

  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i]!;
    h1 = Math.imul(h1 ^ byte, FNV_PRIME_32) >>> 0;
    h2 = Math.imul(h2 ^ byte, FNV_PRIME_32) >>> 0;
  }

  return `${h1.toString(16).padStart(8, '0')}:${h2.toString(16).padStart(8, '0')}`;
}

export function computeAutoSnapshotSignature(windows: readonly AutoSnapshotWindow[]): string {
  const windowSignatures = windows.map((win) => {
    const groupById = new Map<string, SavedSessionGroup>();
    for (const group of win.groups ?? []) {
      groupById.set(group.id, group);
    }

    const groupOrdinalByKey = new Map<string, number>();
    const tabEntries = win.tabs.map((tab) => {
      const pinned = Boolean(tab.pinned);
      let groupMeta: [number, string, string, boolean] | null = null;

      if (!pinned && tab.groupKey) {
        const group = groupById.get(tab.groupKey);
        if (group) {
          let ordinal = groupOrdinalByKey.get(tab.groupKey);
          if (ordinal === undefined) {
            ordinal = groupOrdinalByKey.size;
            groupOrdinalByKey.set(tab.groupKey, ordinal);
          }
          groupMeta = [ordinal, group.title ?? '', group.color, Boolean(group.collapsed)];
        }
      }

      return [tab.url.trim(), pinned, groupMeta];
    });

    const customName = normalizeWindowName(win.customName);
    return customName ? JSON.stringify([customName, tabEntries]) : JSON.stringify(tabEntries);
  });

  windowSignatures.sort();
  return computeDualFnv1a32(windowSignatures.join('\n'));
}

export function normalizeAutoSnapshots(
  raw: unknown,
  maxSnapshots = MAX_AUTO_SNAPSHOTS_LIMIT
): AutoSnapshot[] {
  if (!Array.isArray(raw)) return [];

  const validSnapshots: AutoSnapshot[] = [];
  const seenSnapshotIds = new Set<string>();

  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const rawId = item.id;
    const createdAt = item.createdAt;
    const rawWindows = item.windows;

    if (
      typeof rawId !== 'string' ||
      !rawId.trim() ||
      typeof createdAt !== 'number' ||
      !Number.isFinite(createdAt) ||
      !Array.isArray(rawWindows)
    ) {
      continue;
    }

    const id = rawId.trim();
    if (seenSnapshotIds.has(id)) continue;

    const reason = item.reason === 'manual' ? 'manual' : 'auto';
    const validWindows: AutoSnapshotWindow[] = [];
    const seenTabIds = new Set<string>();
    let totalTabs = 0;

    for (
      let wIdx = 0;
      wIdx < rawWindows.length &&
      validWindows.length < MAX_WINDOWS_PER_SNAPSHOT &&
      totalTabs < MAX_TABS_PER_SNAPSHOT;
      wIdx += 1
    ) {
      const win = rawWindows[wIdx];
      if (!isPlainObject(win) || !Array.isArray(win.tabs)) continue;

      const normalizedGroups = normalizeSavedSessionGroups(win.groups);
      const validGroupIds = new Set(normalizedGroups.map((group) => group.id));
      const validTabs: SavedSessionTab[] = [];

      for (let tIdx = 0; tIdx < win.tabs.length && totalTabs < MAX_TABS_PER_SNAPSHOT; tIdx += 1) {
        const rec = win.tabs[tIdx];
        if (!isPlainObject(rec) || typeof rec.url !== 'string') continue;

        const url = rec.url.trim();
        if (!isSavableTabUrl(url)) continue;

        let tabId =
          typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `${id}:w${wIdx}:${tIdx}`;
        if (seenTabIds.has(tabId)) {
          tabId = `${id}:w${wIdx}:${tIdx}`;
          if (seenTabIds.has(tabId)) continue;
        }
        seenTabIds.add(tabId);

        const pinned = Boolean(rec.pinned);
        const savedTab: SavedSessionTab = {
          id: tabId,
          url,
          pinned,
        };
        if (typeof rec.title === 'string' && rec.title.trim()) {
          savedTab.title = rec.title.trim();
        }
        if (!pinned && typeof rec.groupKey === 'string') {
          const groupKey = rec.groupKey.trim();
          if (groupKey && validGroupIds.has(groupKey)) {
            savedTab.groupKey = groupKey;
          }
        }

        validTabs.push(savedTab);
        totalTabs += 1;
      }

      if (validTabs.length === 0) continue;

      const prunedGroups = pruneUnusedSessionGroups(validTabs, normalizedGroups);
      const customName = normalizeWindowName(win.customName);
      validWindows.push({
        tabs: validTabs,
        ...(prunedGroups ? { groups: prunedGroups } : {}),
        ...(customName ? { customName } : {}),
      });
    }

    if (validWindows.length === 0) continue;

    seenSnapshotIds.add(id);
    validSnapshots.push({
      id,
      createdAt,
      reason,
      signature: computeAutoSnapshotSignature(validWindows),
      windowCount: validWindows.length,
      tabCount: totalTabs,
      windows: validWindows,
    });
  }

  validSnapshots.sort((a, b) => b.createdAt - a.createdAt);
  return validSnapshots.slice(0, Math.max(0, maxSnapshots));
}

export function estimateAutoSnapshotsBytes(snapshots: readonly AutoSnapshot[]): number {
  return utf8Encoder.encode(JSON.stringify(snapshots)).byteLength;
}

export function trimAutoSnapshotsToBudget(
  snapshots: readonly AutoSnapshot[],
  maxSnapshots: number,
  maxBytes: number
): AutoSnapshot[] {
  if (snapshots.length === 0) return [];

  const sorted = [...snapshots].sort((a, b) => b.createdAt - a.createdAt);
  const result = sorted.slice(0, Math.max(1, maxSnapshots));

  while (result.length > 1 && estimateAutoSnapshotsBytes(result) > maxBytes) {
    result.pop();
  }

  return result;
}

export function autoSnapshotWindowToSavedSession(
  snapshot: AutoSnapshot,
  windowIndex: number,
  label?: string
): SavedSession | null {
  if (windowIndex < 0 || windowIndex >= snapshot.windows.length) {
    return null;
  }

  const win = snapshot.windows[windowIndex];
  if (!win || win.tabs.length === 0) {
    return null;
  }

  const windowCount = snapshot.windows.length;
  const baseTitle = label ? normalizeSessionTitle(label) : '';
  let title: string;
  if (baseTitle) {
    if (windowCount > 1) {
      const suffix = ` (${windowIndex + 1}/${windowCount})`;
      const maxBaseLen = Math.max(0, MAX_SESSION_TITLE_LEN - suffix.length);
      const truncatedBase = baseTitle.slice(0, maxBaseLen).trimEnd();
      title = truncatedBase ? `${truncatedBase}${suffix}` : `Window ${windowIndex + 1}`;
    } else {
      title = baseTitle;
    }
  } else {
    title = win.customName || (windowCount > 1 ? `Window ${windowIndex + 1}` : 'Snapshot');
  }

  const groups =
    win.groups && win.groups.length > 0 ? win.groups.map((group) => ({ ...group })) : undefined;

  return {
    id: `${snapshot.id}-w${windowIndex}`,
    title,
    createdAt: snapshot.createdAt,
    updatedAt: snapshot.createdAt,
    tabs: win.tabs.map((tab) => ({ ...tab })),
    ...(groups ? { groups } : {}),
  };
}

export function autoSnapshotToSavedSessions(
  snapshot: AutoSnapshot,
  label?: string
): SavedSession[] {
  const sessions: SavedSession[] = [];
  for (let i = 0; i < snapshot.windows.length; i += 1) {
    const session = autoSnapshotWindowToSavedSession(snapshot, i, label);
    if (session) {
      sessions.push(session);
    }
  }
  return sessions;
}

function appendTitlePartSuffix(baseTitle: string, suffix: string): string {
  const normalized = normalizeSessionTitle(baseTitle);
  const windowSuffixMatch = normalized.match(/\s\(\d+\/\d+\)$/);
  if (windowSuffixMatch) {
    const winSuffix = windowSuffixMatch[0];
    const stem = normalized.slice(0, -winSuffix.length).trimEnd();
    const combinedSuffix = `${winSuffix}${suffix}`;
    const maxStemLen = Math.max(0, MAX_SESSION_TITLE_LEN - combinedSuffix.length);
    const truncatedStem = stem.slice(0, maxStemLen).trimEnd();
    return truncatedStem ? `${truncatedStem}${combinedSuffix}` : combinedSuffix.trim();
  }
  const maxBaseLen = Math.max(0, MAX_SESSION_TITLE_LEN - suffix.length);
  const truncatedBase = normalized.slice(0, maxBaseLen).trimEnd();
  return truncatedBase ? `${truncatedBase}${suffix}` : suffix.trim();
}

export function splitSavedSessionByMaxTabs(session: SavedSession): SavedSession[] {
  if (session.tabs.length <= MAX_TABS_PER_SESSION) {
    return [session];
  }

  const partCount = Math.ceil(session.tabs.length / MAX_TABS_PER_SESSION);
  const parts: SavedSession[] = [];

  for (let i = 0; i < partCount; i += 1) {
    const start = i * MAX_TABS_PER_SESSION;
    const chunkTabs = session.tabs.slice(start, start + MAX_TABS_PER_SESSION);
    const chunkGroups = session.groups
      ? pruneUnusedSessionGroups(chunkTabs, session.groups)
      : undefined;
    const suffix = ` (p${i + 1}/${partCount})`;

    parts.push({
      id: `${session.id}-p${i}`,
      title: appendTitlePartSuffix(session.title, suffix),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      tabs: chunkTabs.map((tab) => ({ ...tab })),
      ...(chunkGroups ? { groups: chunkGroups.map((group) => ({ ...group })) } : {}),
    });
  }

  return parts;
}
