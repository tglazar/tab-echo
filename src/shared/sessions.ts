import {
  MAX_GROUP_TITLE_LEN,
  MAX_SAVED_SESSIONS,
  MAX_SESSION_TITLE_LEN,
  MAX_TABS_PER_SESSION,
  type SavedSession,
  type SavedSessionGroup,
  type SavedSessionTab,
  type TabGroupColor,
} from './types';
import { extractHostname, isGroupableHttpUrl, isSavableTabUrl } from './url-normalizer';
import { isPlainObject } from './utils';

export const VALID_TAB_GROUP_COLORS: ReadonlySet<TabGroupColor> = new Set<TabGroupColor>([
  'grey',
  'blue',
  'red',
  'yellow',
  'green',
  'pink',
  'purple',
  'cyan',
  'orange',
]);

export function normalizeTabGroupColor(raw: unknown): TabGroupColor {
  return typeof raw === 'string' && VALID_TAB_GROUP_COLORS.has(raw as TabGroupColor)
    ? (raw as TabGroupColor)
    : 'grey';
}

export function normalizeGroupTitle(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_GROUP_TITLE_LEN);
  return cleaned || undefined;
}

export function normalizeSavedSessionGroups(raw: unknown): SavedSessionGroup[] {
  if (!Array.isArray(raw)) return [];
  const groups: SavedSessionGroup[] = [];
  const seenIds = new Set<string>();

  for (const item of raw) {
    if (!isPlainObject(item) || typeof item.id !== 'string') continue;
    const id = item.id.trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const group: SavedSessionGroup = {
      id,
      color: normalizeTabGroupColor(item.color),
      collapsed: Boolean(item.collapsed),
    };
    const title = normalizeGroupTitle(item.title);
    if (title) {
      group.title = title;
    }
    groups.push(group);
  }

  return groups;
}

export function pruneUnusedSessionGroups(
  tabs: readonly SavedSessionTab[],
  groups: readonly SavedSessionGroup[]
): SavedSessionGroup[] | undefined {
  if (groups.length === 0) return undefined;
  const usedKeys = new Set<string>();
  for (const tab of tabs) {
    if (!tab.pinned && tab.groupKey) {
      usedKeys.add(tab.groupKey);
    }
  }
  const pruned = groups.filter((group) => usedKeys.has(group.id));
  return pruned.length > 0 ? pruned : undefined;
}

export function normalizeSessionTitle(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, MAX_SESSION_TITLE_LEN);
}

export function suggestSessionTitle(
  tabs: readonly { url: string; title?: string }[],
  fallback: string
): string {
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

export function compareSavedSessions(a: SavedSession, b: SavedSession): number {
  const aPinned = Boolean(a.pinned);
  const bPinned = Boolean(b.pinned);
  if (aPinned !== bPinned) return aPinned ? -1 : 1;
  if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
  return a.id.localeCompare(b.id);
}

export interface CapSavedSessionsOptions {
  max?: number;
  priorityIds?: ReadonlySet<string>;
}

export function capSavedSessions(
  sessions: readonly SavedSession[],
  options?: CapSavedSessionsOptions
): SavedSession[] {
  const max = Math.max(0, options?.max ?? MAX_SAVED_SESSIONS);
  if (max === 0 || sessions.length === 0) return [];

  const priorityIds = options?.priorityIds;
  const pinned: SavedSession[] = [];
  const unpinned: SavedSession[] = [];
  for (const session of sessions) {
    if (session.pinned) {
      pinned.push(session);
    } else {
      unpinned.push(session);
    }
  }

  pinned.sort((a, b) => {
    if (priorityIds) {
      const aPriority = priorityIds.has(a.id);
      const bPriority = priorityIds.has(b.id);
      if (aPriority !== bPriority) return aPriority ? -1 : 1;
    }
    return compareSavedSessions(a, b);
  });

  const keptPinned = pinned.slice(0, max);
  const remaining = Math.max(0, max - keptPinned.length);
  unpinned.sort(compareSavedSessions);
  const keptUnpinned = unpinned.slice(0, remaining);

  return [...keptPinned, ...keptUnpinned].sort(compareSavedSessions);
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

    const rawGroups = normalizeSavedSessionGroups(item.groups);
    const validGroupIds = new Set(rawGroups.map((group) => group.id));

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

      const pinned = Boolean(rec.pinned);
      const savedTab: SavedSessionTab = {
        id,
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
      tabs.push(savedTab);
    }

    if (tabs.length === 0) continue;

    const groups = pruneUnusedSessionGroups(tabs, rawGroups);
    const updatedAt =
      typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
        ? item.updatedAt
        : item.createdAt;

    seenSessionIds.add(item.id);
    const pinned = item.pinned === true;
    sessions.push({
      id: item.id,
      title,
      createdAt: item.createdAt,
      updatedAt,
      tabs,
      ...(groups ? { groups } : {}),
      ...(pinned ? { pinned: true } : {}),
    });
  }

  return capSavedSessions(sessions);
}
