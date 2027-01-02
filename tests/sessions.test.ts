import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  LOCAL_SAVED_SESSIONS_KEY,
  MAX_SAVED_SESSIONS,
  MAX_TABS_PER_SESSION,
  capSavedSessions,
  compareSavedSessions,
  deleteSavedSession,
  deleteSavedSessions,
  getSavedSessions,
  importSavedSessions,
  normalizeSavedSessions,
  reinsertSavedSession,
  renameSavedSession,
  restoreSavedSession,
  saveTabsAsSession,
  setSavedSessionPinned,
  suggestSessionTitle,
} from '../src/background/sessions';
import { isRecentlyRestoredTab } from '../src/background/undo';
import { DEFAULT_SETTINGS, STORAGE_KEY } from '../src/shared/settings';
import {
  DEFAULT_LAZY_RESTORE_THRESHOLD,
  POPUP_CACHE_KEY,
  type SavedSession,
  type TabEchoSettings,
  type TabSnapshot,
} from '../src/shared/types';
import { isSavableTabUrl } from '../src/shared/url-normalizer';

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

describe('saved sessions helpers', () => {
  it('validates savable URLs and rejects unsafe or blank/destructive URLs', () => {
    expect(isSavableTabUrl('https://github.com/tglazar/tab-echo')).toBe(true);
    expect(isSavableTabUrl('http://localhost:3000/test')).toBe(true);
    expect(isSavableTabUrl('chrome://settings')).toBe(true);
    expect(isSavableTabUrl('')).toBe(false);
    expect(isSavableTabUrl('   ')).toBe(false);
    expect(isSavableTabUrl('not-a-url')).toBe(false);
    expect(isSavableTabUrl('about:blank')).toBe(false);
    expect(isSavableTabUrl('chrome://newtab')).toBe(false);
    expect(isSavableTabUrl('chrome://new-tab-page/')).toBe(false);
    expect(isSavableTabUrl('javascript:alert(1)')).toBe(false);
    expect(isSavableTabUrl('data:text/html,<h1>x</h1>')).toBe(false);
    expect(isSavableTabUrl('vbscript:msgbox(1)')).toBe(false);
    expect(isSavableTabUrl('blob:https://example.com/123')).toBe(false);
    expect(isSavableTabUrl('chrome://quit')).toBe(false);
    expect(isSavableTabUrl('chrome://crash')).toBe(false);
    expect(isSavableTabUrl('edge://restart')).toBe(false);
  });

  it('suggests concise session titles preferring HTTP(S) hostnames over internal schemes', () => {
    expect(
      suggestSessionTitle(
        [makeTab({ id: 1, url: 'https://github.com/tglazar/tab-echo', title: 'TabEcho Repo' })],
        'Fallback'
      )
    ).toBe('TabEcho Repo');

    expect(
      suggestSessionTitle(
        [
          makeTab({ id: 1, url: 'https://github.com/a' }),
          makeTab({ id: 2, url: 'https://www.github.com/b' }),
        ],
        'Fallback'
      )
    ).toBe('github.com');

    expect(
      suggestSessionTitle(
        [
          makeTab({ id: 1, url: 'chrome://settings' }),
          makeTab({ id: 2, url: 'https://github.com/a' }),
        ],
        'Fallback'
      )
    ).toBe('github.com');

    expect(
      suggestSessionTitle(
        [
          makeTab({ id: 1, url: 'https://github.com/a' }),
          makeTab({ id: 2, url: 'https://docs.google.com/doc' }),
          makeTab({ id: 3, url: 'https://example.org/' }),
        ],
        'Fallback'
      )
    ).toBe('github.com + 2');

    expect(
      suggestSessionTitle([makeTab({ id: 1, url: 'chrome://settings', title: '' })], 'Saved')
    ).toBe('settings');
    expect(suggestSessionTitle([makeTab({ id: 1, url: 'not-a-url', title: '' })], 'Saved')).toBe(
      'Saved'
    );
  });

  it('normalizes malformed entries, filters unsafe URLs, deduplicates ids, and sorts newest first', () => {
    const normalized = normalizeSavedSessions([
      null,
      { id: '', title: 'bad', createdAt: 1, tabs: [] },
      {
        id: 'old',
        title: '  Old   session ',
        createdAt: 100,
        tabs: [
          { id: 't1', url: 'https://old.example/', title: ' Old ', pinned: true },
          { id: 't1', url: 'https://dup.example/', pinned: false },
          { id: 'bad-js', url: 'javascript:alert(1)', pinned: false },
          { id: 'bad-data', url: 'data:text/html,hi', pinned: false },
          { id: 'bad-quit', url: 'chrome://quit', pinned: false },
          { id: 'bad', url: '   ', pinned: false },
        ],
      },
      {
        id: 'new',
        title: 'New session',
        createdAt: 200,
        updatedAt: 250,
        tabs: [{ id: 'n1', url: 'https://new.example/', pinned: false }],
      },
      {
        id: 'new',
        title: 'Duplicate session id',
        createdAt: 300,
        tabs: [{ id: 'n2', url: 'https://ignored.example/', pinned: false }],
      },
    ]);

    expect(normalized).toHaveLength(2);
    expect(normalized[0]!.id).toBe('new');
    expect(normalized[0]!.updatedAt).toBe(250);
    expect(normalized[1]!.id).toBe('old');
    expect(normalized[1]!.title).toBe('Old session');
    expect(normalized[1]!.tabs).toHaveLength(2);
    expect(normalized[1]!.tabs[0]).toEqual({
      id: 't1',
      url: 'https://old.example/',
      title: 'Old',
      pinned: true,
    });
    expect(normalized[1]!.tabs[1]!.id).toBe('old:1');
  });
});

describe('saved sessions persistence & restore', () => {
  let localStore: Record<string, unknown>;
  let syncStore: Record<string, unknown>;
  let openTabs: TabSnapshot[];
  let createdTabs: Array<{
    id: number;
    url: string;
    windowId: number;
    pinned?: boolean;
    active?: boolean;
  }>;
  let createdWindows: Array<{ id: number; url?: string }>;
  let focusedWindows: number[];
  let removedIds: number[];
  let updatedTabs: Array<{ id: number; props: chrome.tabs.UpdateProperties }>;
  let nextTabId: number;
  let windowsList: chrome.windows.Window[];
  let localSetMock: ReturnType<typeof vi.fn>;
  let localRemoveMock: ReturnType<typeof vi.fn>;
  let sessionSetMock: ReturnType<typeof vi.fn>;
  let removeTabsMock: ReturnType<typeof vi.fn>;
  let tabUpdateMock: ReturnType<typeof vi.fn>;
  let windowCreateMock: ReturnType<typeof vi.fn>;
  let windowUpdateMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStore = {};
    syncStore = { [STORAGE_KEY]: structuredClone(DEFAULT_SETTINGS) };
    openTabs = [];
    createdTabs = [];
    createdWindows = [];
    focusedWindows = [];
    removedIds = [];
    updatedTabs = [];
    nextTabId = 500;
    windowsList = [
      { id: 1, focused: true, incognito: false, alwaysOnTop: false, type: 'normal' },
      { id: 2, focused: false, incognito: true, alwaysOnTop: false, type: 'normal' },
    ];
    localSetMock = vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(localStore, items);
    });
    localRemoveMock = vi.fn(async (key: string | string[]) => {
      const keys = Array.isArray(key) ? key : [key];
      for (const k of keys) {
        delete localStore[k];
      }
    });
    sessionSetMock = vi.fn(async () => {});
    removeTabsMock = vi.fn(async (ids: number | number[]) => {
      removedIds.push(...(Array.isArray(ids) ? ids : [ids]));
    });
    tabUpdateMock = vi.fn(async (id: number, props: chrome.tabs.UpdateProperties) => {
      updatedTabs.push({ id, props });
      return { id };
    });
    windowCreateMock = vi.fn(async (opts: chrome.windows.CreateData) => {
      const tabId = nextTabId++;
      const win = { id: 99, focused: true, incognito: false, tabs: [{ id: tabId }] };
      createdWindows.push({ id: 99, url: typeof opts.url === 'string' ? opts.url : undefined });
      return win;
    });
    windowUpdateMock = vi.fn(async (windowId: number, info: chrome.windows.UpdateInfo) => {
      if (info.focused) focusedWindows.push(windowId);
      return { id: windowId };
    });

    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: localStore[key] })),
          set: localSetMock,
          remove: localRemoveMock,
        },
        session: {
          get: vi.fn(async () => ({})),
          set: sessionSetMock,
          remove: vi.fn(async () => {}),
        },
        sync: {
          get: vi.fn(async (key: string) => ({ [key]: syncStore[key] })),
        },
      },
      windows: {
        WINDOW_ID_NONE: -1,
        getAll: vi.fn(async () => windowsList),
        getLastFocused: vi.fn(async () => windowsList[0]),
        create: windowCreateMock,
        update: windowUpdateMock,
      },
      tabs: {
        query: vi.fn(async (info?: chrome.tabs.QueryInfo) =>
          openTabs.filter((t) => info?.windowId === undefined || t.windowId === info.windowId)
        ),
        remove: removeTabsMock,
        create: vi.fn(async (opts: chrome.tabs.CreateProperties) => {
          const id = nextTabId++;
          createdTabs.push({
            id,
            url: opts.url ?? '',
            windowId: opts.windowId ?? 1,
            pinned: opts.pinned,
            active: opts.active,
          });
          return { id, url: opts.url, windowId: opts.windowId };
        }),
        update: tabUpdateMock,
      },
      action: {
        setBadgeText: vi.fn(async () => {}),
        setBadgeBackgroundColor: vi.fn(async () => {}),
        setTitle: vi.fn(async () => {}),
      },
    });
  });

  function setSettings(patch: Partial<TabEchoSettings>): void {
    syncStore[STORAGE_KEY] = { ...structuredClone(DEFAULT_SETTINGS), ...patch };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saves non-incognito tabs durably BEFORE closing, keeps window open when closing all tabs, and skips incognito', async () => {
    const callOrder: string[] = [];
    localSetMock.mockImplementationOnce(async (items: Record<string, unknown>) => {
      callOrder.push('storage.set');
      Object.assign(localStore, items);
    });
    removeTabsMock.mockImplementationOnce(async (ids: number | number[]) => {
      callOrder.push('tabs.remove');
      removedIds.push(...(Array.isArray(ids) ? ids : [ids]));
    });

    const t1 = makeTab({ id: 1, index: 1, url: 'https://github.com/a', title: 'A', pinned: true });
    const t2 = makeTab({ id: 2, index: 2, url: 'https://secret.example/', incognito: true });
    const t3 = makeTab({ id: 3, index: 0, url: 'https://docs.example/', title: 'Docs' });
    openTabs = [t1, t3];

    const result = await saveTabsAsSession([t1, t2, t3], {
      closeTabs: true,
      fallbackTitle: 'Saved',
    });

    expect(callOrder).toEqual(['storage.set', 'tabs.remove']);
    expect(result.closedCount).toBe(2);
    expect(result.skippedIncognitoCount).toBe(1);
    expect(result.session?.tabs.map((t) => t.url)).toEqual([
      'https://docs.example/',
      'https://github.com/a',
    ]);
    // Created a blank replacement tab before removing the last tabs in window 1.
    expect(createdTabs).toHaveLength(1);
    expect(createdTabs[0]).toMatchObject({ windowId: 1, active: true, url: '' });
    expect(removedIds).toEqual([3, 1]);

    const stored = await getSavedSessions();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.tabs).toHaveLength(2);
  });

  it('reports truncatedTabCount when saving more than MAX_TABS_PER_SESSION tabs', async () => {
    const many = Array.from({ length: MAX_TABS_PER_SESSION + 5 }, (_, i) =>
      makeTab({ id: i + 1, index: i, url: `https://example.com/${i}` })
    );
    const result = await saveTabsAsSession(many, { closeTabs: false, fallbackTitle: 'Saved' });
    expect(result.session?.tabs).toHaveLength(MAX_TABS_PER_SESSION);
    expect(result.truncatedTabCount).toBe(5);
  });

  it('falls back to per-tab remove if batch chrome.tabs.remove throws', async () => {
    removeTabsMock
      .mockRejectedValueOnce(new Error('Tab disappeared'))
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Already closed'));

    const res = await saveTabsAsSession(
      [
        makeTab({ id: 1, index: 0, url: 'https://a.example/' }),
        makeTab({ id: 2, index: 1, url: 'https://b.example/' }),
      ],
      { closeTabs: true, fallbackTitle: 'Saved' }
    );

    expect(res.closedCount).toBe(1);
    expect(res.session?.tabs).toHaveLength(2);
  });

  it('serializes concurrent saveTabsAsSession calls under withSessionsLock', async () => {
    const [a, b] = await Promise.all([
      saveTabsAsSession([makeTab({ id: 1, url: 'https://first.example/' })], {
        closeTabs: false,
        title: 'First',
        fallbackTitle: 'Saved',
      }),
      saveTabsAsSession([makeTab({ id: 2, url: 'https://second.example/' })], {
        closeTabs: false,
        title: 'Second',
        fallbackTitle: 'Saved',
      }),
    ]);

    expect(a.session).toBeDefined();
    expect(b.session).toBeDefined();
    const stored = await getSavedSessions();
    expect(stored.map((s) => s.title).sort()).toEqual(['First', 'Second']);
  });

  it('refuses to save or close when all tabs are incognito', async () => {
    const result = await saveTabsAsSession(
      [makeTab({ id: 10, url: 'https://incognito.example/', incognito: true })],
      { closeTabs: true, fallbackTitle: 'Saved' }
    );

    expect(result.session).toBeUndefined();
    expect(result.closedCount).toBe(0);
    expect(result.skippedIncognitoCount).toBe(1);
    expect(localSetMock).not.toHaveBeenCalled();
    expect(removeTabsMock).not.toHaveBeenCalled();
  });

  it('does not close tabs if writing to storage.local fails', async () => {
    localSetMock.mockRejectedValueOnce(new Error('Quota exceeded'));

    await expect(
      saveTabsAsSession([makeTab({ id: 1, url: 'https://a.example/' })], {
        closeTabs: true,
        fallbackTitle: 'Saved',
      })
    ).rejects.toThrow('Quota exceeded');

    expect(removeTabsMock).not.toHaveBeenCalled();
  });

  it('restores saved tabs non-destructively into a focused non-incognito window with auto-dedup guard', async () => {
    const saved = await saveTabsAsSession(
      [
        makeTab({ id: 1, url: 'https://a.example/', title: 'A', pinned: true }),
        makeTab({ id: 2, url: 'https://b.example/', title: 'B' }),
      ],
      { closeTabs: false, fallbackTitle: 'Saved' }
    );
    const sessionId = saved.session!.id;

    // Passing incognito windowId (2) must fall back to non-incognito windowId (1) and focus it.
    const res = await restoreSavedSession(sessionId, { windowId: 2 });
    expect(res.restoredCount).toBe(2);
    expect(createdTabs.map((t) => t.windowId)).toEqual([1, 1]);
    expect(focusedWindows).toEqual([1]);
    expect(isRecentlyRestoredTab(createdTabs[0]!.id, 'https://a.example/', 'exact')).toBe(true);

    // Partial restore of a single tab activates it.
    const singleTabId = saved.session!.tabs[1]!.id;
    const partial = await restoreSavedSession(sessionId, {
      tabIds: [singleTabId],
      windowId: 1,
    });
    expect(partial.restoredCount).toBe(1);
    expect(createdTabs[2]).toMatchObject({ url: 'https://b.example/', active: true });

    // Session remains saved after restore.
    const afterRestore = await getSavedSessions();
    expect(afterRestore).toHaveLength(1);
  });

  it('falls back to blank normal window if chrome.windows.create fails for first URL', async () => {
    const saved = await saveTabsAsSession(
      [
        makeTab({ id: 1, url: 'chrome://extensions', title: 'Extensions' }),
        makeTab({ id: 2, url: 'https://second.example/', title: 'Second' }),
      ],
      { closeTabs: false, fallbackTitle: 'Saved' }
    );

    windowCreateMock
      .mockRejectedValueOnce(new Error('Cannot open URL in new window'))
      .mockResolvedValueOnce({ id: 77, focused: true, incognito: false, tabs: [{ id: 900 }] });

    const res = await restoreSavedSession(saved.session!.id, { openInNewWindow: true });
    expect(res.restoredCount).toBe(2);
    expect(createdTabs.map((t) => ({ windowId: t.windowId, url: t.url }))).toEqual([
      { windowId: 77, url: 'chrome://extensions' },
      { windowId: 77, url: 'https://second.example/' },
    ]);
    // Starter blank tab (900) is removed after opening saved tabs.
    expect(removedIds).toContain(900);
  });

  it('opens saved session in a new normal window and pins first tab if needed', async () => {
    const saved = await saveTabsAsSession(
      [
        makeTab({ id: 1, url: 'https://first.example/', pinned: true }),
        makeTab({ id: 2, url: 'https://second.example/', pinned: false }),
      ],
      { closeTabs: false, fallbackTitle: 'Saved' }
    );

    const res = await restoreSavedSession(saved.session!.id, { openInNewWindow: true });
    expect(res.restoredCount).toBe(2);
    expect(createdWindows).toEqual([{ id: 99, url: 'https://first.example/' }]);
    expect(updatedTabs[0]?.props).toEqual({ pinned: true });
    expect(createdTabs).toHaveLength(1);
    expect(createdTabs[0]!.windowId).toBe(99);
    expect(createdTabs[0]!.url).toBe('https://second.example/');
  });

  it('renames, deletes, and reinserts saved sessions cleanly, returning null when evicted past cap', async () => {
    const saved = await saveTabsAsSession([makeTab({ id: 1, url: 'https://a.example/' })], {
      closeTabs: false,
      title: 'Original',
      fallbackTitle: 'Saved',
    });
    const sessionId = saved.session!.id;

    const renamed = await renameSavedSession(sessionId, '  Research   Notes ');
    expect(renamed?.title).toBe('Research Notes');
    expect(await renameSavedSession(sessionId, '   ')).toBeNull();

    const deleted = await deleteSavedSession(sessionId);
    expect(deleted.deleted?.title).toBe('Research Notes');
    expect(localStore[LOCAL_SAVED_SESSIONS_KEY]).toEqual([]);

    const reinserted = await reinsertSavedSession(deleted.deleted!);
    expect(reinserted?.id).toBe(sessionId);
    expect(await getSavedSessions()).toHaveLength(1);

    // Fill storage with MAX_SAVED_SESSIONS newer sessions; reinserting an older session returns null.
    const newerSessions: SavedSession[] = Array.from({ length: MAX_SAVED_SESSIONS }, (_, i) => ({
      id: `newer-${i}`,
      title: `Session ${i}`,
      createdAt: 10_000_000_000_000 + i,
      updatedAt: 10_000_000_000_000 + i,
      tabs: [{ id: `newer-${i}:0`, url: `https://example.com/${i}`, pinned: false }],
    }));
    localStore[LOCAL_SAVED_SESSIONS_KEY] = newerSessions;

    const evicted = await reinsertSavedSession({
      id: 'very-old',
      title: 'Old',
      createdAt: 1,
      updatedAt: 1,
      tabs: [{ id: 'very-old:0', url: 'https://old.example/', pinned: false }],
    });
    expect(evicted).toBeNull();
  });

  it('skips already-open tabs when enabled and opens everything when disabled', async () => {
    const saved = await saveTabsAsSession(
      [
        makeTab({ id: 1, url: 'https://a.example/' }),
        makeTab({ id: 2, url: 'https://b.example/' }),
      ],
      { closeTabs: false, fallbackTitle: 'Saved' }
    );
    openTabs = [makeTab({ id: 10, windowId: 1, url: 'https://a.example/' })];

    // Enabled by default
    const deduped = await restoreSavedSession(saved.session!.id, { windowId: 1 });
    expect(deduped).toEqual({ restoredCount: 1, skippedOpenCount: 1 });
    expect(createdTabs.map((t) => t.url)).toEqual(['https://b.example/']);

    // Explicitly disabled via options override
    createdTabs = [];
    const forced = await restoreSavedSession(saved.session!.id, {
      windowId: 1,
      skipAlreadyOpen: false,
    });
    expect(forced).toEqual({ restoredCount: 2 });
    expect(createdTabs.map((t) => t.url)).toEqual(['https://a.example/', 'https://b.example/']);

    // Disabled via settings
    createdTabs = [];
    setSettings({ skipAlreadyOpenOnRestore: false });
    const settingOff = await restoreSavedSession(saved.session!.id, { windowId: 1 });
    expect(settingOff).toEqual({ restoredCount: 2 });
    expect(createdTabs).toHaveLength(2);
  });

  it('normalizes URLs according to matchMode when skipping open tabs', async () => {
    const saved = await saveTabsAsSession(
      [
        makeTab({ id: 1, url: 'https://docs.example/guide#section-2' }),
        makeTab({ id: 2, url: 'https://shop.example/item?id=42&utm_source=mail&fbclid=abc' }),
        makeTab({ id: 3, url: 'https://unique.example/page' }),
      ],
      { closeTabs: false, fallbackTitle: 'Saved' }
    );
    openTabs = [
      makeTab({ id: 10, windowId: 1, url: 'https://docs.example/guide#top' }),
      makeTab({ id: 11, windowId: 1, url: 'https://shop.example/item?id=42' }),
    ];

    setSettings({ matchMode: 'exact' });
    const exactRes = await restoreSavedSession(saved.session!.id, { windowId: 1 });
    expect(exactRes).toEqual({ restoredCount: 3 });

    createdTabs = [];
    setSettings({ matchMode: 'ignore-hash' });
    const hashRes = await restoreSavedSession(saved.session!.id, { windowId: 1 });
    expect(hashRes).toEqual({ restoredCount: 2, skippedOpenCount: 1 });
    expect(createdTabs.map((t) => t.url)).toEqual([
      'https://shop.example/item?id=42&utm_source=mail&fbclid=abc',
      'https://unique.example/page',
    ]);

    createdTabs = [];
    setSettings({ matchMode: 'strip-tracking' });
    const trackRes = await restoreSavedSession(saved.session!.id, { windowId: 1 });
    expect(trackRes).toEqual({ restoredCount: 1, skippedOpenCount: 2 });
    expect(createdTabs.map((t) => t.url)).toEqual(['https://unique.example/page']);
  });

  it('collapses duplicate URLs within the restored session itself', async () => {
    const saved = await saveTabsAsSession(
      [
        makeTab({ id: 1, index: 0, url: 'https://dup.example/#a' }),
        makeTab({ id: 2, index: 1, url: 'https://dup.example/#b' }),
        makeTab({ id: 3, index: 2, url: 'https://other.example/' }),
      ],
      { closeTabs: false, fallbackTitle: 'Saved' }
    );
    setSettings({ matchMode: 'ignore-hash' });

    const res = await restoreSavedSession(saved.session!.id, { windowId: 1 });
    expect(res).toEqual({ restoredCount: 2, skippedOpenCount: 1 });
    expect(createdTabs.map((t) => t.url)).toEqual([
      'https://dup.example/#a',
      'https://other.example/',
    ]);
  });

  it('strictly isolates incognito tabs — never skips or focuses them', async () => {
    const saved = await saveTabsAsSession(
      [
        makeTab({ id: 1, url: 'https://private.example/' }),
        makeTab({ id: 2, url: 'https://public.example/' }),
      ],
      { closeTabs: false, fallbackTitle: 'Saved' }
    );
    openTabs = [makeTab({ id: 99, windowId: 2, url: 'https://private.example/', incognito: true })];
    setSettings({ scope: 'all-windows' });

    // Multi-tab restore must open private.example despite open incognito tab
    const res = await restoreSavedSession(saved.session!.id, { windowId: 1 });
    expect(res).toEqual({ restoredCount: 2 });
    expect(createdTabs.map((t) => t.url)).toEqual([
      'https://private.example/',
      'https://public.example/',
    ]);

    // Single-tab click must NOT focus or skip the incognito tab
    createdTabs = [];
    focusedWindows = [];
    updatedTabs = [];
    const single = await restoreSavedSession(saved.session!.id, {
      tabIds: [saved.session!.tabs[0]!.id],
      windowId: 1,
    });
    expect(single).toEqual({ restoredCount: 1 });
    expect(updatedTabs).toHaveLength(0);
    expect(createdTabs.map((t) => t.url)).toEqual(['https://private.example/']);

    // openInNewWindow must also ignore incognito tabs
    const newWin = await restoreSavedSession(saved.session!.id, {
      tabIds: [saved.session!.tabs[0]!.id],
      openInNewWindow: true,
    });
    expect(newWin).toEqual({ restoredCount: 1 });
    expect(createdWindows).toEqual([{ id: 99, url: 'https://private.example/' }]);
  });

  it('focuses the existing non-incognito tab on single-tab click and falls back if it closed concurrently', async () => {
    const saved = await saveTabsAsSession([makeTab({ id: 1, url: 'https://focus.example/' })], {
      closeTabs: false,
      fallbackTitle: 'Saved',
    });
    openTabs = [makeTab({ id: 42, windowId: 1, url: 'https://focus.example/' })];

    const res = await restoreSavedSession(saved.session!.id, { windowId: 1 });
    expect(res).toEqual({ restoredCount: 0, skippedOpenCount: 1, focusedExisting: true });
    expect(focusedWindows).toEqual([1]);
    expect(updatedTabs).toEqual([{ id: 42, props: { active: true } }]);
    expect(createdTabs).toHaveLength(0);

    // Concurrent close: chrome.tabs.update throws -> falls back to opening tab
    tabUpdateMock.mockRejectedValueOnce(new Error('No tab with id: 42'));
    const fallbackRes = await restoreSavedSession(saved.session!.id, { windowId: 1 });
    expect(fallbackRes).toEqual({ restoredCount: 1 });
    expect(createdTabs.map((t) => t.url)).toEqual(['https://focus.example/']);
  });

  it('does not create an empty window when openInNewWindow is true and all tabs are already open', async () => {
    const saved = await saveTabsAsSession(
      [
        makeTab({ id: 1, url: 'https://one.example/' }),
        makeTab({ id: 2, url: 'https://two.example/' }),
      ],
      { closeTabs: false, fallbackTitle: 'Saved' }
    );
    openTabs = [
      makeTab({ id: 10, windowId: 1, url: 'https://one.example/' }),
      makeTab({ id: 11, windowId: 3, url: 'https://two.example/' }),
    ];

    const res = await restoreSavedSession(saved.session!.id, { openInNewWindow: true });
    expect(res).toEqual({ restoredCount: 0, skippedOpenCount: 2, allAlreadyOpen: true });
    expect(windowCreateMock).not.toHaveBeenCalled();
    expect(createdTabs).toHaveLength(0);
  });

  it('prefers matching tab in targetWindowId over active tab in another window and focuses tab before window', async () => {
    windowsList = [
      { id: 1, focused: false, incognito: false, alwaysOnTop: false, type: 'normal' },
      { id: 3, focused: true, incognito: false, alwaysOnTop: false, type: 'normal' },
    ];
    const saved = await saveTabsAsSession([makeTab({ id: 1, url: 'https://shared.example/' })], {
      closeTabs: false,
      fallbackTitle: 'Saved',
    });
    // Window 1 has it active; target Window 3 has it inactive.
    openTabs = [
      makeTab({ id: 10, windowId: 1, url: 'https://shared.example/', active: true }),
      makeTab({ id: 30, windowId: 3, url: 'https://shared.example/', active: false }),
    ];
    setSettings({ scope: 'all-windows' });

    const callOrder: string[] = [];
    tabUpdateMock.mockImplementationOnce(
      async (id: number, props: chrome.tabs.UpdateProperties) => {
        callOrder.push(`tabs.update:${id}`);
        updatedTabs.push({ id, props });
        return { id };
      }
    );
    windowUpdateMock.mockImplementationOnce(
      async (windowId: number, info: chrome.windows.UpdateInfo) => {
        callOrder.push(`windows.update:${windowId}`);
        if (info.focused) focusedWindows.push(windowId);
        return { id: windowId };
      }
    );

    const res = await restoreSavedSession(saved.session!.id, { windowId: 3 });
    expect(res).toEqual({ restoredCount: 0, skippedOpenCount: 1, focusedExisting: true });
    expect(callOrder).toEqual(['tabs.update:30', 'windows.update:3']);

    // If the only existing tab in another window closes concurrently, do NOT focus that window.
    openTabs = [makeTab({ id: 10, windowId: 1, url: 'https://shared.example/', active: true })];
    focusedWindows = [];
    tabUpdateMock.mockRejectedValueOnce(new Error('No tab with id: 10'));
    const fallbackRes = await restoreSavedSession(saved.session!.id, { windowId: 3 });
    expect(fallbackRes).toEqual({ restoredCount: 1 });
    expect(focusedWindows).toEqual([]);
    expect(createdTabs.map((t) => ({ windowId: t.windowId, url: t.url }))).toEqual([
      { windowId: 3, url: 'https://shared.example/' },
    ]);
  });

  it('does not set allAlreadyOpen when partial restore fails to create remaining tab', async () => {
    const saved = await saveTabsAsSession(
      [
        makeTab({ id: 1, index: 0, url: 'https://already.example/' }),
        makeTab({ id: 2, index: 1, url: 'https://fails.example/' }),
      ],
      { closeTabs: false, fallbackTitle: 'Saved' }
    );
    openTabs = [makeTab({ id: 10, windowId: 1, url: 'https://already.example/' })];
    vi.mocked(chrome.tabs.create).mockRejectedValueOnce(new Error('Cannot create tab'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const res = await restoreSavedSession(saved.session!.id, { windowId: 1 });
      expect(res).toEqual({ restoredCount: 0, skippedOpenCount: 1 });
      expect(res.allAlreadyOpen).toBeUndefined();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('supports ignore-query matchMode, incognito options.windowId fallback dedup, and incognito-only within-session dedup', async () => {
    const saved = await saveTabsAsSession(
      [
        makeTab({ id: 1, index: 0, url: 'https://docs.example/page?a=1' }),
        makeTab({ id: 2, index: 1, url: 'https://docs.example/page?b=2' }),
        makeTab({ id: 3, index: 2, url: 'https://fresh.example/' }),
      ],
      { closeTabs: false, fallbackTitle: 'Saved' }
    );
    openTabs = [makeTab({ id: 10, windowId: 1, url: 'https://docs.example/page?c=3' })];
    setSettings({ matchMode: 'ignore-query', scope: 'window' });

    // options.windowId points to incognito window 2 -> resolves to normal window 1 and deduplicates against it
    const fallbackDedup = await restoreSavedSession(saved.session!.id, { windowId: 2 });
    expect(fallbackDedup).toEqual({ restoredCount: 1, skippedOpenCount: 2 });
    expect(createdTabs.map((t) => ({ windowId: t.windowId, url: t.url }))).toEqual([
      { windowId: 1, url: 'https://fresh.example/' },
    ]);

    // Only incognito window open -> opens new normal window and still collapses within-session duplicates
    createdTabs = [];
    createdWindows = [];
    windowsList = [{ id: 2, focused: true, incognito: true, alwaysOnTop: false, type: 'normal' }];
    openTabs = [makeTab({ id: 99, windowId: 2, url: 'https://fresh.example/', incognito: true })];
    const incOnly = await restoreSavedSession(saved.session!.id, { windowId: 2 });
    expect(incOnly).toEqual({ restoredCount: 2, skippedOpenCount: 1 });
    expect(createdWindows).toEqual([{ id: 99, url: 'https://docs.example/page?a=1' }]);
    expect(createdTabs.map((t) => t.url)).toEqual(['https://fresh.example/']);
  });

  it('respects window vs all-windows scope when comparing against open tabs', async () => {
    windowsList = [
      { id: 1, focused: true, incognito: false, alwaysOnTop: false, type: 'normal' },
      { id: 3, focused: false, incognito: false, alwaysOnTop: false, type: 'normal' },
    ];
    const saved = await saveTabsAsSession(
      [
        makeTab({ id: 1, url: 'https://other-win.example/' }),
        makeTab({ id: 2, url: 'https://fresh.example/' }),
      ],
      { closeTabs: false, fallbackTitle: 'Saved' }
    );
    openTabs = [makeTab({ id: 30, windowId: 3, url: 'https://other-win.example/' })];

    // scope: 'window' ignores tab in window 3 when restoring to window 1
    setSettings({ scope: 'window' });
    const winRes = await restoreSavedSession(saved.session!.id, { windowId: 1 });
    expect(winRes).toEqual({ restoredCount: 2 });
    expect(createdTabs).toHaveLength(2);

    // scope: 'all-windows' skips tab already open in window 3
    createdTabs = [];
    setSettings({ scope: 'all-windows' });
    const allRes = await restoreSavedSession(saved.session!.id, { windowId: 1 });
    expect(allRes).toEqual({ restoredCount: 1, skippedOpenCount: 1 });
    expect(createdTabs.map((t) => t.url)).toEqual(['https://fresh.example/']);
  });

  it('imports sessions idempotently when preserveIds is true and skips duplicates', async () => {
    const existing: SavedSession = {
      id: 'existing-1',
      title: 'Existing',
      createdAt: 1000,
      updatedAt: 1000,
      tabs: [{ id: 'existing-1:0', url: 'https://existing.example/', pinned: false }],
    };
    localStore[LOCAL_SAVED_SESSIONS_KEY] = [existing];

    const incoming: SavedSession[] = [
      existing,
      {
        id: 'new-1',
        title: 'Imported',
        createdAt: 2000,
        updatedAt: 2000,
        tabs: [
          { id: 'new-1:0', url: 'https://one.example/', title: 'One', pinned: true },
          { id: 'new-1:1', url: 'javascript:alert(1)', pinned: false },
          { id: 'new-1:2', url: 'https://two.example/', pinned: false },
        ],
      },
    ];

    const first = await importSavedSessions(incoming, { preserveIds: true });
    expect(first).toEqual({
      importedSessionIds: ['new-1'],
      importedCount: 1,
      importedTabCount: 2,
      skippedDuplicateCount: 1,
      truncatedSessionCount: 0,
    });

    const second = await importSavedSessions(incoming, { preserveIds: true });
    expect(second).toEqual({
      importedSessionIds: [],
      importedCount: 0,
      importedTabCount: 0,
      skippedDuplicateCount: 2,
      truncatedSessionCount: 0,
    });
  });

  it('mints fresh unique ids when preserveIds is false and supports batch delete for undo', async () => {
    const existing: SavedSession = {
      id: 'same-id',
      title: 'Existing',
      createdAt: 1000,
      updatedAt: 1000,
      tabs: [{ id: 'same-id:0', url: 'https://existing.example/', pinned: false }],
    };
    localStore[LOCAL_SAVED_SESSIONS_KEY] = [existing];

    const imported = await importSavedSessions([existing], { preserveIds: false });
    expect(imported.importedCount).toBe(1);
    expect(imported.skippedDuplicateCount).toBe(0);
    expect(imported.importedSessionIds[0]).not.toBe('same-id');
    expect(imported.importedSessionIds[0]).toMatch(/^s-/);

    const all = await getSavedSessions();
    expect(all).toHaveLength(2);

    const deleted = await deleteSavedSessions(imported.importedSessionIds);
    expect(deleted).toEqual({ deletedCount: 1 });
    expect(await getSavedSessions()).toEqual([existing]);
  });

  it('caps imported sessions at MAX_SAVED_SESSIONS and reports truncatedSessionCount', async () => {
    const existing: SavedSession[] = Array.from({ length: MAX_SAVED_SESSIONS - 1 }, (_, i) => ({
      id: `keep-${i}`,
      title: `Keep ${i}`,
      createdAt: 5000 + i,
      updatedAt: 5000 + i,
      tabs: [{ id: `keep-${i}:0`, url: `https://keep-${i}.example/`, pinned: false }],
    }));
    localStore[LOCAL_SAVED_SESSIONS_KEY] = existing;

    const incoming: SavedSession[] = [
      {
        id: 'newest-import',
        title: 'Newest',
        createdAt: 99999,
        updatedAt: 99999,
        tabs: [{ id: 'newest-import:0', url: 'https://newest.example/', pinned: false }],
      },
      {
        id: 'evicted-import',
        title: 'Evicted',
        createdAt: 1,
        updatedAt: 1,
        tabs: [{ id: 'evicted-import:0', url: 'https://evicted.example/', pinned: false }],
      },
    ];

    const result = await importSavedSessions(incoming, { preserveIds: true });
    expect(result).toEqual({
      importedSessionIds: ['newest-import'],
      importedCount: 1,
      importedTabCount: 1,
      skippedDuplicateCount: 0,
      truncatedSessionCount: 1,
      truncatedTabCount: 1,
    });
    expect(await getSavedSessions()).toHaveLength(MAX_SAVED_SESSIONS);
  });

  it('normalizes group metadata, strips pinned/dangling groupKeys, and prunes unused groups after MAX_TABS_PER_SESSION truncation', () => {
    const oversizedTabs = Array.from({ length: MAX_TABS_PER_SESSION + 2 }, (_, i) => ({
      id: `t-${i}`,
      url: `https://example-${i}.com/`,
      pinned: i === 0,
      groupKey: i === 0 ? 'g-work' : i < MAX_TABS_PER_SESSION ? 'g-work' : 'g-truncated',
    }));

    const [normalized] = normalizeSavedSessions([
      {
        id: 'grp-norm',
        title: 'Grouped',
        createdAt: 1000,
        groups: [
          { id: 'g-work', title: '  Work\n\tSpace  ', color: 'cyan', collapsed: true },
          { id: 'g-truncated', title: 'Dropped', color: 'red', collapsed: false },
          { id: 'g-unused', title: 'Unused', color: 'neon', collapsed: false },
          { id: 'g-work', title: 'Duplicate id', color: 'pink', collapsed: false },
        ],
        tabs: [
          ...oversizedTabs.slice(0, MAX_TABS_PER_SESSION - 1),
          { id: 't-dangling', url: 'https://dangling.com/', pinned: false, groupKey: 'nope' },
          oversizedTabs[MAX_TABS_PER_SESSION]!,
        ],
      },
    ]);

    expect(normalized?.groups).toEqual([
      { id: 'g-work', title: 'Work Space', color: 'cyan', collapsed: true },
    ]);
    expect(normalized?.tabs[0]?.groupKey).toBeUndefined();
    expect(normalized?.tabs[1]?.groupKey).toBe('g-work');
    expect(normalized?.tabs[MAX_TABS_PER_SESSION - 1]?.groupKey).toBeUndefined();
  });

  it('saves tab group metadata for unpinned non-incognito tabs, skips pinned/truncated/incognito groups, and tolerates query failures', async () => {
    const queriedGroups: chrome.tabGroups.TabGroup[] = [
      {
        id: 10,
        windowId: 1,
        title: '  Research\nNotes ',
        color: 'blue',
        collapsed: true,
        shared: false,
      },
      {
        id: 20,
        windowId: 1,
        title: 'Incognito Group',
        color: 'red',
        collapsed: false,
        shared: false,
      },
      {
        id: 30,
        windowId: 1,
        title: 'Pinned Group',
        color: 'green',
        collapsed: false,
        shared: false,
      },
      {
        id: 40,
        windowId: 1,
        title: 'Empty Color Group',
        color: 'orange',
        collapsed: false,
        shared: false,
      },
    ];
    const tabGroupsQueryMock = vi.fn(async () => queriedGroups);
    Object.assign(chrome, {
      tabGroups: {
        TAB_GROUP_ID_NONE: -1,
        query: tabGroupsQueryMock,
        update: vi.fn(async () => ({})),
      },
    });

    const saved = await saveTabsAsSession(
      [
        makeTab({ id: 1, windowId: 1, index: 0, url: 'https://a.com/', pinned: true, groupId: 30 }),
        makeTab({ id: 2, windowId: 1, index: 1, url: 'https://b.com/', groupId: 10 }),
        makeTab({ id: 3, windowId: 1, index: 2, url: 'https://c.com/', groupId: 10 }),
        makeTab({
          id: 4,
          windowId: 2,
          index: 0,
          url: 'https://secret.com/',
          incognito: true,
          groupId: 20,
        }),
        makeTab({ id: 5, windowId: 1, index: 3, url: 'javascript:alert(1)', groupId: 40 }),
        makeTab({ id: 6, windowId: 1, index: 4, url: 'https://d.com/', groupId: -1 }),
      ],
      { closeTabs: false, fallbackTitle: 'Fallback' }
    );

    expect(tabGroupsQueryMock).toHaveBeenCalledWith({});
    expect(saved.skippedIncognitoCount).toBe(1);
    expect(saved.session?.groups).toEqual([
      {
        id: `${saved.session!.id}:g0`,
        title: 'Research Notes',
        color: 'blue',
        collapsed: true,
      },
    ]);
    expect(saved.session?.tabs.map((t) => t.groupKey)).toEqual([
      undefined,
      `${saved.session!.id}:g0`,
      `${saved.session!.id}:g0`,
      undefined,
    ]);

    // If tabGroups.query throws, save still succeeds cleanly without dangling groupKeys
    tabGroupsQueryMock.mockRejectedValueOnce(new Error('tabGroups unavailable'));
    const fallbackSave = await saveTabsAsSession(
      [makeTab({ id: 10, windowId: 1, index: 0, url: 'https://e.com/', groupId: 10 })],
      { closeTabs: false, fallbackTitle: 'Fallback' }
    );
    expect(fallbackSave.session?.groups).toBeUndefined();
    expect(fallbackSave.session?.tabs[0]?.groupKey).toBeUndefined();
  });

  it('recreates tab groups for firstTab in new window and partial restores after skipAlreadyOpen', async () => {
    const groupCalls: Array<{ tabIds: number[]; windowId?: number }> = [];
    const groupUpdateCalls: Array<{ groupId: number; props: chrome.tabGroups.UpdateProperties }> =
      [];
    let nextGroupId = 700;

    Object.assign(chrome, {
      tabGroups: {
        TAB_GROUP_ID_NONE: -1,
        query: vi.fn(async () => []),
        update: vi.fn(async (groupId: number, props: chrome.tabGroups.UpdateProperties) => {
          groupUpdateCalls.push({ groupId, props });
          return { id: groupId };
        }),
      },
    });
    Object.assign(chrome.tabs, {
      group: vi.fn(async (opts: chrome.tabs.GroupOptions) => {
        const gid = nextGroupId++;
        const tabIds = Array.isArray(opts.tabIds)
          ? opts.tabIds
          : opts.tabIds !== undefined
            ? [opts.tabIds]
            : [];
        groupCalls.push({ tabIds, windowId: opts.createProperties?.windowId });
        return gid;
      }),
    });

    const session: SavedSession = {
      id: 's-grouped-restore',
      title: 'Grouped',
      createdAt: 1000,
      updatedAt: 1000,
      groups: [
        { id: 'g1', title: 'Alpha', color: 'purple', collapsed: true },
        { id: 'g2', color: 'green', collapsed: false },
      ],
      tabs: [
        { id: 't1', url: 'https://alpha-1.com/', pinned: false, groupKey: 'g1' },
        { id: 't2', url: 'https://alpha-2.com/', pinned: false, groupKey: 'g1' },
        { id: 't3', url: 'https://beta-1.com/', pinned: false, groupKey: 'g2' },
        { id: 't4', url: 'https://pin.com/', pinned: true },
      ],
    };
    localStore[LOCAL_SAVED_SESSIONS_KEY] = [session];

    // New window: firstTab (id 500) is active and MUST be grouped with t2 (id 501),
    // and collapsed MUST be false because the group contains the active tab.
    const newWinRes = await restoreSavedSession(session.id, { openInNewWindow: true });
    expect(newWinRes.restoredCount).toBe(4);
    expect(groupCalls).toEqual([
      { tabIds: [500, 501], windowId: 99 },
      { tabIds: [502], windowId: 99 },
    ]);
    expect(groupUpdateCalls).toEqual([
      { groupId: 700, props: { color: 'purple', collapsed: false, title: 'Alpha' } },
      { groupId: 701, props: { color: 'green', collapsed: false } },
    ]);

    // Partial restore with skipAlreadyOpen: alpha-1 already open -> group only newly created alpha-2
    // Neither restored tab is active, so collapsed: true is preserved for Alpha.
    groupCalls.length = 0;
    groupUpdateCalls.length = 0;
    openTabs = [makeTab({ id: 1, windowId: 1, url: 'https://alpha-1.com/' })];
    const partialRes = await restoreSavedSession(session.id, {
      windowId: 1,
      skipAlreadyOpen: true,
    });
    expect(partialRes).toEqual({ restoredCount: 3, skippedOpenCount: 1 });
    expect(groupCalls).toEqual([
      { tabIds: [504], windowId: 1 },
      { tabIds: [505], windowId: 1 },
    ]);
    expect(groupUpdateCalls).toEqual([
      { groupId: 702, props: { color: 'purple', collapsed: true, title: 'Alpha' } },
      { groupId: 703, props: { color: 'green', collapsed: false } },
    ]);

    // Single active tab restore from a collapsed group keeps it expanded.
    groupCalls.length = 0;
    groupUpdateCalls.length = 0;
    openTabs = [];
    const singleRes = await restoreSavedSession(session.id, { windowId: 1, tabIds: ['t1'] });
    expect(singleRes).toEqual({ restoredCount: 1 });
    expect(groupUpdateCalls).toEqual([
      { groupId: 704, props: { color: 'purple', collapsed: false, title: 'Alpha' } },
    ]);
  });

  it('lazy-restores 40+ tab sessions in strict MV3 order (create -> group -> discard) and guards replacement ids', async () => {
    const events: string[] = [];
    const discardedIds: number[] = [];

    Object.assign(chrome, {
      tabGroups: {
        TAB_GROUP_ID_NONE: -1,
        query: vi.fn(async () => []),
        update: vi.fn(async (groupId: number, props: chrome.tabGroups.UpdateProperties) => {
          events.push(`groupUpdate:${groupId}:${props.title ?? ''}`);
          return { id: groupId };
        }),
      },
    });
    Object.assign(chrome.tabs, {
      group: vi.fn(async (opts: chrome.tabs.GroupOptions) => {
        const ids = Array.isArray(opts.tabIds) ? opts.tabIds : [opts.tabIds];
        events.push(`group:${ids.length}`);
        return 800;
      }),
      discard: vi.fn(async (tabId: number) => {
        events.push(`discard:${tabId}`);
        discardedIds.push(tabId);
        // Simulate undiscardable tab for the last tab
        if (tabId === 539) {
          throw new Error('Cannot discard tab');
        }
        // Simulate Chrome returning a new tab id on discard for tab 501
        if (tabId === 501) {
          return { id: 9501, discarded: true };
        }
        return { id: tabId, discarded: true };
      }),
    });

    const tabs40 = Array.from({ length: DEFAULT_LAZY_RESTORE_THRESHOLD }, (_, i) => ({
      id: `l-${i}`,
      url: `https://lazy-${i}.example/`,
      pinned: false,
      ...(i < 3 ? { groupKey: 'g1' } : {}),
    }));
    const session40: SavedSession = {
      id: 's-40',
      title: 'Large Session',
      createdAt: 2000,
      updatedAt: 2000,
      groups: [{ id: 'g1', title: 'Batch', color: 'cyan', collapsed: true }],
      tabs: tabs40,
    };
    const session39: SavedSession = {
      ...session40,
      id: 's-39',
      tabs: tabs40.slice(0, DEFAULT_LAZY_RESTORE_THRESHOLD - 1),
    };
    localStore[LOCAL_SAVED_SESSIONS_KEY] = [session40, session39];

    // 39 tabs -> does NOT lazy restore automatically
    const res39 = await restoreSavedSession('s-39', { windowId: 1 });
    expect(res39.restoredCount).toBe(39);
    expect(res39.lazyRestored).toBeUndefined();
    expect(res39.discardedCount).toBeUndefined();
    expect(discardedIds).toHaveLength(0);

    // 40 tabs in new window -> tab #0 is active (skipped), tab 539 fails, 38 discarded
    // Wait: reset nextTabId by checking exact events
    events.length = 0;
    discardedIds.length = 0;
    nextTabId = 500;
    const res40NewWin = await restoreSavedSession('s-40', { openInNewWindow: true });
    expect(res40NewWin).toEqual({
      restoredCount: 40,
      lazyRestored: true,
      discardedCount: 38,
    });
    // Tab 500 is active in the new window so it must NOT be discarded
    expect(discardedIds).not.toContain(500);
    // group & groupUpdate MUST happen before any discard
    const groupIdx = events.indexOf('group:3');
    const groupUpdateIdx = events.indexOf('groupUpdate:800:Batch');
    const firstDiscardIdx = events.findIndex((e) => e.startsWith('discard:'));
    expect(groupIdx).toBeGreaterThanOrEqual(0);
    expect(groupUpdateIdx).toBeGreaterThan(groupIdx);
    expect(firstDiscardIdx).toBeGreaterThan(groupUpdateIdx);
    // Replacement id returned by discard(501) must be marked as recently restored
    expect(isRecentlyRestoredTab(9501, 'https://lazy-1.example/', 'exact')).toBe(true);

    // Setting disabled -> skips lazy discard even for 40 tabs
    events.length = 0;
    discardedIds.length = 0;
    setSettings({ lazyRestoreOnLargeSessions: false });
    const resDisabled = await restoreSavedSession('s-40', { windowId: 1 });
    expect(resDisabled.restoredCount).toBe(40);
    expect(resDisabled.lazyRestored).toBeUndefined();
    expect(discardedIds).toHaveLength(0);

    // Explicit lazyRestore: true overrides disabled setting
    const resForced = await restoreSavedSession('s-40', { windowId: 1, lazyRestore: true });
    expect(resForced.restoredCount).toBe(40);
    expect(resForced.lazyRestored).toBe(true);
    expect(resForced.discardedCount).toBe(40);

    // chrome.tabs.discard resolving to undefined means the tab could NOT be discarded
    vi.mocked(chrome.tabs.discard).mockResolvedValue(undefined as never);
    const resUndefinedDiscard = await restoreSavedSession('s-40', {
      windowId: 1,
      lazyRestore: true,
    });
    expect(resUndefinedDiscard.restoredCount).toBe(40);
    expect(resUndefinedDiscard.lazyRestored).toBeUndefined();
    expect(resUndefinedDiscard.discardedCount).toBeUndefined();
  });

  it('remaps tab groups cleanly when importing with preserveIds: false', async () => {
    const incoming: SavedSession = {
      id: 'orig-id',
      title: 'Grouped Import',
      createdAt: 3000,
      updatedAt: 3000,
      groups: [
        { id: 'orig-g1', title: 'Docs', color: 'yellow', collapsed: true },
        { id: 'orig-unused', title: 'Unused', color: 'red', collapsed: false },
      ],
      tabs: [
        { id: 't0', url: 'https://docs-1.example/', pinned: false, groupKey: 'orig-g1' },
        { id: 't1', url: 'https://docs-2.example/', pinned: true, groupKey: 'orig-g1' },
      ],
    };

    const result = await importSavedSessions([incoming], { preserveIds: false });
    expect(result.importedCount).toBe(1);
    const [imported] = await getSavedSessions();
    expect(imported?.id).not.toBe('orig-id');
    expect(imported?.groups).toEqual([
      { id: `${imported!.id}:g0`, title: 'Docs', color: 'yellow', collapsed: true },
    ]);
    expect(imported?.tabs[0]?.groupKey).toBe(`${imported!.id}:g0`);
    expect(imported?.tabs[1]?.groupKey).toBeUndefined();
  });

  it('invalidates popup cache only when restoreSavedSession restores at least one tab', async () => {
    const session: SavedSession = {
      id: 's-cache-test',
      title: 'Cache Test',
      createdAt: 4000,
      updatedAt: 4000,
      tabs: [
        { id: 'c1', url: 'https://cache-1.example/', pinned: false },
        { id: 'c2', url: 'https://cache-2.example/', pinned: false },
      ],
    };
    localStore[LOCAL_SAVED_SESSIONS_KEY] = [session];
    localStore[POPUP_CACHE_KEY] = { cached: true };

    // Missing session -> restoredCount === 0 -> cache NOT removed
    const missingRes = await restoreSavedSession('does-not-exist', { windowId: 1 });
    expect(missingRes.restoredCount).toBe(0);
    expect(localRemoveMock).not.toHaveBeenCalled();
    expect(localStore[POPUP_CACHE_KEY]).toEqual({ cached: true });

    // All tabs already open -> restoredCount === 0 -> cache NOT removed
    openTabs = [
      makeTab({ id: 10, windowId: 1, url: 'https://cache-1.example/' }),
      makeTab({ id: 11, windowId: 1, url: 'https://cache-2.example/' }),
    ];
    const allOpenRes = await restoreSavedSession(session.id, {
      windowId: 1,
      skipAlreadyOpen: true,
    });
    expect(allOpenRes).toEqual({ restoredCount: 0, skippedOpenCount: 2, allAlreadyOpen: true });
    expect(localRemoveMock).not.toHaveBeenCalled();
    expect(localStore[POPUP_CACHE_KEY]).toEqual({ cached: true });

    // Restoring >= 1 tab -> POPUP_CACHE_KEY removed
    openTabs = [];
    const restoredRes = await restoreSavedSession(session.id, { windowId: 1 });
    expect(restoredRes.restoredCount).toBe(2);
    expect(localRemoveMock).toHaveBeenCalledTimes(1);
    expect(localRemoveMock).toHaveBeenCalledWith(POPUP_CACHE_KEY);
    expect(localStore[POPUP_CACHE_KEY]).toBeUndefined();
  });

  it('sorts pinned sessions first, omits pinned when false, and caps with priorityIds', () => {
    const raw = [
      {
        id: 'unpinned-new',
        title: 'Unpinned New',
        createdAt: 5000,
        updatedAt: 5000,
        pinned: false,
        tabs: [{ id: 'u1', url: 'https://unpinned.example/', pinned: false }],
      },
      {
        id: 'pinned-old',
        title: 'Pinned Old',
        createdAt: 1000,
        updatedAt: 1000,
        pinned: true,
        tabs: [{ id: 'p1', url: 'https://pinned-old.example/', pinned: false }],
      },
      {
        id: 'pinned-mid',
        title: 'Pinned Mid',
        createdAt: 3000,
        updatedAt: 3000,
        pinned: true,
        tabs: [{ id: 'p2', url: 'https://pinned-mid.example/', pinned: false }],
      },
    ];

    const normalized = normalizeSavedSessions(raw);
    expect(normalized.map((s) => s.id)).toEqual(['pinned-mid', 'pinned-old', 'unpinned-new']);
    expect(normalized[0]?.pinned).toBe(true);
    expect(normalized[1]?.pinned).toBe(true);
    expect('pinned' in normalized[2]!).toBe(false);

    // compareSavedSessions tie-breaker by id
    expect(
      compareSavedSessions(
        { ...normalized[2]!, id: 'a', createdAt: 100 },
        { ...normalized[2]!, id: 'b', createdAt: 100 }
      )
    ).toBeLessThan(0);

    // capSavedSessions prioritizes priorityIds among pinned sessions when max is exceeded
    const capped = capSavedSessions(
      [
        { ...normalized[0]!, id: 'new-pinned', createdAt: 9000, pinned: true },
        { ...normalized[1]!, id: 'existing-pinned', createdAt: 100, pinned: true },
      ],
      { max: 1, priorityIds: new Set(['existing-pinned']) }
    );
    expect(capped.map((s) => s.id)).toEqual(['existing-pinned']);
  });

  it('toggles session pin state, updates updatedAt, re-sorts, and handles missing/no-op', async () => {
    const older: SavedSession = {
      id: 'older',
      title: 'Older',
      createdAt: 1000,
      updatedAt: 1000,
      tabs: [{ id: 'o1', url: 'https://older.example/', pinned: false }],
    };
    const newer: SavedSession = {
      id: 'newer',
      title: 'Newer',
      createdAt: 5000,
      updatedAt: 5000,
      tabs: [{ id: 'n1', url: 'https://newer.example/', pinned: false }],
    };
    localStore[LOCAL_SAVED_SESSIONS_KEY] = [newer, older];

    expect(await setSavedSessionPinned('missing', true)).toBeNull();

    const pinned = await setSavedSessionPinned('older', true);
    expect(pinned?.pinned).toBe(true);
    expect(pinned!.updatedAt).toBeGreaterThanOrEqual(1000);
    expect((await getSavedSessions()).map((s) => s.id)).toEqual(['older', 'newer']);

    // No-op when already pinned
    const noop = await setSavedSessionPinned('older', true);
    expect(noop?.updatedAt).toBe(pinned?.updatedAt);

    const unpinned = await setSavedSessionPinned('older', false);
    expect('pinned' in unpinned!).toBe(false);
    expect((await getSavedSessions()).map((s) => s.id)).toEqual(['newer', 'older']);
  });

  it('protects pinned sessions from eviction on save, reinsert, and import', async () => {
    const makeSession = (i: number, pinned: boolean): SavedSession => ({
      id: `s-${i}`,
      title: `Session ${i}`,
      createdAt: i,
      updatedAt: i,
      tabs: [{ id: `t-${i}`, url: `https://s${i}.example/`, pinned: false }],
      ...(pinned ? { pinned: true } : {}),
    });

    // 199 pinned + 1 unpinned: saving a new session evicts the unpinned session
    const mix: SavedSession[] = [];
    for (let i = 0; i < MAX_SAVED_SESSIONS - 1; i += 1) {
      mix.push(makeSession(i, true));
    }
    mix.push(makeSession(9999, false));
    localStore[LOCAL_SAVED_SESSIONS_KEY] = mix;

    const savedMix = await saveTabsAsSession([makeTab({ id: 50, url: 'https://fresh.example/' })], {
      closeTabs: false,
      fallbackTitle: 'Fresh',
    });
    expect(savedMix.session).toBeDefined();
    expect(savedMix.limitReachedPinned).toBeUndefined();
    const afterMix = await getSavedSessions();
    expect(afterMix.length).toBe(MAX_SAVED_SESSIONS);
    expect(afterMix.filter((s) => s.pinned).length).toBe(MAX_SAVED_SESSIONS - 1);
    expect(afterMix.some((s) => s.id === 's-9999')).toBe(false);
    expect(afterMix.some((s) => s.id === savedMix.session!.id)).toBe(true);

    // 200 pinned: saveTabsAsSession refuses to evict and NEVER calls chrome.tabs.remove
    const allPinned: SavedSession[] = [];
    for (let i = 0; i < MAX_SAVED_SESSIONS; i += 1) {
      allPinned.push(makeSession(i, true));
    }
    localStore[LOCAL_SAVED_SESSIONS_KEY] = allPinned;
    vi.mocked(chrome.tabs.remove).mockClear();

    const blocked = await saveTabsAsSession(
      [makeTab({ id: 77, url: 'https://blocked.example/' })],
      { closeTabs: true, fallbackTitle: 'Blocked' }
    );
    expect(blocked).toEqual({
      closedCount: 0,
      skippedIncognitoCount: 0,
      limitReachedPinned: true,
    });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    expect((await getSavedSessions()).every((s) => s.pinned)).toBe(true);

    // reinsertSavedSession refuses to evict existing 200 pinned sessions
    const reinsertBlocked = await reinsertSavedSession(makeSession(999_999, true));
    expect(reinsertBlocked).toBeNull();
    expect((await getSavedSessions()).some((s) => s.id === 's-999999')).toBe(false);

    // importSavedSessions gives priority to existing pinned sessions (preserveIds: true & false)
    const impTrue = await importSavedSessions([makeSession(888_888, true)], { preserveIds: true });
    expect(impTrue.importedCount).toBe(0);
    expect(impTrue.truncatedSessionCount).toBe(1);

    const impFalse = await importSavedSessions([makeSession(777_777, true)], {
      preserveIds: false,
    });
    expect(impFalse.importedCount).toBe(0);
    expect(impFalse.truncatedSessionCount).toBe(1);

    // With 199 pinned + 1 unpinned, importing a pinned session preserves pinned flag & evicts unpinned
    localStore[LOCAL_SAVED_SESSIONS_KEY] = mix;
    const impOk = await importSavedSessions([makeSession(555_555, true)], { preserveIds: false });
    expect(impOk.importedCount).toBe(1);
    const afterImport = await getSavedSessions();
    expect(afterImport.find((s) => s.id === impOk.importedSessionIds[0])?.pinned).toBe(true);
    expect(afterImport.filter((s) => s.pinned).length).toBe(MAX_SAVED_SESSIONS);
    expect(afterImport.some((s) => s.id === 's-9999')).toBe(false);
  });

  it('preserves pinned flag during reinsertSavedSession when slots are available', async () => {
    const pinnedSession: SavedSession = {
      id: 's-pinned-undo',
      title: 'Pinned Undo',
      createdAt: 2000,
      updatedAt: 2000,
      pinned: true,
      tabs: [{ id: 'pu1', url: 'https://undo-pinned.example/', pinned: false }],
    };
    const result = await reinsertSavedSession(pinnedSession);
    expect(result?.pinned).toBe(true);
    const stored = await getSavedSessions();
    expect(stored[0]?.id).toBe('s-pinned-undo');
    expect(stored[0]?.pinned).toBe(true);
  });

  it('sets custom window name to session title when restoring a full session in a new window', async () => {
    const session: SavedSession = {
      id: 's-named-win',
      title: 'Design Sprint',
      createdAt: 5000,
      updatedAt: 5000,
      tabs: [{ id: 'nw1', url: 'https://design.example/', pinned: false }],
    };
    localStore[LOCAL_SAVED_SESSIONS_KEY] = [session];

    const res = await restoreSavedSession(session.id, { openInNewWindow: true });
    expect(res.restoredCount).toBe(1);
    expect(sessionSetMock).toHaveBeenCalledWith({
      tabecho_window_names_v1: [
        expect.objectContaining({
          windowId: 99,
          name: 'Design Sprint',
          incognito: false,
        }),
      ],
    });
  });
});
