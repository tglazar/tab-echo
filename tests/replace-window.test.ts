import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { saveWindowSession, undoReplaceWindowSession } from '../src/background/actions';
import { LOCAL_SAVED_SESSIONS_KEY, getSavedSessions } from '../src/background/sessions';
import { SESSION_WINDOW_NAMES_KEY, getWindowName } from '../src/background/window-names';
import { DEFAULT_SETTINGS, STORAGE_KEY } from '../src/shared/settings';
import { MAX_SAVED_SESSIONS, MAX_TABS_PER_SESSION, type SavedSession } from '../src/shared/types';

interface MockTab extends chrome.tabs.Tab {
  id: number;
  windowId: number;
  index: number;
  url: string;
}

describe('replace window with session and undo', () => {
  let localStore: Record<string, unknown>;
  let sessionStore: Record<string, unknown>;
  let syncStore: Record<string, unknown>;
  let windows: chrome.windows.Window[];
  let tabs: MockTab[];
  let groups: chrome.tabGroups.TabGroup[];
  let removedWindowIds: number[];
  let removedTabIds: number[];
  let createdWindows: Array<{ id: number; url?: string }>;
  let nextTabId: number;
  let nextWindowId: number;

  beforeEach(() => {
    localStore = {};
    sessionStore = {};
    syncStore = { [STORAGE_KEY]: structuredClone(DEFAULT_SETTINGS) };
    windows = [
      { id: 1, focused: true, incognito: false, alwaysOnTop: false, type: 'normal' },
      { id: 2, focused: false, incognito: false, alwaysOnTop: false, type: 'normal' },
    ];
    tabs = [
      {
        id: 10,
        windowId: 1,
        index: 0,
        url: 'https://alpha.example/',
        title: 'Alpha',
        active: true,
        pinned: false,
        audible: false,
        highlighted: false,
        incognito: false,
        selected: false,
        discarded: false,
        autoDiscardable: true,
        frozen: false,
        groupId: -1,
      },
      {
        id: 11,
        windowId: 1,
        index: 1,
        url: 'https://beta.example/',
        title: 'Beta',
        active: false,
        pinned: false,
        audible: false,
        highlighted: false,
        incognito: false,
        selected: false,
        discarded: false,
        autoDiscardable: true,
        frozen: false,
        groupId: 5,
      },
    ];
    groups = [
      {
        id: 5,
        windowId: 1,
        title: 'Work',
        color: 'blue',
        collapsed: false,
        shared: false,
      },
    ];
    removedWindowIds = [];
    removedTabIds = [];
    createdWindows = [];
    nextTabId = 500;
    nextWindowId = 100;

    vi.stubGlobal('chrome', {
      runtime: {
        getURL: vi.fn((path: string) => `chrome-extension://test-id/${path}`),
      },
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: localStore[key] })),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(localStore, items);
          }),
          remove: vi.fn(async (key: string | string[]) => {
            for (const k of Array.isArray(key) ? key : [key]) delete localStore[k];
          }),
        },
        session: {
          get: vi.fn(async (key: string) => ({ [key]: sessionStore[key] })),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(sessionStore, items);
          }),
          remove: vi.fn(async (key: string | string[]) => {
            for (const k of Array.isArray(key) ? key : [key]) delete sessionStore[k];
          }),
        },
        sync: {
          get: vi.fn(async (key: string) => ({ [key]: syncStore[key] })),
        },
      },
      action: {
        setBadgeText: vi.fn(async () => {}),
        setBadgeBackgroundColor: vi.fn(async () => {}),
        setTitle: vi.fn(async () => {}),
      },
      windows: {
        WINDOW_ID_NONE: -1,
        getAll: vi.fn(async () => windows),
        getLastFocused: vi.fn(async () => windows[0]),
        get: vi.fn(async (id: number) => {
          const found = windows.find((w) => w.id === id);
          if (!found) throw new Error('Window not found');
          return found;
        }),
        create: vi.fn(async (opts: chrome.windows.CreateData) => {
          const winId = nextWindowId++;
          const tabId = nextTabId++;
          const newWin: chrome.windows.Window = {
            id: winId,
            focused: true,
            incognito: false,
            alwaysOnTop: false,
            type: 'normal',
          };
          windows.push(newWin);
          const url = typeof opts.url === 'string' ? opts.url : 'chrome://newtab/';
          const firstTab: MockTab = {
            id: tabId,
            windowId: winId,
            index: 0,
            url,
            title: url,
            active: true,
            pinned: false,
            audible: false,
            highlighted: false,
            incognito: false,
            selected: false,
            discarded: false,
            autoDiscardable: true,
            frozen: false,
            groupId: -1,
          };
          tabs.push(firstTab);
          createdWindows.push({ id: winId, url });
          return { ...newWin, tabs: [firstTab] };
        }),
        remove: vi.fn(async (id: number) => {
          removedWindowIds.push(id);
          windows = windows.filter((w) => w.id !== id);
          tabs = tabs.filter((t) => t.windowId !== id);
        }),
        update: vi.fn(async (id: number) => ({ id })),
      },
      tabs: {
        query: vi.fn(async (info?: chrome.tabs.QueryInfo) =>
          tabs.filter((t) => info?.windowId === undefined || t.windowId === info.windowId)
        ),
        create: vi.fn(async (opts: chrome.tabs.CreateProperties) => {
          const id = nextTabId++;
          const winId = opts.windowId ?? 1;
          const created: MockTab = {
            id,
            windowId: winId,
            index: tabs.filter((t) => t.windowId === winId).length,
            url: opts.url ?? 'chrome://newtab/',
            title: opts.url ?? 'New Tab',
            active: Boolean(opts.active),
            pinned: Boolean(opts.pinned),
            audible: false,
            highlighted: false,
            incognito: false,
            selected: false,
            discarded: false,
            autoDiscardable: true,
            frozen: false,
            groupId: -1,
          };
          tabs.push(created);
          return created;
        }),
        remove: vi.fn(async (ids: number | number[]) => {
          const list = Array.isArray(ids) ? ids : [ids];
          removedTabIds.push(...list);
          const idSet = new Set(list);
          tabs = tabs.filter((t) => !idSet.has(t.id));
        }),
        update: vi.fn(async (id: number) => ({ id })),
        group: vi.fn(async () => 42),
      },
      tabGroups: {
        TAB_GROUP_ID_NONE: -1,
        query: vi.fn(async () => groups),
        update: vi.fn(async () => ({})),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('closes window when other normal windows exist, inherits & clears custom name, and undo recreates window', async () => {
    sessionStore[SESSION_WINDOW_NAMES_KEY] = [
      { windowId: 1, name: 'Sprint Window', incognito: false, updatedAt: 100 },
    ];

    const res = await saveWindowSession(1, { closeWindow: true });
    expect(res.closedWindow).toBe(true);
    expect(res.replacedWithNewTab).toBe(false);
    expect(res.previousWindowName).toBe('Sprint Window');
    expect(res.session?.title).toBe('Sprint Window');
    expect(res.session?.tabs).toHaveLength(2);
    expect(removedWindowIds).toEqual([1]);
    expect(await getWindowName(1, false)).toBeUndefined();

    const undone = await undoReplaceWindowSession({
      sessionId: res.session!.id,
      closedWindow: true,
      replacedWithNewTab: false,
      previousWindowName: res.previousWindowName,
      targetWindowId: 1,
    });
    expect(undone.restoredCount).toBe(2);
    expect(undone.deletedSession).toBe(true);
    expect(undone.windowsCreated).toBe(1);
    const recreatedId = createdWindows[0]!.id;
    expect(await getWindowName(recreatedId, false)).toBe('Sprint Window');
    expect(await getSavedSessions()).toHaveLength(0);
  });

  it('leaves a newtab open on the last normal window and undo restores tabs & removes starter tab', async () => {
    windows = [{ id: 1, focused: true, incognito: false, alwaysOnTop: false, type: 'normal' }];
    sessionStore[SESSION_WINDOW_NAMES_KEY] = [
      { windowId: 1, name: 'Last Window', incognito: false, updatedAt: 100 },
    ];

    const res = await saveWindowSession(1, { closeWindow: true });
    expect(res.closedWindow).toBe(false);
    expect(res.replacedWithNewTab).toBe(true);
    expect(res.previousWindowName).toBe('Last Window');
    expect(removedWindowIds).toEqual([]);
    expect(tabs.filter((t) => t.windowId === 1)).toHaveLength(1);
    expect(tabs.find((t) => t.windowId === 1)?.url).toBe('chrome://newtab/');
    const starterId = tabs.find((t) => t.windowId === 1)!.id;
    expect(await getWindowName(1, false)).toBeUndefined();

    const undone = await undoReplaceWindowSession({
      sessionId: res.session!.id,
      closedWindow: false,
      replacedWithNewTab: true,
      previousWindowName: res.previousWindowName,
      targetWindowId: 1,
    });
    expect(undone.restoredCount).toBe(2);
    expect(undone.deletedSession).toBe(true);
    expect(removedTabIds).toContain(starterId);
    expect(await getWindowName(1, false)).toBe('Last Window');
    expect(await getSavedSessions()).toHaveLength(0);
  });

  it('keeps window open when options.html or >200 savable tabs are present', async () => {
    tabs.push({
      id: 99,
      windowId: 1,
      index: 2,
      url: 'chrome-extension://test-id/options.html',
      title: 'Options',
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
    });

    const withOptions = await saveWindowSession(1, { closeWindow: true });
    expect(withOptions.closedWindow).toBe(false);
    expect(withOptions.replacedWithNewTab).toBe(false);
    expect(removedWindowIds).toEqual([]);
    expect(tabs.some((t) => t.id === 99)).toBe(true);

    // Unsavable non-blank tab (e.g. view-source:) must prevent windows.remove
    tabs = [
      {
        id: 97,
        windowId: 1,
        index: 0,
        url: 'https://keep-saved.example/',
        title: 'Keep Saved',
        active: true,
        pinned: false,
        audible: false,
        highlighted: false,
        incognito: false,
        selected: false,
        discarded: false,
        autoDiscardable: true,
        frozen: false,
        groupId: -1,
      },
      {
        id: 98,
        windowId: 1,
        index: 1,
        url: 'view-source:https://example.com/',
        title: 'Source',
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
      },
    ];
    const withUnsavable = await saveWindowSession(1, { closeWindow: true });
    expect(withUnsavable.closedWindow).toBe(false);
    expect(withUnsavable.replacedWithNewTab).toBe(false);
    expect(removedWindowIds).toEqual([]);
    expect(tabs.some((t) => t.id === 98)).toBe(true);

    // >200 savable tabs case
    tabs = Array.from({ length: MAX_TABS_PER_SESSION + 2 }, (_, idx) => ({
      id: 1000 + idx,
      windowId: 1,
      index: idx,
      url: `https://bulk${idx}.example/`,
      title: `Bulk ${idx}`,
      active: idx === 0,
      pinned: false,
      audible: false,
      highlighted: false,
      incognito: false,
      selected: false,
      discarded: false,
      autoDiscardable: true,
      frozen: false,
      groupId: -1,
    }));
    const withOverflow = await saveWindowSession(1, { closeWindow: true });
    expect(withOverflow.closedWindow).toBe(false);
    expect(withOverflow.truncatedTabCount).toBe(2);
    expect(removedWindowIds).toEqual([]);
    expect(tabs).toHaveLength(2);
  });

  it('hard-blocks incognito windows and aborts safely when all 200 session slots are pinned', async () => {
    windows = [
      { id: 1, focused: true, incognito: true, alwaysOnTop: false, type: 'normal' },
      { id: 2, focused: false, incognito: false, alwaysOnTop: false, type: 'normal' },
    ];
    tabs = tabs.map((t) => ({ ...t, incognito: true }));

    const incRes = await saveWindowSession(1, { closeWindow: true });
    expect(incRes.session).toBeUndefined();
    expect(incRes.skippedIncognitoCount).toBe(2);
    expect(removedWindowIds).toEqual([]);
    expect(removedTabIds).toEqual([]);

    // Pinned limit protection
    windows = [
      { id: 1, focused: true, incognito: false, alwaysOnTop: false, type: 'normal' },
      { id: 2, focused: false, incognito: false, alwaysOnTop: false, type: 'normal' },
    ];
    tabs = tabs.map((t) => ({ ...t, incognito: false }));
    const allPinned: SavedSession[] = Array.from({ length: MAX_SAVED_SESSIONS }, (_, idx) => ({
      id: `pin-${idx}`,
      title: `Pinned ${idx}`,
      createdAt: idx,
      updatedAt: idx,
      pinned: true,
      tabs: [{ id: `pt-${idx}`, url: `https://p${idx}.example/`, pinned: false }],
    }));
    localStore[LOCAL_SAVED_SESSIONS_KEY] = allPinned;

    const pinnedRes = await saveWindowSession(1, { closeWindow: true });
    expect(pinnedRes.limitReachedPinned).toBe(true);
    expect(removedWindowIds).toEqual([]);
    expect(removedTabIds).toEqual([]);
  });

  it('does not delete session when undo target is missing or restore fails', async () => {
    const missing = await undoReplaceWindowSession({
      sessionId: 'does-not-exist',
      closedWindow: true,
      replacedWithNewTab: false,
    });
    expect(missing).toEqual({ restoredCount: 0, deletedSession: false, windowsCreated: 0 });

    const session: SavedSession = {
      id: 's-keep',
      title: 'Keep Me',
      createdAt: 1000,
      updatedAt: 1000,
      tabs: [{ id: 't1', url: 'https://keep.example/', pinned: false }],
    };
    localStore[LOCAL_SAVED_SESSIONS_KEY] = [session];
    vi.mocked(chrome.windows.create).mockRejectedValue(new Error('Window create failed'));

    const failed = await undoReplaceWindowSession({
      sessionId: session.id,
      closedWindow: true,
      replacedWithNewTab: false,
    });
    expect(failed).toEqual({ restoredCount: 0, deletedSession: false, windowsCreated: 0 });
    expect((await getSavedSessions()).map((s) => s.id)).toEqual(['s-keep']);
  });
});
