import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  MAX_CACHED_DATA_FAVICON_LEN,
  MAX_CACHED_WINDOWS,
  POPUP_CACHE_KEY,
  POPUP_CACHE_TTL_MS,
  buildNextCacheMap,
  hasIncognitoTabs,
  loadCachedPopupState,
  readValidCachedPayload,
  saveCachedPopupState,
} from '../src/popup/cache';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import type { PopupStatePayload, TabSnapshot } from '../src/shared/types';

function makeTab(overrides: Partial<TabSnapshot> & { id: number; url: string }): TabSnapshot {
  return {
    windowId: 1,
    index: overrides.id,
    title: `Tab ${overrides.id}`,
    active: false,
    pinned: false,
    audible: false,
    groupId: -1,
    ...overrides,
  };
}

function makePayload(windowId: number, overrides?: Partial<PopupStatePayload>): PopupStatePayload {
  return {
    settings: structuredClone(DEFAULT_SETTINGS),
    currentWindowId: windowId,
    activeTabId: 1,
    groups: [],
    totalDuplicateCount: 0,
    allWindowsDuplicateCount: 0,
    allTabs: [],
    undoBatches: [
      {
        id: 'batch-123',
        createdAt: 1_000_000,
        source: 'duplicates',
        tabs: [
          {
            id: 'batch-123:0',
            url: 'https://secret-closed.example/',
            windowId: 1,
            index: 0,
            pinned: false,
            groupId: -1,
          },
        ],
      },
    ],
    savedSessions: [
      {
        id: 'session-1',
        title: 'Saved Research',
        createdAt: 1_000_000,
        updatedAt: 1_000_000,
        tabs: [{ id: 'session-1:0', url: 'https://saved.example/', pinned: false }],
      },
    ],
    autoSnapshots: [
      {
        id: 'snap-1',
        createdAt: 1_000_000,
        reason: 'auto',
        signature: '00000001:00000002',
        windowCount: 1,
        tabCount: 1,
        windows: [
          {
            tabs: [{ id: 'snap-1:w0:0', url: 'https://snapshot.example/', pinned: false }],
          },
        ],
      },
    ],
    ignoredGroups: [
      {
        key: 'w:1|https://ignored.example/',
        displayUrl: 'https://ignored.example/',
        hostname: 'ignored.example',
        createdAt: 1_000_000,
      },
    ],
    windowNames: {
      1: 'Private Window Name',
    },
    profileWindows: [{ id: 1, tabCount: 1 }],
    profileTabGroups: [{ id: 10, windowId: 1, title: 'Work', color: 'blue', collapsed: false }],
    profileWindowNames: {
      1: 'Private Window Name',
    },
    ...overrides,
  };
}

describe('popup zero-latency cache', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stores and reads valid cached payloads while stripping undoBatches, savedSessions, autoSnapshots, ignoredGroups, windowNames, and profile move metadata', () => {
    const now = 1_000_000;
    const map = buildNextCacheMap(undefined, 1, makePayload(1), now);
    expect(map['1']?.payload).not.toHaveProperty('undoBatches');
    expect(map['1']?.payload).not.toHaveProperty('savedSessions');
    expect(map['1']?.payload).not.toHaveProperty('autoSnapshots');
    expect(map['1']?.payload).not.toHaveProperty('ignoredGroups');
    expect(map['1']?.payload).not.toHaveProperty('windowNames');
    expect(map['1']?.payload).not.toHaveProperty('profileWindows');
    expect(map['1']?.payload).not.toHaveProperty('profileTabGroups');
    expect(map['1']?.payload).not.toHaveProperty('profileWindowNames');
    const cached = readValidCachedPayload(map, 1, now + 5_000);

    expect(cached).not.toBeNull();
    expect(cached?.currentWindowId).toBe(1);
    expect(cached?.undoBatches).toBeUndefined();
    expect(cached?.savedSessions).toBeUndefined();
    expect(cached?.autoSnapshots).toBeUndefined();
    expect(cached?.ignoredGroups).toBeUndefined();
    expect(cached?.windowNames).toBeUndefined();
    expect(cached?.profileWindows).toBeUndefined();
    expect(cached?.profileTabGroups).toBeUndefined();
    expect(cached?.profileWindowNames).toBeUndefined();
  });

  it('normalizes partial or legacy settings schemas with mergeSettings', () => {
    const now = 1_000_000;
    const legacyRaw = {
      '1': {
        cachedAt: now,
        payload: {
          settings: { theme: 'dark' },
          currentWindowId: 1,
          activeTabId: null,
          groups: [],
          totalDuplicateCount: 0,
          allWindowsDuplicateCount: 0,
          allTabs: [],
        },
      },
    };
    const cached = readValidCachedPayload(legacyRaw, 1, now + 1000);
    expect(cached).not.toBeNull();
    expect(cached?.settings.theme).toBe('dark');
    expect(cached?.settings.autoDedup).toEqual(DEFAULT_SETTINGS.autoDedup);
    expect(cached?.settings.domainGrouping).toEqual(DEFAULT_SETTINGS.domainGrouping);
  });

  it('returns null for expired, future-skewed, invalid activeTabId, or malformed cache entries', () => {
    const now = 1_000_000;
    const map = buildNextCacheMap(undefined, 1, makePayload(1), now);

    expect(readValidCachedPayload(map, 1, now + POPUP_CACHE_TTL_MS + 1)).toBeNull();
    expect(readValidCachedPayload(map, 1, now - 120_000)).toBeNull();
    expect(readValidCachedPayload(map, 2, now)).toBeNull();
    expect(readValidCachedPayload('corrupted', 1, now)).toBeNull();
    expect(readValidCachedPayload({ '1': { cachedAt: now, payload: {} } }, 1, now)).toBeNull();
    expect(
      readValidCachedPayload(
        {
          '1': {
            cachedAt: now,
            payload: { ...makePayload(1), activeTabId: 'bad' },
          },
        },
        1,
        now
      )
    ).toBeNull();
  });

  it('refuses to cache payloads containing incognito tabs and removes stale entry for that window', () => {
    const now = 1_000_000;
    const initial = buildNextCacheMap(undefined, 1, makePayload(1), now);
    const withIncognito = makePayload(1, {
      allTabs: [makeTab({ id: 9, url: 'https://secret.example/', incognito: true })],
    });

    expect(hasIncognitoTabs(withIncognito)).toBe(true);
    const next = buildNextCacheMap(initial, 1, withIncognito, now + 500);
    expect(readValidCachedPayload(next, 1, now + 500)).toBeNull();

    const withIncognitoIgnored = makePayload(1, {
      ignoredGroups: [
        {
          key: 'w:1|https://secret.example/',
          displayUrl: 'https://secret.example/',
          hostname: 'secret.example',
          createdAt: now,
          incognito: true,
        },
      ],
    });
    expect(hasIncognitoTabs(withIncognitoIgnored)).toBe(true);
    expect(
      readValidCachedPayload(
        buildNextCacheMap(initial, 1, withIncognitoIgnored, now + 600),
        1,
        now + 600
      )
    ).toBeNull();
  });

  it('strips oversized data: favicons while keeping regular URLs and small data URLs', () => {
    const hugeData = `data:image/png;base64,${'A'.repeat(MAX_CACHED_DATA_FAVICON_LEN + 50)}`;
    const smallData = 'data:image/svg+xml,<svg></svg>';
    const httpIcon = 'https://example.com/favicon.ico';
    const tabHuge = makeTab({ id: 1, url: 'https://a.example/', favIconUrl: hugeData });
    const tabSmall = makeTab({ id: 2, url: 'https://b.example/', favIconUrl: smallData });
    const tabHttp = makeTab({ id: 3, url: 'https://c.example/', favIconUrl: httpIcon });

    const payload = makePayload(1, {
      allTabs: [tabHuge, tabSmall, tabHttp],
      groups: [
        {
          key: 'g1',
          displayUrl: 'https://a.example/',
          hostname: 'a.example',
          tabs: [tabHuge],
          keeperId: 1,
          closableIds: [],
          protectedIds: [],
          windowIds: [1],
        },
      ],
    });

    const cached = readValidCachedPayload(buildNextCacheMap(undefined, 1, payload, 1000), 1, 1500);
    expect(cached?.allTabs[0]?.favIconUrl).toBeUndefined();
    expect(cached?.groups[0]?.tabs[0]?.favIconUrl).toBeUndefined();
    expect(cached?.allTabs[1]?.favIconUrl).toBe(smallData);
    expect(cached?.allTabs[2]?.favIconUrl).toBe(httpIcon);
  });

  it('trims cache map to MAX_CACHED_WINDOWS newest windows', () => {
    let raw: unknown = undefined;
    const base = 1_000_000;
    for (let i = 1; i <= MAX_CACHED_WINDOWS + 2; i++) {
      raw = buildNextCacheMap(raw, i, makePayload(i), base + i * 1000);
    }

    const keys = Object.keys(raw as Record<string, unknown>);
    expect(keys).toHaveLength(MAX_CACHED_WINDOWS);
    expect(readValidCachedPayload(raw, 1, base + 10_000)).toBeNull();
    expect(readValidCachedPayload(raw, 2, base + 10_000)).toBeNull();
    expect(readValidCachedPayload(raw, MAX_CACHED_WINDOWS + 2, base + 10_000)).not.toBeNull();
  });

  it('reads and writes chrome.storage.local safely and swallows quota errors', async () => {
    const store: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: store[key] })),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(store, items);
          }),
        },
      },
    });

    await saveCachedPopupState(7, makePayload(7));
    const loaded = await loadCachedPopupState(7);
    expect(loaded?.currentWindowId).toBe(7);
    expect(store[POPUP_CACHE_KEY]).toBeDefined();

    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => {
            throw new Error('QUOTA_BYTES quota exceeded');
          }),
        },
      },
    });

    await expect(saveCachedPopupState(7, makePayload(7))).resolves.toBeUndefined();
  });
});
