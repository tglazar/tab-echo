import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  AUTO_SNAPSHOT_ALARM,
  LOCAL_AUTO_SNAPSHOTS_KEY,
  MAX_AUTO_SNAPSHOTS_BYTES,
  MAX_TABS_PER_SNAPSHOT,
  MAX_WINDOWS_PER_SNAPSHOT,
  SESSION_STARTUP_AT_KEY,
  captureAutoSnapshot,
  clearAutoSnapshots,
  deleteAutoSnapshot,
  getAutoSnapshots,
  invalidateAutoSnapshotsCache,
  recordStartupTimestamp,
  reinsertAutoSnapshot,
  syncAutoSnapshotAlarm,
  withAutoSnapshotsLock,
} from '../src/background/auto-snapshots';
import {
  STARTUP_CRASH_GUARD_MS,
  autoSnapshotToSavedSessions,
  autoSnapshotWindowToSavedSession,
  computeAutoSnapshotSignature,
  estimateAutoSnapshotsBytes,
  normalizeAutoSnapshots,
  trimAutoSnapshotsToBudget,
} from '../src/shared/auto-snapshots';
import { getFilteredAutoSnapshots } from '../src/popup/state';
import { DEFAULT_SETTINGS, STORAGE_KEY } from '../src/shared/settings';
import {
  MAX_SESSION_TITLE_LEN,
  POPUP_CACHE_KEY,
  type AutoSnapshot,
  type AutoSnapshotWindow,
  type TabEchoSettings,
} from '../src/shared/types';

interface MockState {
  sync: Record<string, unknown>;
  session: Record<string, unknown>;
  local: Record<string, unknown>;
  windows: chrome.windows.Window[];
  tabs: chrome.tabs.Tab[];
  groups: chrome.tabGroups.TabGroup[];
  alarms: Map<string, chrome.alarms.Alarm>;
}

function makeChromeTab(
  overrides: Partial<chrome.tabs.Tab> & { id: number; url: string }
): chrome.tabs.Tab {
  return {
    windowId: 1,
    index: overrides.id,
    title: `Tab ${overrides.id}`,
    active: false,
    pinned: false,
    audible: false,
    groupId: -1,
    highlighted: false,
    incognito: false,
    selected: false,
    discarded: false,
    autoDiscardable: true,
    frozen: false,
    ...overrides,
  };
}

function setupMockChrome(overrides?: Partial<TabEchoSettings>) {
  const settings: TabEchoSettings = {
    ...structuredClone(DEFAULT_SETTINGS),
    ...overrides,
    autoSnapshot: {
      ...DEFAULT_SETTINGS.autoSnapshot,
      ...overrides?.autoSnapshot,
    },
  };

  const state: MockState = {
    sync: { [STORAGE_KEY]: settings },
    session: {},
    local: {},
    windows: [{ id: 1, focused: true, alwaysOnTop: false, incognito: false, type: 'normal' }],
    tabs: [],
    groups: [],
    alarms: new Map(),
  };

  const mockChrome = {
    runtime: {
      getURL: vi.fn((path: string) => `chrome-extension://test-id/${path}`),
    },
    storage: {
      sync: {
        get: vi.fn(async (key?: string) => (key ? { [key]: state.sync[key] } : { ...state.sync })),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(state.sync, items);
        }),
      },
      session: {
        get: vi.fn(async (key?: string) =>
          key ? { [key]: state.session[key] } : { ...state.session }
        ),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(state.session, items);
        }),
        remove: vi.fn(async (key: string) => {
          delete state.session[key];
        }),
      },
      local: {
        get: vi.fn(async (key?: string) =>
          key ? { [key]: state.local[key] } : { ...state.local }
        ),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(state.local, items);
        }),
        remove: vi.fn(async (key: string) => {
          delete state.local[key];
        }),
      },
    },
    windows: {
      WINDOW_ID_NONE: -1,
      getAll: vi.fn(async (info?: chrome.windows.QueryOptions) =>
        state.windows.filter(
          (win) =>
            !info?.windowTypes || info.windowTypes.includes((win.type ?? 'normal') as 'normal')
        )
      ),
    },
    tabs: {
      query: vi.fn(async (info: chrome.tabs.QueryInfo = {}) =>
        state.tabs.filter((tab) => info.windowId === undefined || tab.windowId === info.windowId)
      ),
    },
    tabGroups: {
      TAB_GROUP_ID_NONE: -1,
      query: vi.fn(async () => state.groups),
    },
    alarms: {
      get: vi.fn(async (name: string) => state.alarms.get(name)),
      create: vi.fn(async (name: string, info: chrome.alarms.AlarmCreateInfo) => {
        state.alarms.set(name, {
          name,
          scheduledTime: Date.now() + (info.delayInMinutes ?? 0) * 60_000,
          periodInMinutes: info.periodInMinutes,
        });
      }),
      clear: vi.fn(async (name: string) => {
        return state.alarms.delete(name);
      }),
    },
  };

  vi.stubGlobal('chrome', mockChrome);
  return { state, mockChrome };
}

function makeSnapshot(id: string, createdAt: number, urlCount = 1, title = 'Tab'): AutoSnapshot {
  const tabs = Array.from({ length: urlCount }, (_, idx) => ({
    id: `${id}:w0:${idx}`,
    url: `https://example.com/${id}/${idx}`,
    title: `${title} ${idx}`,
    pinned: false,
  }));
  const windows: AutoSnapshotWindow[] = [{ tabs }];
  return {
    id,
    createdAt,
    reason: 'auto',
    signature: computeAutoSnapshotSignature(windows),
    windowCount: 1,
    tabCount: tabs.length,
    windows,
  };
}

describe('auto-snapshots shared helpers', () => {
  it('computes deterministic dual 32-bit FNV-1a signatures ignoring titles, active state, ids, and window order', () => {
    const winA: AutoSnapshotWindow = {
      groups: [{ id: 'g-1', title: 'Work', color: 'blue', collapsed: false }],
      tabs: [
        { id: 't-1', url: 'https://a.example/ ', title: 'Title A1', pinned: true },
        { id: 't-2', url: 'https://b.example/', title: 'Title B1', pinned: false, groupKey: 'g-1' },
      ],
    };
    const winB: AutoSnapshotWindow = {
      tabs: [{ id: 't-3', url: 'https://c.example/', title: 'Title C1', pinned: false }],
    };

    const sig1 = computeAutoSnapshotSignature([winA, winB]);
    expect(sig1).toMatch(/^[0-9a-f]{8}:[0-9a-f]{8}$/);

    // Same content with swapped window order, changed titles, and renamed internal group/tab IDs
    const winARenamed: AutoSnapshotWindow = {
      groups: [{ id: 'other-group-id', title: 'Work', color: 'blue', collapsed: false }],
      tabs: [
        { id: 'x-99', url: 'https://a.example/', title: 'Completely different', pinned: true },
        {
          id: 'x-100',
          url: 'https://b.example/',
          title: 'Another title',
          pinned: false,
          groupKey: 'other-group-id',
        },
      ],
    };
    const winBRenamed: AutoSnapshotWindow = {
      tabs: [{ id: 'y-1', url: 'https://c.example/', title: 'Changed', pinned: false }],
    };
    expect(computeAutoSnapshotSignature([winBRenamed, winARenamed])).toBe(sig1);

    // Changing pinned, URL, or group metadata (title/color/collapsed) changes signature
    const sigPinnedChanged = computeAutoSnapshotSignature([
      {
        ...winA,
        tabs: [{ ...winA.tabs[0]!, pinned: false }, { ...winA.tabs[1]! }],
      },
      winB,
    ]);
    expect(sigPinnedChanged).not.toBe(sig1);

    const sigGroupCollapsed = computeAutoSnapshotSignature([
      {
        groups: [{ id: 'g-1', title: 'Work', color: 'blue', collapsed: true }],
        tabs: winA.tabs,
      },
      winB,
    ]);
    expect(sigGroupCollapsed).not.toBe(sig1);

    const sigGroupColor = computeAutoSnapshotSignature([
      {
        groups: [{ id: 'g-1', title: 'Work', color: 'red', collapsed: false }],
        tabs: winA.tabs,
      },
      winB,
    ]);
    expect(sigGroupColor).not.toBe(sig1);

    const sigUrlChanged = computeAutoSnapshotSignature([
      winA,
      { tabs: [{ id: 't-3', url: 'https://d.example/', pinned: false }] },
    ]);
    expect(sigUrlChanged).not.toBe(sig1);
  });

  it('distinguishes merging vs splitting two identical untitled grey groups via window-local ordinal', () => {
    const split: AutoSnapshotWindow = {
      groups: [
        { id: 'g-a', color: 'grey', collapsed: false },
        { id: 'g-b', color: 'grey', collapsed: false },
      ],
      tabs: [
        { id: 't1', url: 'https://a.example/', pinned: false, groupKey: 'g-a' },
        { id: 't2', url: 'https://b.example/', pinned: false, groupKey: 'g-b' },
      ],
    };
    const merged: AutoSnapshotWindow = {
      groups: [{ id: 'g-merged', color: 'grey', collapsed: false }],
      tabs: [
        { id: 't1', url: 'https://a.example/', pinned: false, groupKey: 'g-merged' },
        { id: 't2', url: 'https://b.example/', pinned: false, groupKey: 'g-merged' },
      ],
    };
    expect(computeAutoSnapshotSignature([split])).not.toBe(computeAutoSnapshotSignature([merged]));
  });

  it('defensively normalizes snapshots, strips favIconUrl and unsafe URLs, enforces caps, and recomputes metadata', () => {
    const raw = [
      {
        id: 'snap-old',
        createdAt: 1000,
        reason: 'weird-reason',
        signature: 'stale',
        windowCount: 99,
        tabCount: 99,
        windows: [
          {
            groups: [
              { id: 'g1', title: ' Research\nTabs ', color: 'purple', collapsed: true },
              { id: 'g-unused', title: 'Unused', color: 'red', collapsed: false },
            ],
            tabs: [
              {
                id: 't1',
                url: 'https://example.com/a',
                title: '  Good Tab  ',
                pinned: false,
                groupKey: 'g1',
                favIconUrl: 'data:image/png;base64,SECRET',
              },
              {
                id: 't1', // duplicate tab ID
                url: 'javascript:alert(1)',
                pinned: false,
              },
              {
                id: 't1', // duplicate tab ID with valid URL
                url: 'chrome://quit',
                pinned: false,
              },
              {
                id: 't1', // duplicate tab ID with valid URL
                url: 'https://example.com/b',
                pinned: true,
                groupKey: 'g1', // pinned tab must lose groupKey
              },
            ],
          },
          { tabs: [{ id: 'empty-url', url: 'about:blank', pinned: false }] },
        ],
      },
      {
        id: 'snap-old', // duplicate snapshot ID
        createdAt: 9999,
        reason: 'manual',
        windows: [{ tabs: [{ id: 'x', url: 'https://dup.example/', pinned: false }] }],
      },
      {
        id: 'snap-new',
        createdAt: 2000,
        reason: 'manual',
        windows: [{ tabs: [{ id: 'y', url: 'https://new.example/', pinned: false }] }],
      },
      {
        id: 'snap-empty',
        createdAt: 3000,
        reason: 'auto',
        windows: [{ tabs: [{ id: 'z', url: 'data:text/html,hi', pinned: false }] }],
      },
    ];

    const normalized = normalizeAutoSnapshots(raw);
    expect(normalized).toHaveLength(2);
    expect(normalized.map((s) => s.id)).toEqual(['snap-new', 'snap-old']);

    const oldSnap = normalized[1]!;
    expect(oldSnap.reason).toBe('auto');
    expect(oldSnap.windowCount).toBe(1);
    expect(oldSnap.tabCount).toBe(2);
    expect(oldSnap.windows[0]!.groups).toEqual([
      { id: 'g1', title: 'Research Tabs', color: 'purple', collapsed: true },
    ]);
    expect(oldSnap.windows[0]!.tabs).toEqual([
      {
        id: 't1',
        url: 'https://example.com/a',
        title: 'Good Tab',
        pinned: false,
        groupKey: 'g1',
      },
      {
        id: 'snap-old:w0:3',
        url: 'https://example.com/b',
        pinned: true,
      },
    ]);
    expect(oldSnap.windows[0]!.tabs[0]).not.toHaveProperty('favIconUrl');
    expect(oldSnap.signature).toBe(computeAutoSnapshotSignature(oldSnap.windows));
  });

  it('caps normalized windows at MAX_WINDOWS_PER_SNAPSHOT and total tabs at MAX_TABS_PER_SNAPSHOT', () => {
    const manyWindows = Array.from({ length: MAX_WINDOWS_PER_SNAPSHOT + 5 }, (_, wIdx) => ({
      tabs: Array.from({ length: 25 }, (_, tIdx) => ({
        id: `t-${wIdx}-${tIdx}`,
        url: `https://example.com/w${wIdx}/t${tIdx}`,
        pinned: false,
      })),
    }));

    const [normalized] = normalizeAutoSnapshots([
      { id: 'huge', createdAt: 1000, reason: 'auto', windows: manyWindows },
    ]);
    expect(normalized).toBeDefined();
    expect(normalized!.windowCount).toBeLessThanOrEqual(MAX_WINDOWS_PER_SNAPSHOT);
    expect(normalized!.tabCount).toBe(MAX_TABS_PER_SNAPSHOT);
  });

  it('trims snapshots to maxSnapshots and UTF-8 byte budget while keeping at least 1 newest', () => {
    const multiByteTitle = 'Zażółć gęślą jaźń 🚀';
    const snaps = [
      makeSnapshot('s1', 1000, 3, multiByteTitle),
      makeSnapshot('s2', 2000, 3, multiByteTitle),
      makeSnapshot('s3', 3000, 3, multiByteTitle),
      makeSnapshot('s4', 4000, 3, multiByteTitle),
    ];

    const byCount = trimAutoSnapshotsToBudget(snaps, 2, MAX_AUTO_SNAPSHOTS_BYTES);
    expect(byCount.map((s) => s.id)).toEqual(['s4', 's3']);

    const twoBytes = estimateAutoSnapshotsBytes([snaps[3]!, snaps[2]!]);
    const byBytes = trimAutoSnapshotsToBudget(snaps, 10, twoBytes - 1);
    expect(byBytes.map((s) => s.id)).toEqual(['s4']);

    // Even if the single newest snapshot exceeds maxBytes, keep it
    const keepOne = trimAutoSnapshotsToBudget(snaps, 10, 10);
    expect(keepOne.map((s) => s.id)).toEqual(['s4']);

    expect(trimAutoSnapshotsToBudget([], 10, 100)).toEqual([]);
  });

  it('converts snapshot windows to SavedSession objects cleanly', () => {
    const snapshot: AutoSnapshot = {
      id: 'snap-42',
      createdAt: 5000,
      reason: 'manual',
      signature: '00000001:00000002',
      windowCount: 2,
      tabCount: 2,
      windows: [
        {
          groups: [{ id: 'g0', title: 'Docs', color: 'green', collapsed: false }],
          tabs: [{ id: 't0', url: 'https://docs.example/', pinned: false, groupKey: 'g0' }],
        },
        {
          tabs: [{ id: 't1', url: 'https://news.example/', pinned: true }],
        },
      ],
    };

    const sessions = autoSnapshotToSavedSessions(snapshot, 'Crash backup');
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toEqual({
      id: 'snap-42-w0',
      title: 'Crash backup (1/2)',
      createdAt: 5000,
      updatedAt: 5000,
      tabs: [{ id: 't0', url: 'https://docs.example/', pinned: false, groupKey: 'g0' }],
      groups: [{ id: 'g0', title: 'Docs', color: 'green', collapsed: false }],
    });
    expect(sessions[1]?.title).toBe('Crash backup (2/2)');
    expect(autoSnapshotWindowToSavedSession(snapshot, 99)).toBeNull();

    // Uses windows.length rather than stale windowCount and caps title length including suffix
    const longLabel = 'A'.repeat(MAX_SESSION_TITLE_LEN + 20);
    const staleCountSnap: AutoSnapshot = { ...snapshot, windowCount: 99 };
    const converted = autoSnapshotWindowToSavedSession(staleCountSnap, 0, longLabel);
    expect(converted?.id).toBe('snap-42-w0');
    expect(converted?.title.endsWith(' (1/2)')).toBe(true);
    expect(converted!.title.length).toBeLessThanOrEqual(MAX_SESSION_TITLE_LEN);
  });
});

describe('background auto-snapshots', () => {
  beforeEach(() => {
    vi.useRealTimers();
    invalidateAutoSnapshotsCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('excludes incognito windows/tabs, options page, non-savable URLs, and favIconUrl', async () => {
    const { state } = setupMockChrome({
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
    });
    state.windows = [
      { id: 1, focused: true, alwaysOnTop: false, incognito: false, type: 'normal' },
      { id: 2, focused: false, alwaysOnTop: false, incognito: true, type: 'normal' },
      { id: 3, focused: false, alwaysOnTop: false, incognito: false, type: 'popup' },
    ];
    state.groups = [
      { id: 10, windowId: 1, title: ' Dev ', color: 'blue', collapsed: true, shared: false },
    ];
    state.tabs = [
      makeChromeTab({
        id: 1,
        windowId: 1,
        index: 0,
        url: 'https://github.com/tglazar/tab-echo',
        title: 'TabEcho',
        favIconUrl: 'https://github.com/favicon.ico',
        groupId: 10,
      }),
      makeChromeTab({
        id: 2,
        windowId: 1,
        index: 1,
        url: 'chrome-extension://test-id/options.html',
        title: 'Options',
      }),
      makeChromeTab({
        id: 3,
        windowId: 1,
        index: 2,
        url: 'about:blank',
      }),
      makeChromeTab({
        id: 4,
        windowId: 1,
        index: 3,
        url: 'https://secret-tab-in-normal.example/',
        incognito: true,
      }),
      makeChromeTab({
        id: 5,
        windowId: 2,
        index: 0,
        url: 'https://incognito-window.example/',
        incognito: true,
      }),
      makeChromeTab({
        id: 6,
        windowId: 3,
        index: 0,
        url: 'https://popup-window.example/',
      }),
    ];

    const res = await captureAutoSnapshot({ reason: 'auto', now: 10_000 });
    expect(res.status).toBe('saved');
    expect(res.snapshot?.windowCount).toBe(1);
    expect(res.snapshot?.tabCount).toBe(1);
    const savedTab = res.snapshot?.windows[0]?.tabs[0];
    expect(savedTab?.url).toBe('https://github.com/tglazar/tab-echo');
    expect(savedTab).not.toHaveProperty('favIconUrl');
    expect(res.snapshot?.windows[0]?.groups).toEqual([
      { id: `${res.snapshot!.id}:w0:g0`, title: 'Dev', color: 'blue', collapsed: true },
    ]);
  });

  it('skips auto capture when disabled, returns empty when 0 savable tabs, and handles missing tabGroups API', async () => {
    const { state, mockChrome } = setupMockChrome({
      autoSnapshot: { enabled: false, intervalMinutes: 30, maxSnapshots: 20 },
    });
    state.tabs = [makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://a.example/' })];

    expect(await captureAutoSnapshot({ reason: 'auto' })).toEqual({ status: 'skipped_disabled' });
    expect(mockChrome.alarms.clear).toHaveBeenCalledWith(AUTO_SNAPSHOT_ALARM);

    // Manual capture works even when autoSnapshot.enabled is false, and survives missing tabGroups
    vi.stubGlobal('chrome', { ...mockChrome, tabGroups: undefined });
    const manual = await captureAutoSnapshot({ reason: 'manual', now: 1000 });
    expect(manual.status).toBe('saved');

    state.tabs = [];
    expect(await captureAutoSnapshot({ reason: 'manual', now: 2000 })).toEqual({ status: 'empty' });
  });

  it('deduplicates auto captures without writing storage, while manual refreshes createdAt and reason', async () => {
    const { state, mockChrome } = setupMockChrome({
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
    });
    state.tabs = [
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://a.example/', title: 'First' }),
    ];

    const first = await captureAutoSnapshot({ reason: 'auto', now: 1000 });
    expect(first.status).toBe('saved');
    expect(mockChrome.storage.local.set).toHaveBeenCalledTimes(1);

    // Title change alone produces same signature -> auto skips storage write
    state.tabs[0]!.title = 'Updated Title';
    const second = await captureAutoSnapshot({ reason: 'auto', now: 2000 });
    expect(second.status).toBe('unchanged');
    expect(second.snapshot?.id).toBe(first.snapshot?.id);
    expect(mockChrome.storage.local.set).toHaveBeenCalledTimes(1);

    // Manual snapshot with identical signature refreshes createdAt, reason, and fresh tab titles on latest entry
    state.tabs[0]!.title = 'Final Loaded Title';
    const third = await captureAutoSnapshot({ reason: 'manual', now: 5000 });
    expect(third.status).toBe('refreshed');
    expect(third.snapshot?.id).toBe(first.snapshot?.id);
    expect(third.snapshot?.createdAt).toBe(5000);
    expect(third.snapshot?.reason).toBe('manual');
    expect(third.snapshot?.windows[0]?.tabs[0]?.title).toBe('Final Loaded Title');
    expect(mockChrome.storage.local.set).toHaveBeenCalledTimes(2);

    const stored = await getAutoSnapshots();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.createdAt).toBe(5000);
    expect(stored[0]?.reason).toBe('manual');
    expect(stored[0]?.windows[0]?.tabs[0]?.title).toBe('Final Loaded Title');
  });

  it('enforces MAX_WINDOWS_PER_SNAPSHOT after skipping empty windows and MAX_TABS_PER_SNAPSHOT during capture', async () => {
    const { state } = setupMockChrome({
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
    });
    // Put 2 empty windows first so they must NOT consume the 30-window cap
    const totalNormalWindows = MAX_WINDOWS_PER_SNAPSHOT + 3;
    state.windows = Array.from({ length: totalNormalWindows }, (_, i) => ({
      id: i + 1,
      focused: i === 0,
      alwaysOnTop: false,
      incognito: false,
      type: 'normal',
    }));
    state.tabs = [
      makeChromeTab({ id: 1001, windowId: 1, index: 0, url: 'about:blank' }),
      makeChromeTab({
        id: 1002,
        windowId: 2,
        index: 0,
        url: 'chrome-extension://test-id/options.html#backup',
      }),
    ];
    for (let winId = 3; winId <= totalNormalWindows; winId += 1) {
      state.tabs.push(
        makeChromeTab({
          id: 2000 + winId,
          windowId: winId,
          index: 0,
          url: `https://win-${winId}.example/`,
        })
      );
    }

    const cappedWindows = await captureAutoSnapshot({ reason: 'manual', now: 1000 });
    expect(cappedWindows.status).toBe('saved');
    expect(cappedWindows.snapshot?.windowCount).toBe(MAX_WINDOWS_PER_SNAPSHOT);
    expect(cappedWindows.snapshot?.windows[0]?.tabs[0]?.url).toBe('https://win-3.example/');

    // Verify MAX_TABS_PER_SNAPSHOT cap in captureAutoSnapshot
    state.windows = [
      { id: 1, focused: true, alwaysOnTop: false, incognito: false, type: 'normal' },
    ];
    state.tabs = Array.from({ length: MAX_TABS_PER_SNAPSHOT + 15 }, (_, idx) =>
      makeChromeTab({
        id: idx + 1,
        windowId: 1,
        index: idx,
        url: `https://tab-${idx}.example/`,
      })
    );
    const cappedTabs = await captureAutoSnapshot({ reason: 'manual', now: 2000 });
    expect(cappedTabs.status).toBe('saved');
    expect(cappedTabs.snapshot?.tabCount).toBe(MAX_TABS_PER_SNAPSHOT);
  });

  it('keeps newly saved snapshots monotonic when system clock rolls back', async () => {
    const { state } = setupMockChrome({
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 5 },
    });
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [
      makeSnapshot('future-1', 50_000, 1),
      makeSnapshot('future-2', 49_000, 1),
      makeSnapshot('future-3', 48_000, 1),
      makeSnapshot('future-4', 47_000, 1),
      makeSnapshot('future-5', 46_000, 1),
    ];
    state.tabs = [
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://clock-rollback.example/' }),
    ];

    const res = await captureAutoSnapshot({ reason: 'auto', now: 10_000 });
    expect(res.status).toBe('saved');
    expect(res.snapshot?.createdAt).toBe(50_000);

    const stored = await getAutoSnapshots();
    expect(stored).toHaveLength(5);
    expect(stored[0]?.id).toBe(res.snapshot?.id);
  });

  it('rotates stored snapshots to maxSnapshots setting', async () => {
    const { state } = setupMockChrome({
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 5 },
    });

    for (let i = 0; i < 7; i += 1) {
      state.tabs = [makeChromeTab({ id: 1, windowId: 1, index: 0, url: `https://s${i}.example/` })];
      const res = await captureAutoSnapshot({ reason: 'auto', now: 1000 + i * 1000 });
      expect(res.status).toBe('saved');
    }

    const stored = await getAutoSnapshots();
    expect(stored).toHaveLength(5);
    expect(stored.map((s) => s.windows[0]?.tabs[0]?.url)).toEqual([
      'https://s6.example/',
      'https://s5.example/',
      'https://s4.example/',
      'https://s3.example/',
      'https://s2.example/',
    ]);
  });

  it('retries QuotaExceededError by evicting popup cache first, then dropping oldest snapshots', async () => {
    const { state, mockChrome } = setupMockChrome({
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
    });
    const oldSnap = makeSnapshot('old-1', 1000, 1);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [oldSnap];
    state.local[POPUP_CACHE_KEY] = { '1': { cachedAt: 1000 } };
    state.tabs = [makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://new.example/' })];

    // Stage 1: succeeds after popup cache eviction
    let callCount = 0;
    mockChrome.storage.local.set.mockImplementation(async (items: Record<string, unknown>) => {
      callCount += 1;
      if (callCount === 1) {
        const err = new Error('QUOTA_BYTES quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      Object.assign(state.local, items);
    });

    const stage1 = await captureAutoSnapshot({ reason: 'auto', now: 2000 });
    expect(stage1.status).toBe('saved');
    expect(mockChrome.storage.local.remove).toHaveBeenCalledWith(POPUP_CACHE_KEY);
    expect(state.local[POPUP_CACHE_KEY]).toBeUndefined();
    expect(await getAutoSnapshots()).toHaveLength(2);

    // Stage 2: fails until trimmed to [newest]
    state.tabs = [makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://newest.example/' })];
    mockChrome.storage.local.set.mockImplementation(async (items: Record<string, unknown>) => {
      const list = items[LOCAL_AUTO_SNAPSHOTS_KEY] as AutoSnapshot[];
      if (list.length > 1) {
        throw new Error('QuotaExceededError: too large');
      }
      Object.assign(state.local, items);
    });

    const stage2 = await captureAutoSnapshot({ reason: 'auto', now: 3000 });
    expect(stage2.status).toBe('saved');
    const afterStage2 = await getAutoSnapshots();
    expect(afterStage2).toHaveLength(1);
    expect(afterStage2[0]?.windows[0]?.tabs[0]?.url).toBe('https://newest.example/');

    // Unrecoverable quota error: auto warns and preserves existing snapshot, manual returns quota_error
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    state.tabs = [makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://fail.example/' })];
    mockChrome.storage.local.set.mockRejectedValue(new Error('QuotaExceededError'));

    expect(await captureAutoSnapshot({ reason: 'auto', now: 4000 })).toEqual({
      status: 'quota_error',
    });
    expect(warnSpy).toHaveBeenCalled();
    expect(await getAutoSnapshots()).toEqual(afterStage2);

    expect(await captureAutoSnapshot({ reason: 'manual', now: 5000 })).toEqual({
      status: 'quota_error',
    });
    warnSpy.mockRestore();
  });

  it('enforces 3-minute startup crash guard on auto captures only', async () => {
    const { state } = setupMockChrome({
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
    });
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [makeSnapshot('prev', 1000, 5)];
    state.tabs = [
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://newtab-replacement.example/' }),
    ];

    const startupAt = 100_000;
    await recordStartupTimestamp(startupAt);
    expect(state.session[SESSION_STARTUP_AT_KEY]).toBe(startupAt);

    // Within 3 minutes with <= 2 tabs and latest >= 5 -> skip
    expect(await captureAutoSnapshot({ reason: 'auto', now: startupAt + 60_000 })).toEqual({
      status: 'skipped_startup_guard',
    });

    // bypassStartupGuard overrides guard
    const bypassed = await captureAutoSnapshot({
      reason: 'auto',
      now: startupAt + 60_000,
      bypassStartupGuard: true,
    });
    expect(bypassed.status).toBe('saved');

    // Reset latest back to 5 tabs to test manual and post-3-min behavior
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [makeSnapshot('prev', 1000, 5)];
    expect(
      (await captureAutoSnapshot({ reason: 'auto', now: startupAt + STARTUP_CRASH_GUARD_MS }))
        .status
    ).toBe('saved');

    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [makeSnapshot('prev', 1000, 5)];
    state.tabs = [
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://manual-guard.example/' }),
    ];
    expect((await captureAutoSnapshot({ reason: 'manual', now: startupAt + 10_000 })).status).toBe(
      'saved'
    );
  });

  it('awaits pendingStartupWrite before deciding on the startup crash guard', async () => {
    const { state, mockChrome } = setupMockChrome({
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
    });
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [makeSnapshot('prev', 1000, 5)];
    state.tabs = [
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://post-crash-empty.example/' }),
    ];

    const startupAt = 200_000;
    let resolveSessionSet!: () => void;
    mockChrome.storage.session.set.mockImplementation(
      (items: Record<string, unknown>) =>
        new Promise<void>((resolve) => {
          resolveSessionSet = () => {
            Object.assign(state.session, items);
            resolve();
          };
        })
    );

    const startupPromise = recordStartupTimestamp(startupAt);
    const capturePromise = captureAutoSnapshot({ reason: 'auto', now: startupAt + 10_000 });
    // Flush microtasks so capture reaches shouldSkipForStartupGuard while startup write is still pending
    await Promise.resolve();
    await Promise.resolve();
    resolveSessionSet();

    const [, captureRes] = await Promise.all([startupPromise, capturePromise]);
    expect(captureRes).toEqual({ status: 'skipped_startup_guard' });
  });

  it('serializes concurrent captures via withAutoSnapshotsLock', async () => {
    const { state } = setupMockChrome({
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
    });
    state.tabs = [makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://same.example/' })];

    const [a, b] = await Promise.all([
      captureAutoSnapshot({ reason: 'auto', now: 1000 }),
      captureAutoSnapshot({ reason: 'auto', now: 1001 }),
    ]);

    expect([a.status, b.status].sort()).toEqual(['saved', 'unchanged']);
    expect(await getAutoSnapshots()).toHaveLength(1);

    const order: string[] = [];
    await Promise.all([
      withAutoSnapshotsLock(async () => {
        order.push('1-start');
        await Promise.resolve();
        order.push('1-end');
      }),
      withAutoSnapshotsLock(async () => {
        order.push('2-start');
        order.push('2-end');
      }),
    ]);
    expect(order).toEqual(['1-start', '1-end', '2-start', '2-end']);
  });

  it('syncs periodic alarm without overwriting matching period and clears when disabled', async () => {
    const { mockChrome } = setupMockChrome();

    // Missing alarms API is guarded safely
    vi.stubGlobal('chrome', { ...mockChrome, alarms: undefined });
    await expect(
      syncAutoSnapshotAlarm({
        ...DEFAULT_SETTINGS,
        autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
      })
    ).resolves.toBeUndefined();

    vi.stubGlobal('chrome', mockChrome);
    await syncAutoSnapshotAlarm({
      ...DEFAULT_SETTINGS,
      autoSnapshot: { enabled: false, intervalMinutes: 30, maxSnapshots: 20 },
    });
    expect(mockChrome.alarms.clear).toHaveBeenCalledWith(AUTO_SNAPSHOT_ALARM);
    expect(mockChrome.alarms.create).not.toHaveBeenCalled();

    await syncAutoSnapshotAlarm({
      ...DEFAULT_SETTINGS,
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
    });
    expect(mockChrome.alarms.create).toHaveBeenCalledTimes(1);
    expect(mockChrome.alarms.create).toHaveBeenCalledWith(AUTO_SNAPSHOT_ALARM, {
      delayInMinutes: 30,
      periodInMinutes: 30,
    });

    // Calling again with same interval does NOT overwrite existing alarm
    await syncAutoSnapshotAlarm({
      ...DEFAULT_SETTINGS,
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
    });
    expect(mockChrome.alarms.create).toHaveBeenCalledTimes(1);

    // Changing interval recreates alarm
    await syncAutoSnapshotAlarm({
      ...DEFAULT_SETTINGS,
      autoSnapshot: { enabled: true, intervalMinutes: 15, maxSnapshots: 20 },
    });
    expect(mockChrome.alarms.create).toHaveBeenCalledTimes(2);
    expect(mockChrome.alarms.create).toHaveBeenLastCalledWith(AUTO_SNAPSHOT_ALARM, {
      delayInMinutes: 15,
      periodInMinutes: 15,
    });
  });

  it('supports delete, reinsert (idempotent & sorted), and clear operations', async () => {
    const { state } = setupMockChrome({
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
    });
    const s1 = makeSnapshot('s1', 1000);
    const s2 = makeSnapshot('s2', 2000);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [s2, s1];

    expect(await deleteAutoSnapshot('missing')).toEqual({});
    const deleted = await deleteAutoSnapshot('s2');
    expect(deleted.deleted?.id).toBe('s2');
    expect((await getAutoSnapshots()).map((s) => s.id)).toEqual(['s1']);

    const reinserted = await reinsertAutoSnapshot(s2);
    expect(reinserted?.id).toBe('s2');
    expect((await getAutoSnapshots()).map((s) => s.id)).toEqual(['s2', 's1']);

    // Idempotent reinsert
    await reinsertAutoSnapshot(s2);
    expect(await getAutoSnapshots()).toHaveLength(2);

    await clearAutoSnapshots();
    expect(await getAutoSnapshots()).toEqual([]);
  });

  it('caches snapshots in memory until invalidated or mutated', async () => {
    const { state, mockChrome } = setupMockChrome({
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
    });
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [makeSnapshot('c1', 1000)];

    expect((await getAutoSnapshots()).map((s) => s.id)).toEqual(['c1']);
    expect((await getAutoSnapshots()).map((s) => s.id)).toEqual(['c1']);
    expect(mockChrome.storage.local.get).toHaveBeenCalledTimes(1);

    // External storage mutation becomes visible after invalidateAutoSnapshotsCache()
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [makeSnapshot('c2', 2000)];
    expect((await getAutoSnapshots()).map((s) => s.id)).toEqual(['c1']);
    invalidateAutoSnapshotsCache();
    expect((await getAutoSnapshots()).map((s) => s.id)).toEqual(['c2']);
    expect(mockChrome.storage.local.get).toHaveBeenCalledTimes(2);
  });

  it('retries reinsertAutoSnapshot once after evicting popup cache on QuotaExceededError', async () => {
    const { state, mockChrome } = setupMockChrome({
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
    });
    const s1 = makeSnapshot('r1', 1000);
    const s2 = makeSnapshot('r2', 2000);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [s1];
    state.local[POPUP_CACHE_KEY] = { '1': { cachedAt: 1000 } };

    let attempts = 0;
    mockChrome.storage.local.set.mockImplementation(async (items: Record<string, unknown>) => {
      attempts += 1;
      if (attempts === 1) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      Object.assign(state.local, items);
    });

    const reinserted = await reinsertAutoSnapshot(s2);
    expect(reinserted?.id).toBe('r2');
    expect(mockChrome.storage.local.remove).toHaveBeenCalledWith(POPUP_CACHE_KEY);
    expect(state.local[POPUP_CACHE_KEY]).toBeUndefined();
    expect((await getAutoSnapshots()).map((s) => s.id)).toEqual(['r2', 'r1']);

    // If retry also fails with QuotaExceededError, reinsert throws instead of silently succeeding
    mockChrome.storage.local.set.mockRejectedValue(new Error('QuotaExceededError'));
    await expect(reinsertAutoSnapshot(makeSnapshot('r3', 3000))).rejects.toThrow(
      'QuotaExceededError'
    );
  });

  it('preserves normal customName in snapshots, signature, and SavedSession conversion without leaking incognito names', async () => {
    const { state } = setupMockChrome({
      autoSnapshot: { enabled: true, intervalMinutes: 30, maxSnapshots: 20 },
    });
    state.windows = [
      { id: 1, focused: true, alwaysOnTop: false, incognito: false, type: 'normal' },
      { id: 2, focused: false, alwaysOnTop: false, incognito: true, type: 'normal' },
    ];
    state.tabs = [
      makeChromeTab({ id: 10, windowId: 1, index: 0, url: 'https://work.example/' }),
      makeChromeTab({
        id: 20,
        windowId: 2,
        index: 0,
        url: 'https://secret.example/',
        incognito: true,
      }),
    ];
    state.session['tabecho_window_names_v1'] = [
      { windowId: 1, name: 'Work Desk', incognito: false, updatedAt: 100 },
      { windowId: 2, name: 'Secret Incognito', incognito: true, updatedAt: 200 },
    ];

    const unnamedWin: AutoSnapshotWindow = {
      tabs: [{ id: 'w:0', url: 'https://work.example/', pinned: false }],
    };
    const namedWin: AutoSnapshotWindow = {
      customName: 'Work Desk',
      tabs: [{ id: 'w:0', url: 'https://work.example/', pinned: false }],
    };
    expect(computeAutoSnapshotSignature([unnamedWin])).not.toBe(
      computeAutoSnapshotSignature([namedWin])
    );

    const capture = await captureAutoSnapshot({ reason: 'manual' });
    expect(capture.status).toBe('saved');
    expect(capture.snapshot?.windows).toHaveLength(1);
    expect(capture.snapshot?.windows[0]?.customName).toBe('Work Desk');
    expect(JSON.stringify(state.local[LOCAL_AUTO_SNAPSHOTS_KEY])).not.toContain('Secret Incognito');

    const normalized = normalizeAutoSnapshots([
      {
        id: 'norm-named',
        createdAt: 1000,
        reason: 'manual',
        windows: [
          {
            customName: '  Deep   Focus  ',
            tabs: [{ id: 'n0', url: 'https://work.example/', pinned: false }],
          },
        ],
      },
    ]);
    expect(normalized[0]?.windows[0]?.customName).toBe('Deep Focus');
    expect(autoSnapshotWindowToSavedSession(normalized[0]!, 0)?.title).toBe('Deep Focus');
    expect(autoSnapshotToSavedSessions(normalized[0]!, 'Explicit Label')[0]?.title).toBe(
      'Explicit Label'
    );

    const filtered = getFilteredAutoSnapshots([normalized[0]!], 'deep focus');
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.windows[0]?.tabs).toHaveLength(1);
    expect(getFilteredAutoSnapshots([normalized[0]!], 'nonexistent window')).toHaveLength(0);
  });
});
