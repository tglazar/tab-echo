import { GROUP_COLORS } from '../shared/domain-grouping';
import { mergeSettings } from '../shared/settings';
import {
  POPUP_CACHE_KEY,
  type PopupStatePayload,
  type TabGroupColor,
  type TabGroupSnapshot,
  type TabSnapshot,
} from '../shared/types';
import { isPlainObject } from '../shared/utils';

const VALID_GROUP_COLORS = new Set<string>(GROUP_COLORS);

function sanitizeTabGroups(
  raw: unknown,
  allowedWindowIds: ReadonlySet<number>
): TabGroupSnapshot[] {
  if (!Array.isArray(raw)) return [];
  const result: TabGroupSnapshot[] = [];
  for (const item of raw) {
    if (
      !isPlainObject(item) ||
      typeof item.id !== 'number' ||
      typeof item.windowId !== 'number' ||
      !allowedWindowIds.has(item.windowId)
    ) {
      continue;
    }
    const color: TabGroupColor =
      typeof item.color === 'string' && VALID_GROUP_COLORS.has(item.color)
        ? (item.color as TabGroupColor)
        : 'grey';
    result.push({
      id: item.id,
      windowId: item.windowId,
      title: typeof item.title === 'string' ? item.title.trim() : '',
      color,
      collapsed: Boolean(item.collapsed),
    });
  }
  return result;
}

export { POPUP_CACHE_KEY };
export const POPUP_CACHE_TTL_MS = 5 * 60 * 1000;
export const MAX_CACHED_WINDOWS = 4;
export const MAX_CACHED_DATA_FAVICON_LEN = 2048;

type CachedPopupPayload = Omit<
  PopupStatePayload,
  | 'undoBatches'
  | 'savedSessions'
  | 'ignoredGroups'
  | 'autoSnapshots'
  | 'windowNames'
  | 'profileWindows'
  | 'profileTabGroups'
  | 'profileWindowNames'
>;

interface CachedPopupEntry {
  cachedAt: number;
  payload: CachedPopupPayload;
}

type PopupCacheMap = Record<string, CachedPopupEntry>;

function isValidPayload(value: unknown): value is CachedPopupPayload {
  if (!isPlainObject(value)) return false;
  return (
    isPlainObject(value.settings) &&
    typeof value.currentWindowId === 'number' &&
    (value.activeTabId === null || typeof value.activeTabId === 'number') &&
    Array.isArray(value.groups) &&
    Array.isArray(value.allTabs) &&
    typeof value.totalDuplicateCount === 'number' &&
    typeof value.allWindowsDuplicateCount === 'number'
  );
}

function toCacheMap(raw: unknown): PopupCacheMap {
  if (!isPlainObject(raw)) return {};
  const map: PopupCacheMap = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (
      isPlainObject(entry) &&
      typeof entry.cachedAt === 'number' &&
      Number.isFinite(entry.cachedAt) &&
      isValidPayload(entry.payload)
    ) {
      map[key] = {
        cachedAt: entry.cachedAt,
        payload: entry.payload,
      };
    }
  }
  return map;
}

export function hasIncognitoTabs(payload: PopupStatePayload): boolean {
  if (payload.allTabs.some((tab) => Boolean(tab.incognito))) return true;
  if (payload.groups.some((group) => group.tabs.some((tab) => Boolean(tab.incognito)))) {
    return true;
  }
  return Boolean(payload.ignoredGroups?.some((group) => Boolean(group.incognito)));
}

function sanitizeTabForCache(tab: TabSnapshot): TabSnapshot {
  if (
    tab.favIconUrl &&
    tab.favIconUrl.startsWith('data:') &&
    tab.favIconUrl.length > MAX_CACHED_DATA_FAVICON_LEN
  ) {
    const { favIconUrl: _dropped, ...rest } = tab;
    return rest;
  }
  return tab;
}

function sanitizePayloadForCache(payload: PopupStatePayload): CachedPopupPayload {
  const {
    undoBatches: _ignoredBatches,
    savedSessions: _ignoredSessions,
    ignoredGroups: _ignoredGroups,
    autoSnapshots: _ignoredAutoSnapshots,
    windowNames: _ignoredWindowNames,
    profileWindows: _ignoredProfileWindows,
    profileTabGroups: _ignoredProfileTabGroups,
    profileWindowNames: _ignoredProfileWindowNames,
    ...rest
  } = payload;
  const allowedWindowIds = new Set(rest.allTabs.map((tab) => tab.windowId));
  return {
    ...rest,
    allTabs: rest.allTabs.map(sanitizeTabForCache),
    groups: rest.groups.map((group) => ({
      ...group,
      tabs: group.tabs.map(sanitizeTabForCache),
    })),
    tabGroups: sanitizeTabGroups(rest.tabGroups, allowedWindowIds),
  };
}

export function readValidCachedPayload(
  raw: unknown,
  windowId: number,
  now = Date.now()
): PopupStatePayload | null {
  const map = toCacheMap(raw);
  const entry = map[String(windowId)];
  if (!entry) return null;
  if (now - entry.cachedAt > POPUP_CACHE_TTL_MS || entry.cachedAt > now + 60_000) {
    return null;
  }
  const allowedWindowIds = new Set(entry.payload.allTabs.map((tab) => tab.windowId));
  return {
    ...entry.payload,
    settings: mergeSettings(entry.payload.settings),
    tabGroups: sanitizeTabGroups(entry.payload.tabGroups, allowedWindowIds),
    undoBatches: undefined,
    savedSessions: undefined,
    ignoredGroups: undefined,
    autoSnapshots: undefined,
    windowNames: undefined,
    profileWindows: undefined,
    profileTabGroups: undefined,
    profileWindowNames: undefined,
  };
}

export function buildNextCacheMap(
  raw: unknown,
  windowId: number,
  payload: PopupStatePayload,
  now = Date.now()
): PopupCacheMap {
  const map = toCacheMap(raw);
  if (hasIncognitoTabs(payload)) {
    delete map[String(windowId)];
    return map;
  }

  map[String(windowId)] = {
    cachedAt: now,
    payload: sanitizePayloadForCache(payload),
  };

  const entries = Object.entries(map).sort((a, b) => b[1].cachedAt - a[1].cachedAt);
  const trimmed: PopupCacheMap = {};
  for (const [key, entry] of entries.slice(0, MAX_CACHED_WINDOWS)) {
    trimmed[key] = entry;
  }
  return trimmed;
}

export async function loadCachedPopupState(windowId: number): Promise<PopupStatePayload | null> {
  if (!chrome.storage?.local?.get) return null;
  try {
    const data = await chrome.storage.local.get(POPUP_CACHE_KEY);
    return readValidCachedPayload(data[POPUP_CACHE_KEY], windowId);
  } catch {
    return null;
  }
}

export async function saveCachedPopupState(
  windowId: number,
  payload: PopupStatePayload
): Promise<void> {
  if (!chrome.storage?.local?.get || !chrome.storage?.local?.set) return;
  try {
    const existing = await chrome.storage.local.get(POPUP_CACHE_KEY);
    const next = buildNextCacheMap(existing[POPUP_CACHE_KEY], windowId, payload);
    await chrome.storage.local.set({ [POPUP_CACHE_KEY]: next });
  } catch {
    // Ignore storage quota or restriction errors for ephemeral cache
  }
}
