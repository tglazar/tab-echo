import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  LOCAL_AUTO_SNAPSHOTS_KEY,
  invalidateAutoSnapshotsCache,
  promoteSnapshotToSavedSession,
  restoreAutoSnapshot,
} from '../src/background/auto-snapshots';
import { resolveNormalTargetWindowId } from '../src/background/restore-tabs';
import { getSavedSessions, LOCAL_SAVED_SESSIONS_KEY } from '../src/background/sessions';
import { isRecentlyRestoredTab } from '../src/background/undo';
import { computeAutoSnapshotSignature } from '../src/shared/auto-snapshots';
import { DEFAULT_SETTINGS, STORAGE_KEY } from '../src/shared/settings';
import {
  MAX_SAVED_SESSIONS,
  MAX_SESSION_TITLE_LEN,
  MAX_TABS_PER_SESSION,
  POPUP_CACHE_KEY,
  type AutoSnapshot,
  type AutoSnapshotWindow,
  type ExtensionMessage,
  type ExtensionResponse,
  type PromoteAutoSnapshotResult,
  type RestoreAutoSnapshotResult,
  type SavedSession,
  type TabEchoSettings,
} from '../src/shared/types';

interface MockState {
  sync: Record<string, unknown>;
  session: Record<string, unknown>;
  local: Record<string, unknown>;
  windows: chrome.windows.Window[];
  openTabs: chrome.tabs.Tab[];
  createdTabs: Array<{
    id: number;
    url: string;
    windowId: number;
    pinned?: boolean;
    active?: boolean;
  }>;
  createdWindows: Array<{ id: number; url?: string; focused?: boolean }>;
  groupCalls: Array<{ tabIds: number[]; windowId?: number }>;
  groupUpdateCalls: Array<{ groupId: number; props: chrome.tabGroups.UpdateProperties }>;
  discardedIds: number[];
  focusedWindows: number[];
  removedWindowIds: number[];
  updatedTabs: Array<{ id: number; props: chrome.tabs.UpdateProperties }>;
  removedTabIds: number[];
  events: string[];
  nextTabId: number;
  nextWindowId: number;
  nextGroupId: number;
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

function makeSnapshot(id: string, windows: AutoSnapshotWindow[], createdAt = 10_000): AutoSnapshot {
  const tabCount = windows.reduce((sum, win) => sum + win.tabs.length, 0);
  return {
    id,
    createdAt,
    reason: 'auto',
    signature: computeAutoSnapshotSignature(windows),
    windowCount: windows.length,
    tabCount,
    windows,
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
    openTabs: [],
    createdTabs: [],
    createdWindows: [],
    groupCalls: [],
    groupUpdateCalls: [],
    discardedIds: [],
    focusedWindows: [],
    removedWindowIds: [],
    updatedTabs: [],
    removedTabIds: [],
    events: [],
    nextTabId: 500,
    nextWindowId: 100,
    nextGroupId: 700,
  };

  let messageListener:
    | ((
        message: ExtensionMessage,
        sender: chrome.runtime.MessageSender,
        sendResponse: (response: ExtensionResponse) => void
      ) => boolean | void)
    | undefined;

  const mockChrome = {
    runtime: {
      getURL: vi.fn((path: string) => `chrome-extension://test-id/${path}`),
      onInstalled: { addListener: vi.fn() },
      onStartup: { addListener: vi.fn() },
      onMessage: {
        addListener: vi.fn((listener) => {
          messageListener = listener;
        }),
      },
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
      onChanged: { addListener: vi.fn() },
    },
    windows: {
      WINDOW_ID_NONE: -1,
      getAll: vi.fn(async () => state.windows),
      getLastFocused: vi.fn(async () => state.windows.find((w) => w.focused) ?? state.windows[0]),
      create: vi.fn(async (opts: chrome.windows.CreateData) => {
        const winId = state.nextWindowId++;
        const tabId = state.nextTabId++;
        const url = typeof opts.url === 'string' ? opts.url : undefined;
        state.createdWindows.push({ id: winId, url, focused: opts.focused });
        state.events.push(`winCreate:${winId}`);
        return {
          id: winId,
          focused: Boolean(opts.focused),
          incognito: false,
          tabs: [{ id: tabId, windowId: winId, url, active: true }],
        };
      }),
      update: vi.fn(async (windowId: number, info: chrome.windows.UpdateInfo) => {
        if (info.focused) state.focusedWindows.push(windowId);
        return { id: windowId };
      }),
      remove: vi.fn(async (windowId: number) => {
        state.removedWindowIds.push(windowId);
      }),
      onFocusChanged: { addListener: vi.fn() },
    },
    tabs: {
      query: vi.fn(async (info?: chrome.tabs.QueryInfo) =>
        state.openTabs.filter(
          (tab) => info?.windowId === undefined || tab.windowId === info.windowId
        )
      ),
      create: vi.fn(async (opts: chrome.tabs.CreateProperties) => {
        const id = state.nextTabId++;
        const entry = {
          id,
          url: opts.url ?? '',
          windowId: opts.windowId ?? 1,
          pinned: opts.pinned,
          active: opts.active,
        };
        state.createdTabs.push(entry);
        state.events.push(`tabCreate:${opts.windowId ?? 1}:${id}`);
        return { id, url: opts.url, windowId: opts.windowId, active: Boolean(opts.active) };
      }),
      update: vi.fn(async (id: number, props: chrome.tabs.UpdateProperties) => {
        state.updatedTabs.push({ id, props });
        return { id };
      }),
      remove: vi.fn(async (ids: number | number[]) => {
        state.removedTabIds.push(...(Array.isArray(ids) ? ids : [ids]));
      }),
      group: vi.fn(async (opts: chrome.tabs.GroupOptions) => {
        const gid = state.nextGroupId++;
        const tabIds = Array.isArray(opts.tabIds)
          ? opts.tabIds
          : opts.tabIds !== undefined
            ? [opts.tabIds]
            : [];
        state.groupCalls.push({ tabIds, windowId: opts.createProperties?.windowId });
        state.events.push(`group:${opts.createProperties?.windowId}:${gid}`);
        return gid;
      }),
      discard: vi.fn(async (tabId: number) => {
        state.discardedIds.push(tabId);
        state.events.push(`discard:${tabId}`);
        return { id: tabId + 10_000, discarded: true };
      }),
      onCreated: { addListener: vi.fn() },
      onUpdated: { addListener: vi.fn() },
      onRemoved: { addListener: vi.fn() },
      onReplaced: { addListener: vi.fn() },
      onActivated: { addListener: vi.fn() },
      onMoved: { addListener: vi.fn() },
      onAttached: { addListener: vi.fn() },
      onDetached: { addListener: vi.fn() },
    },
    tabGroups: {
      TAB_GROUP_ID_NONE: -1,
      query: vi.fn(async () => []),
      update: vi.fn(async (groupId: number, props: chrome.tabGroups.UpdateProperties) => {
        state.groupUpdateCalls.push({ groupId, props });
        state.events.push(`groupUpdate:${groupId}:${props.title ?? ''}`);
        return { id: groupId };
      }),
      onUpdated: { addListener: vi.fn() },
      onRemoved: { addListener: vi.fn() },
    },
    action: {
      setBadgeText: vi.fn(async () => {}),
      setBadgeBackgroundColor: vi.fn(async () => {}),
      setTitle: vi.fn(async () => {}),
      setPopup: vi.fn(async () => {}),
    },
    sidePanel: {
      setPanelBehavior: vi.fn(async () => {}),
      open: vi.fn(async () => {}),
    },
    alarms: {
      get: vi.fn(async () => undefined),
      create: vi.fn(async () => {}),
      clear: vi.fn(async () => true),
      onAlarm: { addListener: vi.fn() },
    },
    contextMenus: {
      removeAll: vi.fn(async () => {}),
      create: vi.fn((_props: chrome.contextMenus.CreateProperties, cb?: () => void) => cb?.()),
      onClicked: { addListener: vi.fn() },
    },
    commands: {
      onCommand: { addListener: vi.fn() },
    },
    i18n: {
      getUILanguage: vi.fn(() => 'en-US'),
    },
  };

  vi.stubGlobal('chrome', mockChrome);
  return {
    state,
    mockChrome,
    sendMessage: (message: ExtensionMessage) =>
      new Promise<ExtensionResponse>((resolve) => {
        if (!messageListener) {
          throw new Error('service-worker messageListener not registered');
        }
        messageListener(message, {} as chrome.runtime.MessageSender, resolve);
      }),
  };
}

describe('auto-snapshots multi-window restore and promote', () => {
  beforeEach(() => {
    invalidateAutoSnapshotsCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('restores a multi-window snapshot into separate windows, recreates tab groups before discard, and respects per-window group isolation', async () => {
    const { state, mockChrome } = setupMockChrome();
    const snapshot = makeSnapshot('snap-multi', [
      {
        groups: [{ id: 'g1', title: 'Work', color: 'blue', collapsed: true }],
        tabs: [
          { id: 't1', url: 'https://w1-a.example/', pinned: false, groupKey: 'g1' },
          { id: 't2', url: 'https://w1-b.example/', pinned: false, groupKey: 'g1' },
        ],
      },
      {
        groups: [{ id: 'g1', title: 'Reading', color: 'green', collapsed: true }],
        tabs: [
          { id: 't3', url: 'https://w2-a.example/', pinned: true },
          { id: 't4', url: 'https://w2-b.example/', pinned: false, groupKey: 'g1' },
        ],
      },
    ]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];
    state.local[POPUP_CACHE_KEY] = { cached: true };

    const res = await restoreAutoSnapshot({
      snapshotId: snapshot.id,
      lazyRestore: true,
    });

    expect(res).toEqual({
      restoredCount: 4,
      skippedCount: 0,
      discardedCount: 2,
      focusedExisting: false,
      windowsCreated: 2,
      lazyRestored: true,
    });
    expect(state.createdWindows).toEqual([
      { id: 100, url: 'https://w1-a.example/', focused: true },
      { id: 101, url: 'https://w2-a.example/', focused: false },
    ]);
    // Window 2 first tab is pinned
    expect(state.updatedTabs).toEqual([{ id: 502, props: { pinned: true } }]);
    // Groups created separately per window, even when both windows reuse groupKey "g1"
    expect(state.groupCalls).toEqual([
      { tabIds: [500, 501], windowId: 100 },
      { tabIds: [503], windowId: 101 },
    ]);
    // Group 1 contains active first tab -> collapsed forced false; Group 2 does not -> collapsed stays true
    expect(state.groupUpdateCalls).toEqual([
      { groupId: 700, props: { color: 'blue', collapsed: false, title: 'Work' } },
      { groupId: 701, props: { color: 'green', collapsed: true, title: 'Reading' } },
    ]);
    // Active first tabs (500 and 502) are NOT discarded; only 501 and 503 are discarded
    expect(state.discardedIds).toEqual([501, 503]);
    // All group updates happen strictly BEFORE the first discard
    const lastGroupUpdateIdx = Math.max(
      ...state.events.map((e, i) => (e.startsWith('groupUpdate:') ? i : -1))
    );
    const firstDiscardIdx = state.events.findIndex((e) => e.startsWith('discard:'));
    expect(lastGroupUpdateIdx).toBeGreaterThanOrEqual(0);
    expect(firstDiscardIdx).toBeGreaterThan(lastGroupUpdateIdx);
    // Replacement IDs returned by discard are guarded against autoDedup
    expect(isRecentlyRestoredTab(10_501, 'https://w1-b.example/', 'exact')).toBe(true);
    expect(isRecentlyRestoredTab(10_503, 'https://w2-b.example/', 'exact')).toBe(true);
    // Popup cache invalidated because restoredCount > 0
    expect(mockChrome.storage.local.remove).toHaveBeenCalledWith(POPUP_CACHE_KEY);
  });

  it('skips already-open tabs and cross-window duplicates inside a snapshot without creating empty windows', async () => {
    const { state } = setupMockChrome({ matchMode: 'ignore-hash' });
    const snapshot = makeSnapshot('snap-dedup', [
      {
        tabs: [{ id: 't1', url: 'https://already-open.example/#1', pinned: false }],
      },
      {
        tabs: [
          { id: 't2', url: 'https://fresh.example/#a', pinned: false },
          { id: 't3', url: 'https://also-open.example/', pinned: false },
        ],
      },
      {
        // Entire window is a duplicate of window 2's fresh.example
        tabs: [{ id: 't4', url: 'https://fresh.example/#b', pinned: false }],
      },
    ]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];
    state.openTabs = [
      makeChromeTab({ id: 10, windowId: 1, url: 'https://already-open.example/#top' }),
      makeChromeTab({ id: 11, windowId: 1, url: 'https://also-open.example/' }),
    ];

    const res = await restoreAutoSnapshot({
      snapshotId: snapshot.id,
      skipAlreadyOpen: true,
    });

    expect(res).toEqual({
      restoredCount: 1,
      skippedCount: 3,
      discardedCount: 0,
      focusedExisting: false,
      windowsCreated: 1,
    });
    expect(state.createdWindows).toEqual([
      { id: 100, url: 'https://fresh.example/#a', focused: true },
    ]);
  });

  it('strictly isolates Incognito tabs when skipAlreadyOpen is enabled', async () => {
    const { state } = setupMockChrome({ scope: 'all-windows' });
    state.windows = [
      { id: 1, focused: true, alwaysOnTop: false, incognito: false, type: 'normal' },
      { id: 2, focused: false, alwaysOnTop: false, incognito: true, type: 'normal' },
    ];
    const snapshot = makeSnapshot('snap-incognito', [
      {
        tabs: [{ id: 't1', url: 'https://secret.example/', pinned: false }],
      },
    ]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];
    state.openTabs = [
      makeChromeTab({ id: 99, windowId: 2, url: 'https://secret.example/', incognito: true }),
    ];

    // Single-tab restore must NOT focus or skip because of the incognito tab
    const singleRes = await restoreAutoSnapshot({
      snapshotId: snapshot.id,
      tabId: 't1',
      target: 'current-window',
      skipAlreadyOpen: true,
    });
    expect(singleRes).toEqual({
      restoredCount: 1,
      skippedCount: 0,
      discardedCount: 0,
      focusedExisting: false,
      windowsCreated: 0,
    });
    expect(state.updatedTabs).toHaveLength(0);
    expect(state.createdTabs).toHaveLength(1);
    expect(state.createdTabs[0]?.url).toBe('https://secret.example/');

    // Multi-window restore must also ignore incognito tabs
    state.createdWindows = [];
    const multiRes = await restoreAutoSnapshot({
      snapshotId: snapshot.id,
      skipAlreadyOpen: true,
    });
    expect(multiRes).toEqual({
      restoredCount: 1,
      skippedCount: 0,
      discardedCount: 0,
      focusedExisting: false,
      windowsCreated: 1,
    });
    expect(state.createdWindows).toHaveLength(1);
  });

  it('activates lazyRestore when combined tab count across multiple windows reaches 40', async () => {
    const { state } = setupMockChrome({ lazyRestoreOnLargeSessions: true });
    const makeWin = (prefix: string, count: number): AutoSnapshotWindow => ({
      tabs: Array.from({ length: count }, (_, i) => ({
        id: `${prefix}-${i}`,
        url: `https://${prefix}-${i}.example/`,
        pinned: false,
      })),
    });

    // 2 windows x 25 tabs = 50 total (>= 40 threshold) -> lazy discard MUST run
    const snap50 = makeSnapshot('snap-50', [makeWin('a', 25), makeWin('b', 25)]);
    // 2 windows x 19 tabs = 38 total (< 40 threshold) -> lazy discard must NOT run
    const snap38 = makeSnapshot('snap-38', [makeWin('c', 19), makeWin('d', 19)], 5000);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snap50, snap38];

    const res38 = await restoreAutoSnapshot({ snapshotId: snap38.id });
    expect(res38.restoredCount).toBe(38);
    expect(res38.discardedCount).toBe(0);
    expect(res38.windowsCreated).toBe(2);

    state.discardedIds = [];
    const res50 = await restoreAutoSnapshot({ snapshotId: snap50.id });
    // 2 windows -> 2 active first tabs kept loaded, 48 discarded
    expect(res50).toEqual({
      restoredCount: 50,
      skippedCount: 0,
      discardedCount: 48,
      focusedExisting: false,
      windowsCreated: 2,
      lazyRestored: true,
    });
    expect(state.discardedIds).toHaveLength(48);
  });

  it('restores a single window (new-window and current-window) and a single tab (with focusedExisting)', async () => {
    const { state } = setupMockChrome();
    const snapshot = makeSnapshot('snap-single', [
      {
        tabs: [
          { id: 'w0-0', url: 'https://win0-a.example/', pinned: false },
          { id: 'w0-1', url: 'https://win0-b.example/', pinned: false },
        ],
      },
      {
        tabs: [{ id: 'w1-0', url: 'https://win1-a.example/', pinned: false }],
      },
    ]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];

    // Single window into new-window
    const newWinRes = await restoreAutoSnapshot({
      snapshotId: snapshot.id,
      windowIndex: 0,
      target: 'new-window',
    });
    expect(newWinRes).toEqual({
      restoredCount: 2,
      skippedCount: 0,
      discardedCount: 0,
      focusedExisting: false,
      windowsCreated: 1,
    });
    expect(state.createdWindows).toEqual([
      { id: 100, url: 'https://win0-a.example/', focused: true },
    ]);

    // Single window into current-window
    state.createdWindows = [];
    state.createdTabs = [];
    const curWinRes = await restoreAutoSnapshot({
      snapshotId: snapshot.id,
      windowIndex: 0,
      target: 'current-window',
    });
    expect(curWinRes).toEqual({
      restoredCount: 2,
      skippedCount: 0,
      discardedCount: 0,
      focusedExisting: false,
      windowsCreated: 0,
    });
    expect(state.createdWindows).toHaveLength(0);
    expect(state.createdTabs.map((t) => ({ windowId: t.windowId, url: t.url }))).toEqual([
      { windowId: 1, url: 'https://win0-a.example/' },
      { windowId: 1, url: 'https://win0-b.example/' },
    ]);

    // Single tab focuses existing normal tab when skipAlreadyOpen is enabled
    state.openTabs = [makeChromeTab({ id: 77, windowId: 1, url: 'https://win1-a.example/' })];
    const focusRes = await restoreAutoSnapshot({
      snapshotId: snapshot.id,
      tabId: 'w1-0',
      target: 'current-window',
      skipAlreadyOpen: true,
    });
    expect(focusRes).toEqual({
      restoredCount: 0,
      skippedCount: 1,
      discardedCount: 0,
      focusedExisting: true,
      windowsCreated: 0,
    });
    expect(state.updatedTabs).toEqual([{ id: 77, props: { active: true } }]);
    expect(state.focusedWindows).toEqual([1]);

    // Error cases
    expect((await restoreAutoSnapshot({ snapshotId: 'missing' })).error).toBe('Snapshot not found');
    expect((await restoreAutoSnapshot({ snapshotId: snapshot.id, windowIndex: 5 })).error).toBe(
      'Window not found in snapshot'
    );
    expect((await restoreAutoSnapshot({ snapshotId: snapshot.id, tabId: 'nope' })).error).toBe(
      'Tab not found in snapshot'
    );
  });

  it('restores a window with >200 tabs (250 tabs) completely without truncating to SavedSession cap', async () => {
    const { state } = setupMockChrome({ lazyRestoreOnLargeSessions: false });
    const tabs250 = Array.from({ length: 250 }, (_, i) => ({
      id: `big-${i}`,
      url: `https://big-${i}.example/`,
      pinned: i === 0,
    }));
    const snapshot = makeSnapshot('snap-250', [{ tabs: tabs250 }]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];

    const res = await restoreAutoSnapshot({
      snapshotId: snapshot.id,
      windowIndex: 0,
      target: 'new-window',
    });

    expect(res).toEqual({
      restoredCount: 250,
      skippedCount: 0,
      discardedCount: 0,
      focusedExisting: false,
      windowsCreated: 1,
    });
    expect(state.createdWindows).toHaveLength(1);
    expect(state.createdTabs).toHaveLength(249);
    expect(state.createdTabs.at(-1)?.url).toBe('https://big-249.example/');
  });

  it('falls back cleanly to blank window when chrome.windows.create fails for first URL', async () => {
    const { state, mockChrome } = setupMockChrome();
    const snapshot = makeSnapshot('snap-fallback', [
      {
        tabs: [
          { id: 'f0', url: 'chrome://extensions', pinned: false },
          { id: 'f1', url: 'https://second.example/', pinned: false },
        ],
      },
    ]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];

    mockChrome.windows.create
      .mockRejectedValueOnce(new Error('Cannot open special URL'))
      .mockResolvedValueOnce({
        id: 222,
        focused: true,
        incognito: false,
        tabs: [{ id: 900, windowId: 222, url: undefined, active: true }],
      });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await restoreAutoSnapshot({ snapshotId: snapshot.id });
      expect(res).toEqual({
        restoredCount: 2,
        skippedCount: 0,
        discardedCount: 0,
        focusedExisting: false,
        windowsCreated: 1,
      });
      expect(state.removedTabIds).toEqual([900]);
      expect(state.createdTabs.map((t) => t.url)).toEqual([
        'chrome://extensions',
        'https://second.example/',
      ]);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('promotes snapshot to SavedSessions preserving groups, pinned, titles, and splitting >200 tab windows cleanly', async () => {
    const { state } = setupMockChrome();
    const tabs250 = Array.from({ length: 250 }, (_, i) => ({
      id: `p-${i}`,
      url: `https://promo-${i}.example/`,
      title: `Promo ${i}`,
      pinned: i === 0,
      ...(i === 5 ? { groupKey: 'g-first' } : {}),
      ...(i === 220 ? { groupKey: 'g-second' } : {}),
    }));
    const snapshot = makeSnapshot('snap-promo', [
      {
        groups: [
          { id: 'g-first', title: 'Part One Group', color: 'cyan', collapsed: true },
          { id: 'g-second', title: 'Part Two Group', color: 'purple', collapsed: false },
        ],
        tabs: tabs250,
      },
    ]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];

    const longTitle = 'Backup '.repeat(15).trim();
    const res = await promoteSnapshotToSavedSession({
      snapshotId: snapshot.id,
      windowIndex: 0,
      title: longTitle,
    });

    expect(res.error).toBeUndefined();
    expect(res.skipped).toBeUndefined();
    expect(res.createdCount).toBe(2);
    expect(res.truncatedTabCount).toBe(0);
    expect(res.createdSessions).toHaveLength(2);

    const [part1, part2] = res.createdSessions;
    expect(part1!.tabs).toHaveLength(MAX_TABS_PER_SESSION);
    expect(part2!.tabs).toHaveLength(50);
    expect(part1!.tabs[0]?.pinned).toBe(true);
    expect(part1!.tabs[0]?.title).toBe('Promo 0');
    expect(part1!.groups).toEqual([
      { id: 'g-first', title: 'Part One Group', color: 'cyan', collapsed: true },
    ]);
    expect(part2!.groups).toEqual([
      { id: 'g-second', title: 'Part Two Group', color: 'purple', collapsed: false },
    ]);
    expect(part1!.title.endsWith(' (p1/2)')).toBe(true);
    expect(part2!.title.endsWith(' (p2/2)')).toBe(true);
    expect(part1!.title.length).toBeLessThanOrEqual(MAX_SESSION_TITLE_LEN);
    expect(part2!.title.length).toBeLessThanOrEqual(MAX_SESSION_TITLE_LEN);

    const saved = await getSavedSessions();
    expect(saved).toHaveLength(2);
    expect(saved.map((s) => s.id)).toEqual(['snap-promo-w0-p0', 'snap-promo-w0-p1']);

    // Promoting again is idempotent (skipped: true)
    const duplicateRes = await promoteSnapshotToSavedSession({
      snapshotId: snapshot.id,
      windowIndex: 0,
      title: longTitle,
    });
    expect(duplicateRes).toEqual({
      createdSessions: [],
      createdCount: 0,
      truncatedTabCount: 0,
      skipped: true,
    });

    // Error cases
    expect((await promoteSnapshotToSavedSession({ snapshotId: 'missing' })).error).toBe(
      'Snapshot not found'
    );
    expect(
      (await promoteSnapshotToSavedSession({ snapshotId: snapshot.id, windowIndex: 9 })).error
    ).toBe('Window not found in snapshot');
  });

  it('reports truncatedTabCount when SavedSessions cap (200) evicts promoted snapshot sessions', async () => {
    const { state } = setupMockChrome();
    const existing: SavedSession[] = Array.from({ length: MAX_SAVED_SESSIONS }, (_, i) => ({
      id: `newer-${i}`,
      title: `Newer ${i}`,
      createdAt: 50_000 + i,
      updatedAt: 50_000 + i,
      tabs: [{ id: `newer-${i}:0`, url: `https://newer-${i}.example/`, pinned: false }],
    }));
    state.local[LOCAL_SAVED_SESSIONS_KEY] = existing;

    const oldSnap = makeSnapshot(
      'snap-old-evicted',
      [
        {
          tabs: [
            { id: 'e0', url: 'https://e0.example/', pinned: false },
            { id: 'e1', url: 'https://e1.example/', pinned: false },
          ],
        },
      ],
      100
    );
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [oldSnap];

    const res = await promoteSnapshotToSavedSession({ snapshotId: oldSnap.id });
    expect(res).toEqual({
      createdSessions: [],
      createdCount: 0,
      truncatedTabCount: 2,
    });
  });

  it('does not count already-saved duplicate tabs in truncatedTabCount during multi-window promote', async () => {
    const { state } = setupMockChrome();
    const existingDuplicate: SavedSession = {
      id: 'snap-mixed-w0',
      title: 'Already promoted window 1',
      createdAt: 90_000,
      updatedAt: 90_000,
      tabs: [
        { id: 'd0', url: 'https://dup-0.example/', pinned: false },
        { id: 'd1', url: 'https://dup-1.example/', pinned: false },
        { id: 'd2', url: 'https://dup-2.example/', pinned: false },
      ],
    };
    const filler: SavedSession[] = Array.from({ length: MAX_SAVED_SESSIONS - 1 }, (_, i) => ({
      id: `filler-${i}`,
      title: `Filler ${i}`,
      createdAt: 50_000 + i,
      updatedAt: 50_000 + i,
      tabs: [{ id: `filler-${i}:0`, url: `https://filler-${i}.example/`, pinned: false }],
    }));
    state.local[LOCAL_SAVED_SESSIONS_KEY] = [existingDuplicate, ...filler];

    // Window 0 (3 tabs) is ALREADY in SavedSessions; Window 1 (2 tabs) is new and evicted by cap
    const snap = makeSnapshot(
      'snap-mixed',
      [
        { tabs: existingDuplicate.tabs },
        {
          tabs: [
            { id: 'e0', url: 'https://evicted-0.example/', pinned: false },
            { id: 'e1', url: 'https://evicted-1.example/', pinned: false },
          ],
        },
      ],
      100
    );
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snap];

    const res = await promoteSnapshotToSavedSession({ snapshotId: snap.id });
    expect(res).toEqual({
      createdSessions: [],
      createdCount: 0,
      truncatedTabCount: 2,
    });
  });

  it('survives double windows.create failure and cleans up empty fallback windows without breaking groups or discard', async () => {
    const { state, mockChrome } = setupMockChrome();
    const snapshot = makeSnapshot('snap-double-fail', [
      {
        tabs: [{ id: 'fail-0', url: 'https://fail-win.example/', pinned: false }],
      },
      {
        tabs: [{ id: 'empty-fb', url: 'https://empty-fb.example/', pinned: false }],
      },
      {
        groups: [{ id: 'g-ok', title: 'Survived', color: 'green', collapsed: true }],
        tabs: [
          { id: 'ok-0', url: 'https://ok-0.example/', pinned: false, groupKey: 'g-ok' },
          { id: 'ok-1', url: 'https://ok-1.example/', pinned: false, groupKey: 'g-ok' },
        ],
      },
    ]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];

    mockChrome.windows.create
      // Window 1: both primary and fallback throw
      .mockRejectedValueOnce(new Error('primary 1 failed'))
      .mockRejectedValueOnce(new Error('fallback 1 failed'))
      // Window 2: primary throws, fallback opens, tab creation throws -> empty window removed
      .mockRejectedValueOnce(new Error('primary 2 failed'))
      .mockResolvedValueOnce({
        id: 222,
        focused: true,
        incognito: false,
        tabs: [{ id: 901, windowId: 222, url: undefined, active: true }],
      })
      // Window 3: succeeds cleanly (should be focused: true because windowsCreated === 0!)
      .mockResolvedValueOnce({
        id: 333,
        focused: true,
        incognito: false,
        tabs: [{ id: 902, windowId: 333, url: 'https://ok-0.example/', active: true }],
      });

    mockChrome.tabs.create.mockRejectedValueOnce(new Error('tab create failed in empty fallback'));

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await restoreAutoSnapshot({
        snapshotId: snapshot.id,
        lazyRestore: true,
      });

      expect(res).toEqual({
        restoredCount: 2,
        skippedCount: 0,
        discardedCount: 1,
        focusedExisting: false,
        windowsCreated: 1,
        lazyRestored: true,
      });
      expect(state.removedWindowIds).toEqual([222]);
      expect(state.groupCalls).toEqual([{ tabIds: [902, 500], windowId: 333 }]);
      expect(state.discardedIds).toEqual([500]);
      // Third window received focused: true because windowsCreated was still 0
      expect(mockChrome.windows.create.mock.calls[4]?.[0]).toMatchObject({ focused: true });
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('returns allAlreadyOpen: true without invalidating popup cache when all tabs are already open', async () => {
    const { state, mockChrome } = setupMockChrome();
    const snapshot = makeSnapshot('snap-all-open', [
      {
        tabs: [
          { id: 'ao-0', url: 'https://ao-0.example/', pinned: false },
          { id: 'ao-1', url: 'https://ao-1.example/', pinned: false },
        ],
      },
    ]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];
    state.local[POPUP_CACHE_KEY] = { cached: true };
    state.openTabs = [
      makeChromeTab({ id: 1, windowId: 1, url: 'https://ao-0.example/' }),
      makeChromeTab({ id: 2, windowId: 1, url: 'https://ao-1.example/' }),
    ];

    const res = await restoreAutoSnapshot({
      snapshotId: snapshot.id,
      skipAlreadyOpen: true,
    });

    expect(res).toEqual({
      restoredCount: 0,
      skippedCount: 2,
      discardedCount: 0,
      focusedExisting: false,
      windowsCreated: 0,
      allAlreadyOpen: true,
    });
    expect(mockChrome.storage.local.remove).not.toHaveBeenCalled();
    expect(state.local[POPUP_CACHE_KEY]).toEqual({ cached: true });
  });

  it('falls back to normal window and focuses it when current-window receives an Incognito windowId', async () => {
    const { state } = setupMockChrome();
    state.windows = [
      { id: 1, focused: false, alwaysOnTop: false, incognito: false, type: 'normal' },
      { id: 2, focused: true, alwaysOnTop: false, incognito: true, type: 'normal' },
    ];
    const snapshot = makeSnapshot('snap-inc-fallback', [
      {
        tabs: [
          { id: 'if-0', url: 'https://norm-0.example/', pinned: false },
          { id: 'if-1', url: 'https://norm-1.example/', pinned: false },
        ],
      },
    ]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];

    const res = await restoreAutoSnapshot({
      snapshotId: snapshot.id,
      windowIndex: 0,
      target: 'current-window',
      windowId: 2,
    });

    expect(res).toEqual({
      restoredCount: 2,
      skippedCount: 0,
      discardedCount: 0,
      focusedExisting: false,
      windowsCreated: 0,
    });
    expect(state.createdTabs.map((t) => t.windowId)).toEqual([1, 1]);
    expect(state.focusedWindows).toEqual([1]);
  });

  it('activates the next tab and keeps its group expanded when the first tab fails under activateFirst', async () => {
    const { state, mockChrome } = setupMockChrome();
    const snapshot = makeSnapshot('snap-activate-next', [
      {
        groups: [{ id: 'g-col', title: 'Collapsed Group', color: 'orange', collapsed: true }],
        tabs: [
          { id: 'an-0', url: 'https://fails-first.example/', pinned: false, groupKey: 'g-col' },
          { id: 'an-1', url: 'https://succeeds-second.example/', pinned: false, groupKey: 'g-col' },
        ],
      },
    ]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];

    mockChrome.windows.create
      .mockRejectedValueOnce(new Error('primary failed'))
      .mockResolvedValueOnce({
        id: 400,
        focused: true,
        incognito: false,
        tabs: [{ id: 950, windowId: 400, url: undefined, active: true }],
      });
    mockChrome.tabs.create.mockRejectedValueOnce(new Error('first tab failed'));

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await restoreAutoSnapshot({ snapshotId: snapshot.id });
      expect(res.restoredCount).toBe(1);
      expect(state.createdTabs[0]).toMatchObject({
        windowId: 400,
        url: 'https://succeeds-second.example/',
        active: true,
      });
      // Group contains the activated second tab so collapsed MUST be forced false
      expect(state.groupUpdateCalls).toEqual([
        { groupId: 700, props: { color: 'orange', collapsed: false, title: 'Collapsed Group' } },
      ]);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('resolveNormalTargetWindowId ignores popup and devtools windows', async () => {
    const { state } = setupMockChrome();
    state.windows = [
      { id: 10, focused: true, alwaysOnTop: false, incognito: false, type: 'popup' },
      { id: 20, focused: false, alwaysOnTop: false, incognito: false, type: 'devtools' },
      { id: 30, focused: false, alwaysOnTop: false, incognito: true, type: 'normal' },
      { id: 40, focused: false, alwaysOnTop: false, incognito: false, type: 'normal' },
    ];

    expect(await resolveNormalTargetWindowId(10)).toBe(40);
    expect(await resolveNormalTargetWindowId(20)).toBe(40);
    expect(await resolveNormalTargetWindowId()).toBe(40);
  });

  it('restores a single tab into new-window and keeps its collapsed group expanded', async () => {
    const { state } = setupMockChrome();
    const snapshot = makeSnapshot('snap-single-new-win', [
      {
        groups: [{ id: 'g-one', title: 'Single', color: 'pink', collapsed: true }],
        tabs: [{ id: 's-0', url: 'https://single-tab.example/', pinned: false, groupKey: 'g-one' }],
      },
    ]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];

    const res = await restoreAutoSnapshot({
      snapshotId: snapshot.id,
      tabId: 's-0',
      target: 'new-window',
      skipAlreadyOpen: false,
    });

    expect(res).toEqual({
      restoredCount: 1,
      skippedCount: 0,
      discardedCount: 0,
      focusedExisting: false,
      windowsCreated: 1,
    });
    expect(state.createdWindows).toEqual([
      { id: 100, url: 'https://single-tab.example/', focused: true },
    ]);
    expect(state.groupCalls).toEqual([{ tabIds: [500], windowId: 100 }]);
    expect(state.groupUpdateCalls).toEqual([
      { groupId: 700, props: { color: 'pink', collapsed: false, title: 'Single' } },
    ]);
  });

  it('routes RESTORE_AUTO_SNAPSHOT and PROMOTE_AUTO_SNAPSHOT in service-worker.ts', async () => {
    const { state, sendMessage } = setupMockChrome();
    vi.resetModules();
    await import('../src/background/service-worker');

    const snapshot = makeSnapshot('snap-sw', [
      {
        tabs: [
          { id: 'sw-0', url: 'https://sw-a.example/', pinned: false },
          { id: 'sw-1', url: 'https://sw-b.example/', pinned: true },
        ],
      },
    ]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];

    const promoteResp = (await sendMessage({
      type: 'PROMOTE_AUTO_SNAPSHOT',
      snapshotId: snapshot.id,
      title: 'From SW',
    })) as ExtensionResponse<PromoteAutoSnapshotResult>;

    expect(promoteResp.ok).toBe(true);
    if (promoteResp.ok) {
      expect(promoteResp.data.createdCount).toBe(1);
      expect(promoteResp.data.truncatedTabCount).toBe(0);
      expect(promoteResp.data.createdSessions[0]?.title).toBe('From SW');
    }

    const restoreResp = (await sendMessage({
      type: 'RESTORE_AUTO_SNAPSHOT',
      snapshotId: snapshot.id,
      windowIndex: 0,
      target: 'new-window',
      skipAlreadyOpen: false,
    })) as ExtensionResponse<RestoreAutoSnapshotResult>;

    expect(restoreResp.ok).toBe(true);
    if (restoreResp.ok) {
      expect(restoreResp.data).toEqual({
        restoredCount: 2,
        skippedCount: 0,
        discardedCount: 0,
        focusedExisting: false,
        windowsCreated: 1,
      });
    }
  });

  it('applies snapshot window customName to newly created normal windows on restore', async () => {
    const { state } = setupMockChrome();
    const snapshot = makeSnapshot('snap-named-restore', [
      {
        customName: 'Research Hub',
        tabs: [{ id: 'rn-0', url: 'https://research.example/', pinned: false }],
      },
    ]);
    state.local[LOCAL_AUTO_SNAPSHOTS_KEY] = [snapshot];

    const res = await restoreAutoSnapshot({
      snapshotId: snapshot.id,
      windowIndex: 0,
      target: 'new-window',
      skipAlreadyOpen: false,
    });
    expect(res.windowsCreated).toBe(1);
    const createdId = state.createdWindows[0]?.id;
    expect(createdId).toBeDefined();
    expect(state.session['tabecho_window_names_v1']).toEqual([
      expect.objectContaining({
        windowId: createdId,
        name: 'Research Hub',
        incognito: false,
      }),
    ]);
  });
});
