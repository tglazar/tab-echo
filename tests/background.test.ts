import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  buildPopupState,
  closeDuplicates,
  closeTabs,
  groupSelectedTabs,
  groupTabsByDomain,
  maybeAutoDedup,
  setTabsPinned,
} from '../src/background/actions';
import { refreshBadge, scheduleBadgeRefresh } from '../src/background/badge';
import { syncActionSurface } from '../src/background/side-panel';
import { toTabSnapshot } from '../src/background/snapshots';
import {
  RESTORED_TAB_GRACE_MS,
  SESSION_UNDO_KEY,
  clearRestoredTabGuard,
  getLatestUndoBatchMeta,
  restoreClosedTabs,
} from '../src/background/undo';
import { DEFAULT_SETTINGS, STORAGE_KEY } from '../src/shared/settings';
import type { TabEchoSettings, UndoBatch } from '../src/shared/types';

interface MockState {
  sync: Record<string, unknown>;
  session: Record<string, unknown>;
  tabs: chrome.tabs.Tab[];
  groups: chrome.tabGroups.TabGroup[];
  windows: chrome.windows.Window[];
  nextGroupId: number;
  nextTabId: number;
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

function setupMockChrome(initialSettings: TabEchoSettings = DEFAULT_SETTINGS) {
  const state: MockState = {
    sync: { [STORAGE_KEY]: initialSettings },
    session: {},
    tabs: [],
    groups: [],
    windows: [{ id: 1, focused: true, alwaysOnTop: false, incognito: false }],
    nextGroupId: 100,
    nextTabId: 1000,
  };

  const mockChrome = {
    runtime: { lastError: undefined },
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
    },
    windows: {
      WINDOW_ID_NONE: -1,
      getLastFocused: vi.fn(async () => state.windows[0]),
      getAll: vi.fn(async () => state.windows),
      update: vi.fn(async () => state.windows[0]),
    },
    tabs: {
      query: vi.fn(async (queryInfo: chrome.tabs.QueryInfo = {}) =>
        state.tabs.filter(
          (tab) => queryInfo.windowId === undefined || tab.windowId === queryInfo.windowId
        )
      ),
      remove: vi.fn(async (tabIds: number | number[]) => {
        const ids = new Set(Array.isArray(tabIds) ? tabIds : [tabIds]);
        state.tabs = state.tabs.filter((tab) => !ids.has(tab.id!));
      }),
      create: vi.fn(async (props: chrome.tabs.CreateProperties) => {
        const tab = makeChromeTab({
          id: state.nextTabId++,
          url: props.url ?? '',
          windowId: props.windowId ?? 1,
          index: props.index ?? state.tabs.length,
          pinned: Boolean(props.pinned),
          active: Boolean(props.active),
        });
        state.tabs.push(tab);
        return tab;
      }),
      update: vi.fn(async (tabId: number, props: chrome.tabs.UpdateProperties) => {
        const tab = state.tabs.find((t) => t.id === tabId);
        if (tab) {
          if (props.active !== undefined) tab.active = props.active;
          if (props.pinned !== undefined) tab.pinned = props.pinned;
        }
        return tab;
      }),
      group: vi.fn(
        async (options: {
          groupId?: number;
          tabIds: number[];
          createProperties?: { windowId?: number };
        }) => {
          if (options.groupId !== undefined) {
            const exists = state.groups.some((g) => g.id === options.groupId);
            if (!exists) {
              throw new Error(`No group with id: ${options.groupId}`);
            }
            for (const id of options.tabIds) {
              const tab = state.tabs.find((t) => t.id === id);
              if (tab) tab.groupId = options.groupId;
            }
            return options.groupId;
          }
          const newId = state.nextGroupId++;
          state.groups.push({
            id: newId,
            windowId: options.createProperties?.windowId ?? 1,
            collapsed: false,
            color: 'blue',
            shared: false,
          });
          for (const id of options.tabIds) {
            const tab = state.tabs.find((t) => t.id === id);
            if (tab) tab.groupId = newId;
          }
          return newId;
        }
      ),
      ungroup: vi.fn(async () => {}),
    },
    tabGroups: {
      TAB_GROUP_ID_NONE: -1,
      query: vi.fn(async (queryInfo: chrome.tabGroups.QueryInfo = {}) =>
        state.groups.filter(
          (g) => queryInfo.windowId === undefined || g.windowId === queryInfo.windowId
        )
      ),
      update: vi.fn(async (groupId: number, props: chrome.tabGroups.UpdateProperties) => {
        const group = state.groups.find((g) => g.id === groupId);
        if (group) {
          Object.assign(group, props);
        }
        return group;
      }),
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
      create: vi.fn(async () => {}),
    },
  };

  vi.stubGlobal('chrome', mockChrome);
  return { state, mockChrome };
}

describe('background actions and concurrency', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('closes duplicates across >5 groups with keeperOverrides atomically in one UndoBatch and restores them', async () => {
    const { state, mockChrome } = setupMockChrome();
    const keeperOverrides: Record<string, number> = {};

    for (let i = 1; i <= 7; i++) {
      const url = `https://site${i}.example.com/`;
      state.tabs.push(
        makeChromeTab({
          id: i * 10 + 1,
          windowId: 1,
          index: i * 2,
          url,
          groupId: i === 1 ? 50 : -1,
        }),
        makeChromeTab({
          id: i * 10 + 2,
          windowId: 1,
          index: i * 2 + 1,
          url,
          groupId: i === 1 ? 50 : -1,
        })
      );
      keeperOverrides[`w:1|${url}`] = i * 10 + 2;
    }

    // Group 50 still exists; group 99 (not used) does not.
    state.groups.push({ id: 50, windowId: 1, collapsed: false, color: 'blue', shared: false });

    const res = await closeDuplicates({ keeperOverrides });
    expect(res.closedCount).toBe(7);
    expect(res.undoBatchId).toBeDefined();
    expect(mockChrome.tabs.remove).toHaveBeenCalledTimes(1);

    // Every manually overridden keeper (id ending in 2) survived.
    expect(state.tabs.map((t) => t.id ?? -1).sort((a, b) => a - b)).toEqual([
      12, 22, 32, 42, 52, 62, 72,
    ]);

    const batches = state.session[SESSION_UNDO_KEY] as UndoBatch[];
    expect(batches).toHaveLength(1);
    expect(batches[0].tabs).toHaveLength(7);

    // Also test surviving a missing group id during restore
    batches[0].tabs[1].groupId = 999;

    const restored = await restoreClosedTabs(res.undoBatchId!);
    expect(restored.restoredCount).toBe(7);
    expect(state.tabs).toHaveLength(14);
    expect(mockChrome.tabs.group).toHaveBeenCalledWith({ groupId: 50, tabIds: [1000] });
    expect(mockChrome.tabs.group).toHaveBeenCalledWith({ groupId: 999, tabIds: [1001] });
  });

  it('prevents double-remove when maybeAutoDedup fires concurrently on the same tab', async () => {
    const settings: TabEchoSettings = {
      ...DEFAULT_SETTINGS,
      autoDedup: { enabled: true, focusExisting: true },
    };
    const { state, mockChrome } = setupMockChrome(settings);

    const existing = makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://dup.example/' });
    const newTab = makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://dup.example/' });
    state.tabs.push(existing, newTab);

    await Promise.all([maybeAutoDedup(newTab), maybeAutoDedup(newTab)]);

    expect(mockChrome.tabs.remove).toHaveBeenCalledTimes(1);
    expect(mockChrome.tabs.remove).toHaveBeenCalledWith(2);
    expect(state.tabs.map((t) => t.id)).toEqual([1]);
  });

  it('reuses an existing domain group with the same title instead of creating duplicates', async () => {
    const settings: TabEchoSettings = {
      ...DEFAULT_SETTINGS,
      domainGrouping: { enabled: true, minTabsPerDomain: 2, collapseGroups: true },
    };
    const { state, mockChrome } = setupMockChrome(settings);

    state.groups.push({
      id: 42,
      windowId: 1,
      title: 'github.com',
      color: 'grey',
      collapsed: false,
      shared: false,
    });
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://github.com/a', groupId: 42 }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://github.com/b', groupId: -1 })
    );

    const res = await groupTabsByDomain(1);
    expect(res).toEqual({ groupCount: 1, tabCount: 2 });
    expect(state.groups).toHaveLength(1);
    expect(mockChrome.tabs.group).toHaveBeenCalledWith({ groupId: 42, tabIds: [1, 2] });
    expect(mockChrome.tabGroups.update).toHaveBeenCalledWith(42, {
      title: 'github.com',
      color: expect.any(String),
      collapsed: true,
    });
  });

  it('coalesces bursts of scheduleBadgeRefresh calls into a single IPC wave', async () => {
    vi.useFakeTimers();
    const { mockChrome } = setupMockChrome();

    for (let i = 0; i < 10; i++) {
      scheduleBadgeRefresh(50);
    }

    expect(mockChrome.tabs.query).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(60);
    expect(mockChrome.tabs.query).toHaveBeenCalledTimes(1);

    // Concurrent direct refreshBadge calls share a single in-flight execution + at most 1 follow-up
    const p1 = refreshBadge(true);
    const p2 = refreshBadge(true);
    const p3 = refreshBadge(true);
    await Promise.all([p1, p2, p3]);
    expect(mockChrome.tabs.query).toHaveBeenCalledTimes(3);
  });

  it('toggles action popup and sidePanel behavior when openSurface changes', async () => {
    const { mockChrome } = setupMockChrome();

    await syncActionSurface({ ...DEFAULT_SETTINGS, openSurface: 'sidepanel' });
    expect(mockChrome.action.setPopup).toHaveBeenCalledWith({ popup: '' });
    expect(mockChrome.sidePanel.setPanelBehavior).toHaveBeenCalledWith({
      openPanelOnActionClick: true,
    });

    await syncActionSurface({ ...DEFAULT_SETTINGS, openSurface: 'popup' });
    expect(mockChrome.action.setPopup).toHaveBeenCalledWith({ popup: 'popup.html' });
    expect(mockChrome.sidePanel.setPanelBehavior).toHaveBeenCalledWith({
      openPanelOnActionClick: false,
    });
  });

  it('exposes latestUndoBatch metadata across close and restore and tolerates malformed storage', async () => {
    const { state } = setupMockChrome();

    expect(await getLatestUndoBatchMeta()).toBeUndefined();
    expect((await buildPopupState(1)).latestUndoBatch).toBeUndefined();

    // Malformed session value should never throw
    state.session[SESSION_UNDO_KEY] = 'corrupted';
    expect(await getLatestUndoBatchMeta()).toBeUndefined();

    // Populate two duplicate tabs, close, verify metadata, then restore and verify cleared
    state.session[SESSION_UNDO_KEY] = [];
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://dup.example/', active: true }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://dup.example/' })
    );

    const closeRes = await closeDuplicates();
    expect(closeRes.closedCount).toBe(1);
    expect(closeRes.undoBatchId).toBeDefined();

    const meta = await getLatestUndoBatchMeta();
    expect(meta).toEqual({ id: closeRes.undoBatchId, tabCount: 1 });
    expect((await buildPopupState(1)).latestUndoBatch).toEqual(meta);

    await restoreClosedTabs(closeRes.undoBatchId!);
    expect(await getLatestUndoBatchMeta()).toBeUndefined();
    expect((await buildPopupState(1)).latestUndoBatch).toBeUndefined();
  });

  it('closes selected tabs atomically with a single UndoBatch and restores them', async () => {
    const { state, mockChrome } = setupMockChrome();
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://a.example/' }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://b.example/' }),
      makeChromeTab({ id: 3, windowId: 1, index: 2, url: 'https://c.example/' })
    );

    const res = await closeTabs([1, 3, 3, 999]);
    expect(res.closedCount).toBe(2);
    expect(res.undoBatchId).toBeDefined();
    expect(mockChrome.tabs.remove).toHaveBeenCalledTimes(1);
    expect(state.tabs.map((t) => t.id)).toEqual([2]);

    const restored = await restoreClosedTabs(res.undoBatchId!);
    expect(restored.restoredCount).toBe(2);
    expect(state.tabs).toHaveLength(3);
  });

  it('groups selected tabs per window, skips pinned tabs, infers single-domain title, and leaves groups expanded', async () => {
    const { state, mockChrome } = setupMockChrome();
    state.windows.push({ id: 2, focused: false, alwaysOnTop: false, incognito: false });
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://github.com/a', pinned: false }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://github.com/b', pinned: false }),
      makeChromeTab({ id: 3, windowId: 1, index: 2, url: 'https://github.com/c', pinned: true }),
      makeChromeTab({ id: 4, windowId: 2, index: 0, url: 'https://news.ycombinator.com/' }),
      makeChromeTab({ id: 5, windowId: 2, index: 1, url: 'https://example.org/' })
    );

    const res = await groupSelectedTabs([1, 2, 3, 4, 5]);
    expect(res).toEqual({ groupCount: 2, tabCount: 4, skippedPinnedCount: 1 });
    expect(mockChrome.tabs.group).toHaveBeenCalledWith({
      tabIds: [1, 2],
      createProperties: { windowId: 1 },
    });
    expect(mockChrome.tabs.group).toHaveBeenCalledWith({
      tabIds: [4, 5],
      createProperties: { windowId: 2 },
    });
    expect(mockChrome.tabGroups.update).toHaveBeenCalledWith(100, {
      title: 'github.com',
      color: expect.any(String),
      collapsed: false,
    });
    expect(mockChrome.tabGroups.update).toHaveBeenCalledWith(101, {
      color: expect.any(String),
      collapsed: false,
    });
  });

  it('pins and unpins only tabs whose pinned state needs updating', async () => {
    const { state, mockChrome } = setupMockChrome();
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://a.example/', pinned: true }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://b.example/', pinned: false }),
      makeChromeTab({ id: 3, windowId: 1, index: 2, url: 'https://c.example/', pinned: false })
    );

    const pinnedRes = await setTabsPinned([1, 2, 3], true);
    expect(pinnedRes).toEqual({ updatedCount: 2, pinned: true });
    expect(mockChrome.tabs.update).toHaveBeenCalledTimes(2);
    expect(state.tabs.every((t) => t.pinned)).toBe(true);

    mockChrome.tabs.update.mockClear();
    const unpinnedRes = await setTabsPinned([2, 3], false);
    expect(unpinnedRes).toEqual({ updatedCount: 2, pinned: false });
    expect(state.tabs.find((t) => t.id === 1)?.pinned).toBe(true);
    expect(state.tabs.find((t) => t.id === 2)?.pinned).toBe(false);
    expect(state.tabs.find((t) => t.id === 3)?.pinned).toBe(false);
  });

  it('skips failing windows during groupSelectedTabs and avoids non-HTTP auto titles', async () => {
    const { state, mockChrome } = setupMockChrome();
    state.windows.push({ id: 2, focused: false, alwaysOnTop: false, incognito: false });
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'about:blank' }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'about:blank' }),
      makeChromeTab({ id: 3, windowId: 2, index: 0, url: 'https://popup.example/' })
    );

    const origGroup = mockChrome.tabs.group.getMockImplementation()!;
    mockChrome.tabs.group.mockImplementation(async (options) => {
      if (options.createProperties?.windowId === 2) {
        throw new Error('Tabs cannot be grouped in popup windows');
      }
      return origGroup(options);
    });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await groupSelectedTabs([1, 2, 3]);
    warnSpy.mockRestore();

    expect(res).toEqual({ groupCount: 1, tabCount: 2, skippedPinnedCount: 0 });
    expect(mockChrome.tabGroups.update).toHaveBeenCalledWith(100, {
      color: expect.any(String),
      collapsed: false,
    });
  });

  it('orders setTabsPinned ascending when pinning and descending when unpinning and ignores closed tab errors', async () => {
    const { state, mockChrome } = setupMockChrome();
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://a.example/', pinned: false }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://b.example/', pinned: false }),
      makeChromeTab({ id: 3, windowId: 1, index: 2, url: 'https://c.example/', pinned: false })
    );

    const pinOrder: number[] = [];
    const origUpdate = mockChrome.tabs.update.getMockImplementation()!;
    mockChrome.tabs.update.mockImplementation(async (tabId, props) => {
      pinOrder.push(tabId);
      if (tabId === 2 && props.pinned) throw new Error('No tab with id: 2');
      return origUpdate(tabId, props);
    });

    const pinnedRes = await setTabsPinned([3, 1, 2], true);
    expect(pinOrder).toEqual([1, 2, 3]);
    expect(pinnedRes).toEqual({ updatedCount: 2, pinned: true });

    const unpinOrder: number[] = [];
    mockChrome.tabs.update.mockImplementation(async (tabId, props) => {
      unpinOrder.push(tabId);
      return origUpdate(tabId, props);
    });

    const unpinnedRes = await setTabsPinned([1, 3], false);
    expect(unpinOrder).toEqual([3, 1]);
    expect(unpinnedRes).toEqual({ updatedCount: 2, pinned: false });
  });

  it('prevents auto-dedup from closing duplicate tabs while restoreClosedTabs is running', async () => {
    const settings: TabEchoSettings = {
      ...DEFAULT_SETTINGS,
      autoDedup: { enabled: true, focusExisting: false },
    };
    const { state, mockChrome } = setupMockChrome(settings);
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://dup.example/' }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://dup.example/' })
    );

    const closeRes = await closeTabs([1, 2]);
    expect(closeRes.closedCount).toBe(2);
    expect(state.tabs).toHaveLength(0);

    // Simulate Chrome firing tabs.onCreated -> maybeAutoDedup mid-restore
    const origCreate = mockChrome.tabs.create.getMockImplementation()!;
    mockChrome.tabs.create.mockImplementation(async (props) => {
      const created = await origCreate(props);
      await maybeAutoDedup(created);
      return created;
    });

    const restored = await restoreClosedTabs(closeRes.undoBatchId!);
    expect(restored.restoredCount).toBe(2);
    expect(state.tabs).toHaveLength(2);
  });

  it('keeps restored tabs protected from delayed tabs.onUpdated auto-dedup until TTL expires or tab closes', async () => {
    vi.useFakeTimers();
    const settings: TabEchoSettings = {
      ...DEFAULT_SETTINGS,
      autoDedup: { enabled: true, focusExisting: false },
    };
    const { state, mockChrome } = setupMockChrome(settings);
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://dup.example/' }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://dup.example/' })
    );

    const closeRes = await closeTabs([1, 2]);
    const restored = await restoreClosedTabs(closeRes.undoBatchId!);
    expect(restored.restoredCount).toBe(2);

    const secondRestored = state.tabs[1]!;

    // Delayed tabs.onUpdated after restoreClosedTabs has already resolved
    await maybeAutoDedup(secondRestored);
    expect(state.tabs).toHaveLength(2);
    expect(mockChrome.tabs.remove).toHaveBeenCalledTimes(1);

    // After clearing the guard, auto-dedup applies normally again
    clearRestoredTabGuard(secondRestored.id!);
    await maybeAutoDedup(secondRestored);
    expect(state.tabs).toHaveLength(1);
    expect(mockChrome.tabs.remove).toHaveBeenCalledTimes(2);

    // Verify TTL expiry on the first restored tab after a new duplicate appears
    const firstRestored = state.tabs[0]!;
    state.tabs.push(makeChromeTab({ id: 50, windowId: 1, index: 2, url: 'https://dup.example/' }));
    await vi.advanceTimersByTimeAsync(RESTORED_TAB_GRACE_MS + 10);
    await maybeAutoDedup(firstRestored);
    expect(state.tabs.map((t) => t.id)).toEqual([50]);
  });

  it('preserves incognito flag in toTabSnapshot and only skips restored URL within grace window', async () => {
    const incognitoSnap = toTabSnapshot(
      makeChromeTab({ id: 7, url: 'https://secret.example/', incognito: true })
    );
    expect(incognitoSnap?.incognito).toBe(true);

    const settings: TabEchoSettings = {
      ...DEFAULT_SETTINGS,
      autoDedup: { enabled: true, focusExisting: false },
    };
    const { state, mockChrome } = setupMockChrome(settings);
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://orig.example/' }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://other.example/' })
    );

    const closeRes = await closeTabs([1]);
    const restored = await restoreClosedTabs(closeRes.undoBatchId!);
    expect(restored.restoredCount).toBe(1);

    const restoredTab = state.tabs.find((t) => t.url === 'https://orig.example/')!;
    // Navigating the restored tab manually to a different duplicate URL MUST trigger auto-dedup
    await maybeAutoDedup({ ...restoredTab, url: 'https://other.example/' });
    expect(mockChrome.tabs.remove).toHaveBeenCalledWith(restoredTab.id);
    expect(state.tabs.map((t) => t.id)).toEqual([2]);
  });
});
