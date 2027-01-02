import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  buildExportData,
  buildPopupState,
  closeDomainTabs,
  closeDuplicates,
  closeTabs,
  discardInactiveTabs,
  discardTabs,
  groupSelectedTabs,
  groupTabsByDomain,
  highlightDuplicatesForTab,
  maybeAutoDedup,
  saveAndCloseTabs,
  saveWindowSession,
  setTabsPinned,
} from '../src/background/actions';
import { invalidateAutoSnapshotsCache } from '../src/background/auto-snapshots';
import { refreshBadge, scheduleBadgeRefresh } from '../src/background/badge';
import { registerContextMenus } from '../src/background/context-menus';
import {
  clearIgnoredGroups,
  getIgnoredGroups,
  ignoreDuplicateGroup,
} from '../src/background/ignored-groups';
import { syncActionSurface } from '../src/background/side-panel';
import { toTabSnapshot } from '../src/background/snapshots';
import {
  RESTORED_TAB_GRACE_MS,
  SESSION_UNDO_KEY,
  clearRestoredTabGuard,
  clearUndoHistory,
  deleteUndoBatch,
  getUndoBatches,
  normalizeUndoBatches,
  restoreClosedTabs,
} from '../src/background/undo';
import { getFilteredUndoBatches } from '../src/popup/state';
import { DEFAULT_SETTINGS, STORAGE_KEY } from '../src/shared/settings';
import { POPUP_CACHE_KEY, type TabEchoSettings, type UndoBatch } from '../src/shared/types';

interface MockState {
  sync: Record<string, unknown>;
  session: Record<string, unknown>;
  local: Record<string, unknown>;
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
    local: {},
    tabs: [],
    groups: [],
    windows: [{ id: 1, focused: true, alwaysOnTop: false, incognito: false }],
    nextGroupId: 100,
    nextTabId: 1000,
  };

  const mockChrome = {
    runtime: {
      lastError: undefined,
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
      discard: vi.fn(async (tabId?: number) => {
        if (tabId === undefined) return undefined;
        const tab = state.tabs.find((t) => t.id === tabId);
        if (!tab || tab.active || tab.discarded) {
          throw new Error(`Cannot discard tab: ${tabId}`);
        }
        tab.discarded = true;
        tab.id = state.nextTabId++;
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
    contextMenus: {
      removeAll: vi.fn(async () => {}),
      create: vi.fn((_props: chrome.contextMenus.CreateProperties, cb?: () => void) => cb?.()),
    },
    i18n: {
      getUILanguage: vi.fn(() => 'en-US'),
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

  it('exposes undoBatches metadata across close and restore and tolerates malformed storage', async () => {
    const { state } = setupMockChrome();

    expect(await getUndoBatches(false)).toEqual([]);
    expect((await buildPopupState(1)).undoBatches).toEqual([]);

    // Malformed session value should never throw
    state.session[SESSION_UNDO_KEY] = 'corrupted';
    expect(await getUndoBatches(false)).toEqual([]);

    // Populate two duplicate tabs, close, verify metadata, then restore and verify cleared
    state.session[SESSION_UNDO_KEY] = [];
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://dup.example/', active: true }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://dup.example/' })
    );

    const closeRes = await closeDuplicates();
    expect(closeRes.closedCount).toBe(1);
    expect(closeRes.undoBatchId).toBeDefined();

    const batches = await getUndoBatches(false);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.id).toBe(closeRes.undoBatchId);
    expect(batches[0]!.tabs).toHaveLength(1);
    expect(batches[0]!.source).toBe('duplicates');
    expect((await buildPopupState(1)).undoBatches).toEqual(batches);

    await restoreClosedTabs(closeRes.undoBatchId!);
    expect(await getUndoBatches(false)).toEqual([]);
    expect((await buildPopupState(1)).undoBatches).toEqual([]);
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
      makeChromeTab({
        id: 7,
        url: 'https://secret.example/',
        incognito: true,
        discarded: true,
        frozen: true,
      })
    );
    expect(incognitoSnap?.incognito).toBe(true);
    expect(incognitoSnap?.discarded).toBe(true);
    expect(incognitoSnap?.frozen).toBe(true);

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

  it('restores individual records selectively, idempotently, and deletes empty batches', async () => {
    const { state } = setupMockChrome();
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://one.example/', title: 'One' }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://two.example/', title: 'Two' }),
      makeChromeTab({ id: 3, windowId: 1, index: 2, url: 'https://three.example/', title: 'Three' })
    );

    const closeRes = await closeTabs([1, 2, 3]);
    expect(closeRes.closedCount).toBe(3);
    const batchId = closeRes.undoBatchId!;

    const batches = await getUndoBatches(false);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.source).toBe('bulk');
    expect(batches[0]!.tabs).toHaveLength(3);

    const secondId = batches[0]!.tabs[1]!.id;
    const restoredOne = await restoreClosedTabs(batchId, [secondId]);
    expect(restoredOne.restoredCount).toBe(1);
    expect(state.tabs.map((t) => t.url)).toEqual(['https://two.example/']);

    // Repeating with the same recordId must be idempotent
    const restoredAgain = await restoreClosedTabs(batchId, [secondId]);
    expect(restoredAgain.restoredCount).toBe(0);
    expect(state.tabs).toHaveLength(1);

    const afterPartial = await getUndoBatches(false);
    expect(afterPartial[0]!.tabs.map((t) => t.url)).toEqual([
      'https://one.example/',
      'https://three.example/',
    ]);

    // Restoring the remaining records removes the batch
    const remainingIds = afterPartial[0]!.tabs.map((t) => t.id);
    const restoredRest = await restoreClosedTabs(batchId, remainingIds);
    expect(restoredRest.restoredCount).toBe(2);
    expect(await getUndoBatches(false)).toEqual([]);
  });

  it('isolates Incognito undo entries from normal windows and avoids cross-profile fallback', async () => {
    const { state } = setupMockChrome();
    state.windows.push({ id: 2, focused: false, alwaysOnTop: false, incognito: true });
    state.tabs.push(
      makeChromeTab({
        id: 1,
        windowId: 1,
        index: 0,
        url: 'https://public.example/',
        incognito: false,
      }),
      makeChromeTab({
        id: 2,
        windowId: 2,
        index: 0,
        url: 'https://private.example/',
        incognito: true,
      })
    );

    const closeRes = await closeTabs([1, 2]);
    const batchId = closeRes.undoBatchId!;

    // Normal window sees only public record
    const normalState = await buildPopupState(1);
    expect(normalState.undoBatches).toHaveLength(1);
    expect(normalState.undoBatches![0]!.tabs.map((t) => t.url)).toEqual([
      'https://public.example/',
    ]);

    // Restoring whole batch from a normal window must restore ONLY public records and keep Incognito untouched
    const partialRestoreFromNormal = await restoreClosedTabs(batchId, undefined, false);
    expect(partialRestoreFromNormal.restoredCount).toBe(1);
    expect(state.tabs.map((t) => t.url)).toEqual(['https://public.example/']);
    const remainingForIncognito = await getUndoBatches(true);
    expect(remainingForIncognito).toHaveLength(1);
    expect(remainingForIncognito[0]!.tabs.map((t) => t.url)).toEqual(['https://private.example/']);

    // Deleting batch from normal window preserves Incognito record
    await deleteUndoBatch(batchId, false);
    const incognitoBatches = await getUndoBatches(true);
    expect(incognitoBatches).toHaveLength(1);
    expect(incognitoBatches[0]!.tabs.map((t) => t.url)).toEqual(['https://private.example/']);

    // Clearing history from normal window preserves Incognito record
    await clearUndoHistory(false);
    expect(await getUndoBatches(true)).toHaveLength(1);

    // If no Incognito window remains open, restore skips AND preserves the record in session storage
    state.windows = state.windows.filter((w) => !w.incognito);
    const leakedAttempt = await restoreClosedTabs(batchId, undefined, true);
    expect(leakedAttempt.restoredCount).toBe(0);
    expect(state.tabs.map((t) => t.url)).toEqual(['https://public.example/']);
    const preserved = await getUndoBatches(true);
    expect(preserved).toHaveLength(1);
    expect(preserved[0]!.tabs.map((t) => t.url)).toEqual(['https://private.example/']);
  });

  it('keeps failed records in session storage when chrome.tabs.create throws', async () => {
    const { state, mockChrome } = setupMockChrome();
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://fail.example/', title: 'Fail' })
    );

    const closeRes = await closeTabs([1]);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockChrome.tabs.create.mockRejectedValue(new Error('Tabs cannot be edited right now'));

    const res = await restoreClosedTabs(closeRes.undoBatchId!, undefined, false);
    warnSpy.mockRestore();

    expect(res.restoredCount).toBe(0);
    const preserved = await getUndoBatches(false);
    expect(preserved).toHaveLength(1);
    expect(preserved[0]!.tabs.map((t) => t.url)).toEqual(['https://fail.example/']);
  });

  it('filters out Incognito tabs and options.html in buildExportData across all normal windows', async () => {
    const { state } = setupMockChrome();
    state.windows.push(
      { id: 2, focused: false, alwaysOnTop: false, incognito: false },
      { id: 3, focused: false, alwaysOnTop: false, incognito: true }
    );
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://one.example/' }),
      makeChromeTab({
        id: 2,
        windowId: 1,
        index: 1,
        url: 'chrome-extension://test-id/options.html',
      }),
      makeChromeTab({ id: 3, windowId: 2, index: 0, url: 'https://one.example/' }),
      makeChromeTab({
        id: 4,
        windowId: 3,
        index: 0,
        url: 'https://secret.example/',
        incognito: true,
      })
    );

    const exportedAll = await buildExportData('all', 1);
    expect(exportedAll.tabs.map((t) => t.url)).toEqual([
      'https://one.example/',
      'https://one.example/',
    ]);
    expect(exportedAll.groups).toEqual([]);

    const exportedDups = await buildExportData('duplicates', 1);
    expect(exportedDups.groups).toHaveLength(1);
    expect(exportedDups.groups[0]!.tabs).toHaveLength(2);
  });

  it('synthesizes deterministic ids for legacy UndoBatch records without id field', () => {
    const normalized = normalizeUndoBatches([
      {
        id: 'legacy-1',
        createdAt: 1000,
        tabs: [
          { url: 'https://legacy.example/', windowId: 1, index: 0, pinned: false, groupId: -1 },
        ],
      },
      { bad: true },
    ]);
    expect(normalized).toHaveLength(1);
    expect(normalized[0]!.tabs[0]!.id).toBe('legacy-1:0');
  });

  it('localizes context menus and badge tooltips according to settings.language and system locale', async () => {
    const { state, mockChrome } = setupMockChrome({ ...DEFAULT_SETTINGS, language: 'system' });
    mockChrome.i18n.getUILanguage.mockReturnValue('en-US');

    await registerContextMenus();
    const enTitles = mockChrome.contextMenus.create.mock.calls.map(([item]) => item.title);
    expect(enTitles).toContain('Open in Side Panel');
    expect(enTitles).toContain('Close all duplicates');

    await refreshBadge(true);
    expect(mockChrome.action.setTitle).toHaveBeenLastCalledWith({
      title: 'TabEcho — no duplicates',
    });

    mockChrome.contextMenus.create.mockClear();
    state.sync[STORAGE_KEY] = { ...DEFAULT_SETTINGS, language: 'pl' };
    await registerContextMenus();
    const plTitles = mockChrome.contextMenus.create.mock.calls.map(([item]) => item.title);
    expect(plTitles).toContain('Otwórz w panelu bocznym');
    expect(plTitles).toContain('Zamknij wszystkie duplikaty');

    await refreshBadge(true);
    expect(mockChrome.action.setTitle).toHaveBeenLastCalledWith({
      title: 'TabEcho — brak duplikatów',
    });

    mockChrome.contextMenus.create.mockClear();
    mockChrome.i18n.getUILanguage.mockReturnValue('pl-PL');
    state.sync[STORAGE_KEY] = { ...DEFAULT_SETTINGS, language: 'system' };
    await registerContextMenus();
    const sysPlTitles = mockChrome.contextMenus.create.mock.calls.map(([item]) => item.title);
    expect(sysPlTitles).toContain('Otwórz w panelu bocznym');
  });

  it('saves window and selected sessions via actions while excluding options.html and exposing savedSessions in buildPopupState', async () => {
    const { state } = setupMockChrome({ ...DEFAULT_SETTINGS, language: 'pl' });
    state.tabs.push(
      makeChromeTab({
        id: 1,
        windowId: 1,
        index: 0,
        url: 'chrome-extension://test-id/options.html',
      }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://github.com/tglazar/tab-echo' }),
      makeChromeTab({ id: 3, windowId: 1, index: 2, url: 'https://docs.example/' })
    );

    const winRes = await saveWindowSession(1);
    expect(winRes.session?.tabs.map((t) => t.url)).toEqual([
      'https://github.com/tglazar/tab-echo',
      'https://docs.example/',
    ]);
    expect(winRes.closedCount).toBe(0);

    const popupState = await buildPopupState(1);
    expect(popupState.savedSessions).toHaveLength(1);
    expect(popupState.savedSessions![0]!.id).toBe(winRes.session!.id);

    // Custom non-incognito window name propagates into buildPopupState and saveWindowSession default title
    state.session['tabecho_window_names_v1'] = [
      { windowId: 1, name: 'Repo Work', incognito: false, updatedAt: 100 },
    ];
    const namedPopupState = await buildPopupState(1);
    expect(namedPopupState.windowNames).toEqual({ 1: 'Repo Work' });
    const namedWinRes = await saveWindowSession(1);
    expect(namedWinRes.session?.title).toBe('Repo Work');

    const selRes = await saveAndCloseTabs([2, 2], { closeTabs: true });
    expect(selRes.session?.tabs).toHaveLength(1);
    expect(selRes.closedCount).toBe(1);
    expect(state.tabs.map((t) => t.id)).toEqual([1, 3]);
  });

  it('captures valid splitViewId in toTabSnapshot and protects Split View tabs in closeDuplicates and maybeAutoDedup', async () => {
    const { state } = setupMockChrome({
      ...DEFAULT_SETTINGS,
      autoDedup: { enabled: true, focusExisting: false },
      protectSplitView: true,
    });

    const inSplit = toTabSnapshot(
      makeChromeTab({ id: 1, url: 'https://split.example/', splitViewId: 0 })
    );
    const inPositiveSplit = toTabSnapshot(
      makeChromeTab({ id: 2, url: 'https://split.example/', splitViewId: 5 })
    );
    const notInSplit = toTabSnapshot(
      makeChromeTab({ id: 3, url: 'https://split.example/', splitViewId: -1 })
    );
    const omittedSplit = toTabSnapshot(makeChromeTab({ id: 4, url: 'https://split.example/' }));

    expect(inSplit?.splitViewId).toBe(0);
    expect(inPositiveSplit?.splitViewId).toBe(5);
    expect(notInSplit).not.toHaveProperty('splitViewId');
    expect(omittedSplit).not.toHaveProperty('splitViewId');

    state.tabs.push(
      makeChromeTab({
        id: 1,
        windowId: 1,
        index: 0,
        url: 'https://split.example/',
        splitViewId: 5,
      }),
      makeChromeTab({
        id: 2,
        windowId: 1,
        index: 1,
        url: 'https://split.example/',
        splitViewId: 5,
      }),
      makeChromeTab({ id: 3, windowId: 1, index: 2, url: 'https://split.example/' })
    );

    const closeRes = await closeDuplicates();
    expect(closeRes.closedCount).toBe(1);
    expect(closeRes.protectedCount).toBe(1);
    expect(state.tabs.map((t) => t.id)).toEqual([1, 2]);

    await maybeAutoDedup(
      makeChromeTab({ id: 4, windowId: 1, index: 3, url: 'https://split.example/', splitViewId: 8 })
    );
    expect(state.tabs.map((t) => t.id)).toEqual([1, 2]);
  });

  it('persists and normalizes splitViewId in undo history so in:split filters closed tabs accurately', async () => {
    const { state } = setupMockChrome();
    state.tabs.push(
      makeChromeTab({
        id: 1,
        windowId: 1,
        index: 0,
        url: 'https://split-zero.example/',
        splitViewId: 0,
      }),
      makeChromeTab({
        id: 2,
        windowId: 1,
        index: 1,
        url: 'https://split-five.example/',
        splitViewId: 5,
      }),
      makeChromeTab({
        id: 3,
        windowId: 1,
        index: 2,
        url: 'https://normal.example/',
        splitViewId: -1,
      })
    );

    await closeTabs([1, 2, 3]);
    const batches = await getUndoBatches(false);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.tabs.map((rec) => rec.splitViewId)).toEqual([0, 5, undefined]);

    const normalized = normalizeUndoBatches([
      {
        id: 'manual',
        createdAt: 1000,
        tabs: [
          {
            id: 'm:0',
            url: 'https://a.example/',
            windowId: 1,
            index: 0,
            pinned: false,
            groupId: -1,
            splitViewId: 0,
          },
          {
            id: 'm:1',
            url: 'https://b.example/',
            windowId: 1,
            index: 1,
            pinned: false,
            groupId: -1,
            splitViewId: -1,
          },
        ],
      },
    ]);
    expect(normalized[0]!.tabs[0]!.splitViewId).toBe(0);
    expect(normalized[0]!.tabs[1]).not.toHaveProperty('splitViewId');

    expect(
      getFilteredUndoBatches(batches, 'in:split')[0]!.records.map((r) => r.record.url)
    ).toEqual(['https://split-zero.example/', 'https://split-five.example/']);
    expect(
      getFilteredUndoBatches(batches, '-in:split')[0]!.records.map((r) => r.record.url)
    ).toEqual(['https://normal.example/']);
  });

  it('discards inactive tabs, skips active/already discarded, deduplicates IDs, and tracks failures', async () => {
    const { state, mockChrome } = setupMockChrome();
    state.tabs.push(
      makeChromeTab({ id: 1, index: 0, url: 'https://active.example/', active: true }),
      makeChromeTab({ id: 2, index: 1, url: 'https://sleep.example/', discarded: true }),
      makeChromeTab({ id: 3, index: 2, url: 'https://one.example/' }),
      makeChromeTab({ id: 4, index: 3, url: 'https://two.example/' }),
      makeChromeTab({ id: 5, index: 4, url: 'https://fail.example/' }),
      makeChromeTab({ id: 6, index: 5, url: 'https://undef.example/' })
    );

    const origDiscard = mockChrome.tabs.discard.getMockImplementation()!;
    mockChrome.tabs.discard.mockImplementation(async (tabId?: number) => {
      if (tabId === 5) throw new Error('Tab cannot be discarded');
      if (tabId === 6) return undefined;
      return origDiscard(tabId);
    });

    const empty = await discardTabs([]);
    expect(empty).toEqual({
      discardedCount: 0,
      skippedActiveCount: 0,
      skippedAlreadyDiscardedCount: 0,
      failedCount: 0,
    });

    const res = await discardTabs([1, 2, 3, 3, 4, 5, 6]);
    expect(res).toEqual({
      discardedCount: 2,
      skippedActiveCount: 1,
      skippedAlreadyDiscardedCount: 1,
      failedCount: 2,
    });
    expect(mockChrome.tabs.discard).toHaveBeenCalledTimes(4);
    expect(state.tabs.find((t) => t.url === 'https://one.example/')?.discarded).toBe(true);
    expect(state.tabs.find((t) => t.url === 'https://two.example/')?.discarded).toBe(true);
    expect(state.tabs.find((t) => t.url === 'https://active.example/')?.discarded).toBe(false);
  });

  it('discardInactiveTabs respects scope and protection settings', async () => {
    const protectedSettings: TabEchoSettings = {
      ...DEFAULT_SETTINGS,
      scope: 'window',
      protectPinned: true,
      protectAudible: true,
      protectSplitView: true,
    };
    const { state } = setupMockChrome(protectedSettings);
    state.tabs.push(
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://active.example/', active: true }),
      makeChromeTab({
        id: 2,
        windowId: 1,
        index: 1,
        url: 'https://already.example/',
        discarded: true,
      }),
      makeChromeTab({ id: 3, windowId: 1, index: 2, url: 'https://pinned.example/', pinned: true }),
      makeChromeTab({
        id: 4,
        windowId: 1,
        index: 3,
        url: 'https://audible.example/',
        audible: true,
      }),
      makeChromeTab({
        id: 5,
        windowId: 1,
        index: 4,
        url: 'https://split.example/',
        splitViewId: 7,
      }),
      makeChromeTab({ id: 6, windowId: 1, index: 5, url: 'https://normal-w1.example/' }),
      makeChromeTab({ id: 7, windowId: 2, index: 0, url: 'https://normal-w2.example/' })
    );

    const w1Res = await discardInactiveTabs(1);
    expect(w1Res).toEqual({
      discardedCount: 1,
      skippedActiveCount: 0,
      skippedAlreadyDiscardedCount: 0,
      failedCount: 0,
    });
    expect(state.tabs.find((t) => t.url === 'https://normal-w1.example/')?.discarded).toBe(true);
    expect(state.tabs.find((t) => t.url === 'https://normal-w2.example/')?.discarded).toBe(false);
    expect(state.tabs.find((t) => t.url === 'https://pinned.example/')?.discarded).toBe(false);
    expect(state.tabs.find((t) => t.url === 'https://audible.example/')?.discarded).toBe(false);
    expect(state.tabs.find((t) => t.url === 'https://split.example/')?.discarded).toBe(false);

    // Disable protections and expand scope to all windows
    state.sync[STORAGE_KEY] = {
      ...protectedSettings,
      scope: 'all-windows',
      protectPinned: false,
      protectAudible: false,
      protectSplitView: false,
    };
    const allRes = await discardInactiveTabs(1);
    expect(allRes).toEqual({
      discardedCount: 4,
      skippedActiveCount: 0,
      skippedAlreadyDiscardedCount: 0,
      failedCount: 0,
    });
    expect(state.tabs.find((t) => t.url === 'https://pinned.example/')?.discarded).toBe(true);
    expect(state.tabs.find((t) => t.url === 'https://audible.example/')?.discarded).toBe(true);
    expect(state.tabs.find((t) => t.url === 'https://split.example/')?.discarded).toBe(true);
    expect(state.tabs.find((t) => t.url === 'https://normal-w2.example/')?.discarded).toBe(true);
    expect(state.tabs.find((t) => t.url === 'https://active.example/')?.discarded).toBe(false);
  });

  it('handles unavailable discard API, unknown IDs, deterministic ordering, cache invalidation, and scope edge cases', async () => {
    const { state, mockChrome } = setupMockChrome({
      ...DEFAULT_SETTINGS,
      scope: 'window',
    });
    state.local[POPUP_CACHE_KEY] = { '1': { cachedAt: Date.now() } };
    state.tabs.push(
      makeChromeTab({ id: 10, windowId: 2, index: 1, url: 'https://w2-b.example/' }),
      makeChromeTab({ id: 11, windowId: 1, index: 2, url: 'https://w1-b.example/' }),
      makeChromeTab({ id: 12, windowId: 1, index: 1, url: 'https://w1-a.example/' }),
      makeChromeTab({
        id: 13,
        windowId: 2,
        index: 0,
        url: 'https://w2-active.example/',
        active: true,
      })
    );

    // Unknown IDs do not invalidate popup cache
    const stale = await discardTabs([999]);
    expect(stale).toEqual({
      discardedCount: 0,
      skippedActiveCount: 0,
      skippedAlreadyDiscardedCount: 0,
      failedCount: 0,
    });
    expect(mockChrome.storage.local.remove).not.toHaveBeenCalled();

    // Unavailable chrome.tabs.discard reports failedCount without crashing
    const savedDiscard = mockChrome.tabs.discard;
    (mockChrome.tabs as { discard?: unknown }).discard = undefined;
    const noApi = await discardTabs([11, 12]);
    expect(noApi).toEqual({
      discardedCount: 0,
      skippedActiveCount: 0,
      skippedAlreadyDiscardedCount: 0,
      failedCount: 2,
    });
    expect(mockChrome.storage.local.remove).not.toHaveBeenCalled();
    mockChrome.tabs.discard = savedDiscard;

    // Multi-window discard sorts deterministically by (windowId, index) and invalidates cache
    const callOrder: number[] = [];
    const origDiscard = savedDiscard.getMockImplementation()!;
    savedDiscard.mockImplementation(async (tabId?: number) => {
      if (tabId !== undefined) callOrder.push(tabId);
      return origDiscard(tabId);
    });

    const orderedRes = await discardTabs([10, 11, 12, 13]);
    expect(orderedRes).toEqual({
      discardedCount: 3,
      skippedActiveCount: 1,
      skippedAlreadyDiscardedCount: 0,
      failedCount: 0,
    });
    expect(callOrder).toEqual([12, 11, 10]);
    expect(mockChrome.storage.local.remove).toHaveBeenCalledWith(POPUP_CACHE_KEY);

    // Fallback to getFocusedWindowId() when windowId omitted + tab-group scope + active tab protection in w2
    state.tabs = [
      makeChromeTab({ id: 20, windowId: 1, index: 0, url: 'https://g1.example/', groupId: 5 }),
      makeChromeTab({
        id: 21,
        windowId: 2,
        index: 0,
        url: 'https://w2-act.example/',
        active: true,
      }),
      makeChromeTab({ id: 22, windowId: 2, index: 1, url: 'https://w2-idle.example/' }),
    ];
    state.sync[STORAGE_KEY] = { ...DEFAULT_SETTINGS, scope: 'tab-group' };
    const focusedRes = await discardInactiveTabs();
    expect(focusedRes.discardedCount).toBe(1);
    expect(state.tabs.find((t) => t.url === 'https://g1.example/')?.discarded).toBe(true);
    expect(state.tabs.find((t) => t.url === 'https://w2-idle.example/')?.discarded).toBe(false);

    state.sync[STORAGE_KEY] = { ...DEFAULT_SETTINGS, scope: 'all-windows' };
    const allWinRes = await discardInactiveTabs();
    expect(allWinRes.discardedCount).toBe(1);
    expect(state.tabs.find((t) => t.url === 'https://w2-idle.example/')?.discarded).toBe(true);
    expect(state.tabs.find((t) => t.url === 'https://w2-act.example/')?.discarded).toBe(false);
  });

  it('excludes session-ignored duplicate groups from state, closeDuplicates, badge, and auto-dedup', async () => {
    const { state, mockChrome } = setupMockChrome({
      ...DEFAULT_SETTINGS,
      autoDedup: { enabled: true, focusExisting: false },
    });
    state.tabs = [
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://a.example/', active: true }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://a.example/' }),
      makeChromeTab({ id: 3, windowId: 1, index: 2, url: 'https://b.example/' }),
      makeChromeTab({ id: 4, windowId: 1, index: 3, url: 'https://b.example/' }),
    ];

    await ignoreDuplicateGroup({
      key: 'w:1|https://a.example/',
      displayUrl: 'https://a.example/',
      hostname: 'a.example',
    });
    // Also add a stale ignored group whose tabs are no longer open
    await ignoreDuplicateGroup({
      key: 'w:1|https://gone.example/',
      displayUrl: 'https://gone.example/',
      hostname: 'gone.example',
    });

    const popupState = await buildPopupState(1);
    expect(popupState.groups.map((g) => g.key)).toEqual(['w:1|https://b.example/']);
    expect(popupState.totalDuplicateCount).toBe(1);
    expect(popupState.ignoredGroups?.map((r) => r.key)).toEqual(['w:1|https://a.example/']);
    expect(popupState.settings.whitelistDomains).toEqual([]);

    await refreshBadge(true);
    expect(mockChrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '1' });

    // highlightDuplicatesForTab and buildExportData('duplicates') skip ignored group
    const highlightRes = await highlightDuplicatesForTab(1);
    expect(highlightRes.highlightedCount).toBe(0);
    const exported = await buildExportData('duplicates', 1);
    expect(exported.groups.map((g) => g.hostname)).toEqual(['b.example']);

    // Auto-dedup skips ignored group
    const newIgnoredTab = makeChromeTab({
      id: 5,
      windowId: 1,
      index: 4,
      url: 'https://a.example/',
    });
    state.tabs.push(newIgnoredTab);
    await maybeAutoDedup(newIgnoredTab);
    expect(mockChrome.tabs.remove).not.toHaveBeenCalled();

    // closeDuplicates skips ignored group
    const closed = await closeDuplicates();
    expect(closed.closedCount).toBe(1);
    expect(state.tabs.some((t) => t.id === 1)).toBe(true);
    expect(state.tabs.some((t) => t.id === 2)).toBe(true);
    expect(state.tabs.some((t) => t.id === 4)).toBe(false);

    // Restoring ignored groups makes a.example visible again
    expect(await clearIgnoredGroups(false)).toBe(2);
    expect(await getIgnoredGroups(false)).toEqual([]);
    const restoredState = await buildPopupState(1);
    expect(restoredState.groups.map((g) => g.key)).toEqual(['w:1|https://a.example/']);
    expect(restoredState.ignoredGroups).toEqual([]);

    // In Incognito all-windows scope, duplicate keys across normal + Incognito are deduplicated
    state.sync[STORAGE_KEY] = { ...DEFAULT_SETTINGS, scope: 'all-windows' };
    state.windows = [
      { id: 1, focused: false, alwaysOnTop: false, incognito: false },
      { id: 2, focused: true, alwaysOnTop: false, incognito: true },
    ];
    state.tabs = [
      makeChromeTab({
        id: 10,
        windowId: 2,
        index: 0,
        url: 'https://dup.example/',
        incognito: true,
      }),
      makeChromeTab({
        id: 11,
        windowId: 2,
        index: 1,
        url: 'https://dup.example/',
        incognito: true,
      }),
    ];
    await ignoreDuplicateGroup({
      key: 'all:inc|https://dup.example/',
      displayUrl: 'https://dup.example/',
      hostname: 'dup.example',
      incognito: false,
    });
    await ignoreDuplicateGroup({
      key: 'all:inc|https://dup.example/',
      displayUrl: 'https://dup.example/',
      hostname: 'dup.example',
      incognito: true,
    });
    const incogPopupState = await buildPopupState(2);
    expect(incogPopupState.ignoredGroups).toHaveLength(1);
    expect(incogPopupState.ignoredGroups?.[0]?.key).toBe('all:inc|https://dup.example/');
  });

  it('strictly partitions normal and Incognito profiles in all-windows state, badge, auto-dedup, close, and discard', async () => {
    const { state, mockChrome } = setupMockChrome({
      ...DEFAULT_SETTINGS,
      scope: 'all-windows',
      autoDedup: { enabled: true, focusExisting: false },
    });
    state.windows = [
      { id: 1, focused: true, alwaysOnTop: false, incognito: false },
      { id: 2, focused: false, alwaysOnTop: false, incognito: true },
    ];
    state.tabs = [
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://shared.example/', active: true }),
      makeChromeTab({ id: 2, windowId: 1, index: 1, url: 'https://shared.example/' }),
      makeChromeTab({ id: 3, windowId: 1, index: 2, url: 'https://normal-only.example/' }),
      makeChromeTab({
        id: 10,
        windowId: 2,
        index: 0,
        url: 'https://shared.example/',
        incognito: true,
        active: true,
      }),
      makeChromeTab({
        id: 11,
        windowId: 2,
        index: 1,
        url: 'https://shared.example/',
        incognito: true,
      }),
      makeChromeTab({
        id: 12,
        windowId: 2,
        index: 2,
        url: 'https://incog-only.example/',
        incognito: true,
      }),
    ];

    // Normal popup sees only normal tabs & groups
    const normalState = await buildPopupState(1);
    expect(normalState.allTabs.map((t) => t.id)).toEqual([1, 2, 3]);
    expect(normalState.groups.map((g) => g.key)).toEqual(['all|https://shared.example/']);
    expect(normalState.totalDuplicateCount).toBe(1);
    expect(normalState.allWindowsDuplicateCount).toBe(1);

    // Incognito popup sees only Incognito tabs & groups
    const incogState = await buildPopupState(2);
    expect(incogState.allTabs.map((t) => t.id)).toEqual([10, 11, 12]);
    expect(incogState.groups.map((g) => g.key)).toEqual(['all:inc|https://shared.example/']);
    expect(incogState.totalDuplicateCount).toBe(1);
    expect(incogState.allWindowsDuplicateCount).toBe(1);

    // Badge count for focused normal window ignores Incognito duplicates
    mockChrome.windows.getLastFocused.mockResolvedValueOnce(state.windows[0]!);
    await refreshBadge(true);
    expect(mockChrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '1' });

    // Badge count for focused Incognito window ignores normal duplicates
    mockChrome.windows.getLastFocused.mockResolvedValueOnce(state.windows[1]!);
    await refreshBadge(true);
    expect(mockChrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '1' });

    // Auto-dedup does not close a new Incognito tab that matches a normal-only tab (and vice versa)
    const newIncogTab = makeChromeTab({
      id: 20,
      windowId: 2,
      index: 3,
      url: 'https://normal-only.example/',
      incognito: true,
    });
    state.tabs.push(newIncogTab);
    await maybeAutoDedup(newIncogTab);
    expect(mockChrome.tabs.remove).not.toHaveBeenCalled();

    const newNormalTab = makeChromeTab({
      id: 21,
      windowId: 1,
      index: 3,
      url: 'https://incog-only.example/',
      incognito: false,
    });
    state.tabs.push(newNormalTab);
    await maybeAutoDedup(newNormalTab);
    expect(mockChrome.tabs.remove).not.toHaveBeenCalled();

    // Ignoring normal all| group does NOT hide Incognito all:inc| group in export
    await ignoreDuplicateGroup({
      key: 'all|https://shared.example/',
      displayUrl: 'https://shared.example/',
      hostname: 'shared.example',
      incognito: false,
    });
    const incogExport = await buildExportData('duplicates', 2);
    expect(incogExport.groups.map((g) => g.key)).toEqual(['all:inc|https://shared.example/']);
    const normalExport = await buildExportData('duplicates', 1);
    expect(normalExport.groups).toEqual([]);

    // Clear ignored normal group, then verify closeDuplicates partitions by focused window profile
    await clearIgnoredGroups(false);
    mockChrome.windows.getLastFocused.mockResolvedValue(state.windows[0]!);
    const closedNormal = await closeDuplicates();
    expect(closedNormal.closedCount).toBe(1);
    expect(state.tabs.some((t) => t.id === 2)).toBe(false);
    expect(state.tabs.some((t) => t.id === 11)).toBe(true);

    // discardInactiveTabs from normal window in all-windows scope only discards normal tabs
    const discardRes = await discardInactiveTabs(1);
    expect(discardRes.discardedCount).toBe(2);
    expect(state.tabs.find((t) => t.url === 'https://normal-only.example/')?.discarded).toBe(true);
    expect(
      state.tabs.find((t) => t.url === 'https://incog-only.example/' && !t.incognito)?.discarded
    ).toBe(true);
    expect(
      state.tabs.find((t) => t.url === 'https://incog-only.example/' && t.incognito)?.discarded
    ).toBe(false);
    expect(state.tabs.filter((t) => t.incognito).every((t) => !t.discarded)).toBe(true);
  });

  it('closes all unprotected tabs from exact domain with undo batch and strict Incognito isolation', async () => {
    const { state, mockChrome } = setupMockChrome(DEFAULT_SETTINGS);
    state.windows = [
      { id: 1, focused: true, alwaysOnTop: false, incognito: false },
      { id: 2, focused: false, alwaysOnTop: false, incognito: true },
    ];
    state.tabs = [
      makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://www.docs.google.com/a' }),
      makeChromeTab({
        id: 2,
        windowId: 1,
        index: 1,
        url: 'https://docs.google.com/b',
        pinned: true,
      }),
      makeChromeTab({ id: 3, windowId: 1, index: 2, url: 'https://mail.google.com/c' }),
      makeChromeTab({ id: 4, windowId: 1, index: 3, url: 'https://docs.google.com/d' }),
      makeChromeTab({
        id: 5,
        windowId: 2,
        index: 0,
        url: 'https://docs.google.com/private',
        incognito: true,
      }),
    ];

    const res = await closeDomainTabs('www.docs.google.com', 1);
    expect(res.domain).toBe('docs.google.com');
    expect(res.closedCount).toBe(2);
    expect(res.protectedCount).toBe(1);
    expect(res.undoBatchId).toBeDefined();
    expect(state.tabs.map((t) => t.id)).toEqual([2, 3, 5]);

    const batches = await getUndoBatches(false);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.source).toBe('bulk');
    expect(batches[0]?.tabs.map((t) => t.url)).toEqual([
      'https://www.docs.google.com/a',
      'https://docs.google.com/d',
    ]);

    // When only protected tabs remain, returns closedCount: 0 and protectedCount: 1
    const second = await closeDomainTabs('docs.google.com', 1);
    expect(second).toEqual({
      domain: 'docs.google.com',
      closedCount: 0,
      protectedCount: 1,
    });
    expect(mockChrome.tabs.remove).toHaveBeenCalledTimes(1);

    // Incognito window closes only its own Incognito tab (even in all-windows scope)
    state.sync[STORAGE_KEY] = { ...DEFAULT_SETTINGS, scope: 'all-windows' };
    state.tabs.push(
      makeChromeTab({ id: 6, windowId: 1, index: 4, url: 'https://docs.google.com/normal' })
    );
    const incogRes = await closeDomainTabs('docs.google.com', 2);
    expect(incogRes.closedCount).toBe(1);
    expect(incogRes.protectedCount).toBe(0);
    expect(state.tabs.some((t) => t.id === 5)).toBe(false);
    expect(state.tabs.some((t) => t.id === 6)).toBe(true);
  });

  it('includes autoSnapshots in buildPopupState payload', async () => {
    invalidateAutoSnapshotsCache();
    const { state } = setupMockChrome(DEFAULT_SETTINGS);
    state.local['tabecho_auto_snapshots_v1'] = [
      {
        id: 'snap-bg-1',
        createdAt: 1234,
        reason: 'auto',
        signature: '00000001:00000002',
        windowCount: 1,
        tabCount: 1,
        windows: [
          {
            tabs: [{ id: 'snap-bg-1:w0:0', url: 'https://snapshot.example/', pinned: false }],
          },
        ],
      },
    ];
    state.tabs = [makeChromeTab({ id: 1, windowId: 1, index: 0, url: 'https://open.example/' })];

    const popupState = await buildPopupState(1);
    expect(popupState.autoSnapshots).toHaveLength(1);
    expect(popupState.autoSnapshots?.[0]?.id).toBe('snap-bg-1');
  });
});
