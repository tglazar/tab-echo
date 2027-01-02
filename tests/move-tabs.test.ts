import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  buildPopupState,
  moveTabsToGroup,
  moveTabsToNewWindow,
  moveTabsToWindow,
} from '../src/background/actions';
import { buildMoveMenuModel } from '../src/popup/move-menu';
import { setLocale } from '../src/shared/i18n';
import { DEFAULT_SETTINGS, STORAGE_KEY } from '../src/shared/settings';
import { POPUP_CACHE_KEY, type PopupStatePayload, type TabSnapshot } from '../src/shared/types';

function makeChromeTab(
  overrides: Partial<chrome.tabs.Tab> & { id: number; windowId: number; index: number }
): chrome.tabs.Tab {
  return {
    url: `https://tab${overrides.id}.example/`,
    title: `Tab ${overrides.id}`,
    active: false,
    pinned: false,
    audible: false,
    highlighted: false,
    incognito: false,
    selected: false,
    discarded: false,
    autoDiscardable: true,
    frozen: false,
    groupId: -1,
    ...overrides,
  };
}

function makeTabSnap(
  overrides: Partial<TabSnapshot> & { id: number; windowId: number }
): TabSnapshot {
  return {
    index: overrides.id,
    url: `https://tab${overrides.id}.example/`,
    title: `Tab ${overrides.id}`,
    active: false,
    pinned: false,
    audible: false,
    incognito: false,
    groupId: -1,
    ...overrides,
  };
}

describe('background move tabs engines', () => {
  let windows: chrome.windows.Window[];
  let tabs: chrome.tabs.Tab[];
  let groups: chrome.tabGroups.TabGroup[];
  let calls: string[];
  let localRemoveMock: ReturnType<typeof vi.fn>;
  let windowCreateMock: ReturnType<typeof vi.fn>;
  let tabUpdateMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    windows = [
      { id: 1, focused: true, incognito: false, alwaysOnTop: false, type: 'normal' },
      { id: 2, focused: false, incognito: false, alwaysOnTop: false, type: 'normal' },
      { id: 3, focused: false, incognito: true, alwaysOnTop: false, type: 'normal' },
    ];
    tabs = [
      makeChromeTab({ id: 10, windowId: 1, index: 0, pinned: true }),
      makeChromeTab({ id: 11, windowId: 1, index: 1 }),
      makeChromeTab({ id: 12, windowId: 2, index: 0, groupId: 7 }),
      makeChromeTab({ id: 13, windowId: 2, index: 1 }),
      makeChromeTab({ id: 14, windowId: 3, index: 0, incognito: true }),
    ];
    groups = [
      { id: 7, windowId: 2, title: 'Docs', color: 'blue', collapsed: false, shared: false },
      { id: 8, windowId: 3, title: 'Private', color: 'purple', collapsed: false, shared: false },
    ];
    calls = [];
    localRemoveMock = vi.fn(async () => {});
    windowCreateMock = vi.fn(async (opts: chrome.windows.CreateData) => {
      calls.push(`windows.create:${opts.tabId}:${Boolean(opts.incognito)}`);
      const win: chrome.windows.Window = {
        id: 99,
        focused: true,
        incognito: Boolean(opts.incognito),
        alwaysOnTop: false,
        type: 'normal',
      };
      windows.push(win);
      return win;
    });
    tabUpdateMock = vi.fn(async (id: number, props: chrome.tabs.UpdateProperties) => {
      calls.push(`tabs.update:${id}:pinned=${String(props.pinned)}`);
      return { id };
    });

    vi.stubGlobal('chrome', {
      storage: {
        local: {
          remove: localRemoveMock,
        },
      },
      windows: {
        WINDOW_ID_NONE: -1,
        get: vi.fn(async (id: number) => {
          const found = windows.find((w) => w.id === id);
          if (!found) throw new Error('Not found');
          return found;
        }),
        getAll: vi.fn(async () => windows),
        create: windowCreateMock,
        update: vi.fn(async (id: number) => ({ id })),
      },
      tabs: {
        query: vi.fn(async () => tabs),
        move: vi.fn(async (ids: number | number[], props: chrome.tabs.MoveProperties) => {
          calls.push(`tabs.move:${JSON.stringify(ids)}->w${props.windowId}`);
          return [];
        }),
        update: tabUpdateMock,
        group: vi.fn(async (opts: chrome.tabs.GroupOptions) => {
          calls.push(`tabs.group:${JSON.stringify(opts.tabIds)}->g${opts.groupId}`);
          return opts.groupId ?? 1;
        }),
      },
      tabGroups: {
        TAB_GROUP_ID_NONE: -1,
        get: vi.fn(async (id: number) => {
          const g = groups.find((item) => item.id === id);
          if (!g) throw new Error('Not found');
          return g;
        }),
        query: vi.fn(async () => groups),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('detaches tabs to a new window, preserves pinned state, and isolates incognito tabs', async () => {
    const res = await moveTabsToNewWindow([10, 11, 14]);
    expect(res).toEqual({
      movedCount: 2,
      windowId: 99,
      skippedIncognitoMismatchCount: 1,
    });
    expect(windowCreateMock).toHaveBeenCalledWith({ tabId: 10, incognito: false, focused: true });
    expect(tabUpdateMock).toHaveBeenCalledWith(10, { pinned: true });
    expect(localRemoveMock).toHaveBeenCalledWith(POPUP_CACHE_KEY);
    expect(calls).toContain('tabs.move:[11]->w99');
  });

  it('moves tabs to an existing normal window while blocking incognito crossing and missing windows', async () => {
    const res = await moveTabsToWindow([10, 11, 13, 14], 2);
    expect(res).toEqual({
      movedCount: 2,
      windowId: 2,
      skippedIncognitoMismatchCount: 1,
    });
    expect(calls.indexOf('tabs.move:10->w2')).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf('tabs.update:10:pinned=true')).toBeGreaterThan(
      calls.indexOf('tabs.move:10->w2')
    );
    expect(calls).toContain('tabs.move:[11]->w2');
    expect(localRemoveMock).toHaveBeenCalledWith(POPUP_CACHE_KEY);

    expect(await moveTabsToWindow([11], 999)).toEqual({
      movedCount: 0,
      skippedIncognitoMismatchCount: 0,
    });
  });

  it('moves cross-window tabs BEFORE calling chrome.tabs.group, skips pinned, and isolates incognito', async () => {
    const res = await moveTabsToGroup([10, 11, 12, 13, 14], 7);
    expect(res).toEqual({
      movedCount: 2,
      groupId: 7,
      skippedPinnedCount: 1,
      skippedIncognitoMismatchCount: 1,
    });
    const moveIdx = calls.indexOf('tabs.move:[11]->w2');
    const groupIdx = calls.indexOf('tabs.group:[11,13]->g7');
    expect(moveIdx).toBeGreaterThanOrEqual(0);
    expect(groupIdx).toBeGreaterThan(moveIdx);
    expect(localRemoveMock).toHaveBeenCalledWith(POPUP_CACHE_KEY);

    // Normal tab cannot enter Incognito group
    const blocked = await moveTabsToGroup([11], 8);
    expect(blocked).toEqual({
      movedCount: 0,
      groupId: 8,
      skippedPinnedCount: 0,
      skippedIncognitoMismatchCount: 1,
    });

    // If tabs.group fails after moving cross-window tabs, invalidate cache and omit groupId
    localRemoveMock.mockClear();
    vi.mocked(chrome.tabs.group).mockRejectedValueOnce(new Error('group failed'));
    const failed = await moveTabsToGroup([11], 7);
    expect(failed).toEqual({
      movedCount: 0,
      skippedPinnedCount: 0,
      skippedIncognitoMismatchCount: 0,
    });
    expect(failed).not.toHaveProperty('groupId');
    expect(localRemoveMock).toHaveBeenCalledWith(POPUP_CACHE_KEY);
  });

  it('exposes other normal profile windows and their groups in buildMoveMenuModel under default scope window', async () => {
    setLocale('en');
    // Add a popup/app window (must be excluded from Move menu)
    windows.push({ id: 4, focused: false, incognito: false, alwaysOnTop: false, type: 'popup' });
    tabs.push(makeChromeTab({ id: 15, windowId: 4, index: 0 }));

    const storage = chrome.storage as unknown as Record<string, unknown>;
    storage.sync = {
      get: vi.fn(async (key: string) =>
        key === STORAGE_KEY
          ? { [STORAGE_KEY]: { ...structuredClone(DEFAULT_SETTINGS), scope: 'window' } }
          : {}
      ),
    };
    storage.session = {
      get: vi.fn(async () => ({})),
    };
    storage.local = {
      ...(storage.local as Record<string, unknown>),
      get: vi.fn(async () => ({})),
    };

    const state = await buildPopupState(1);
    expect(state.settings.scope).toBe('window');
    // allTabs stays scoped to window 1, while profileWindows includes normal same-profile window 2 (not popup 4 or incognito 3)
    expect(state.allTabs.every((t) => t.windowId === 1)).toBe(true);
    expect(state.profileWindows?.map((w) => w.id)).toEqual([1, 2]);
    expect(state.profileTabGroups?.map((g) => g.id)).toEqual([7]);

    const selected = state.allTabs.filter((t) => t.id === 11);
    const model = buildMoveMenuModel(state, selected, new Map([[1, 'Current window']]));
    expect(model.otherWindows.map((w) => ({ id: w.windowId, count: w.tabCount }))).toEqual([
      { id: 2, count: 2 },
    ]);
    expect(model.existingGroups.map((g) => g.groupId)).toEqual([7]);
    expect(model.existingGroups[0]?.showWindowLabel).toBe(true);
  });
});

describe('buildMoveMenuModel', () => {
  it('excludes windows/groups already containing all selected tabs and disables grouping for pinned-only selection', () => {
    setLocale('en');
    const t1 = makeTabSnap({ id: 1, windowId: 1, groupId: 10 });
    const t2 = makeTabSnap({ id: 2, windowId: 1, pinned: true });
    const t3 = makeTabSnap({ id: 3, windowId: 2, groupId: 20 });
    const data: PopupStatePayload = {
      settings: structuredClone(DEFAULT_SETTINGS),
      currentWindowId: 1,
      activeTabId: 1,
      groups: [],
      totalDuplicateCount: 0,
      allWindowsDuplicateCount: 0,
      allTabs: [t1, t2, t3],
      tabGroups: [
        { id: 10, windowId: 1, title: 'Work', color: 'blue', collapsed: false },
        { id: 20, windowId: 2, title: '', color: 'green', collapsed: false },
      ],
    };
    const labels = new Map<number, string>([
      [1, 'Current window'],
      [2, 'Window 2'],
    ]);

    const model = buildMoveMenuModel(data, [t1], labels);
    expect(model.canMoveToNewWindow).toBe(true);
    expect(model.canCreateNewGroup).toBe(true);
    expect(model.otherWindows.map((w) => w.windowId)).toEqual([2]);
    // Group 10 already contains the sole unpinned selected tab
    expect(model.existingGroups.map((g) => g.groupId)).toEqual([20]);
    expect(model.existingGroups[0]?.title).toBe('Untitled group');
    expect(model.existingGroups[0]?.showWindowLabel).toBe(true);

    const pinnedOnly = buildMoveMenuModel(data, [t2], labels);
    expect(pinnedOnly.canMoveToNewWindow).toBe(true);
    expect(pinnedOnly.canCreateNewGroup).toBe(false);
    expect(pinnedOnly.existingGroups.map((g) => g.groupId)).toEqual([10, 20]);
  });
});
