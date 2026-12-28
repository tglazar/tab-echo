import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  LOCAL_SAVED_SESSIONS_KEY,
  MAX_SAVED_SESSIONS,
  MAX_TABS_PER_SESSION,
  deleteSavedSession,
  deleteSavedSessions,
  getSavedSessions,
  importSavedSessions,
  normalizeSavedSessions,
  reinsertSavedSession,
  renameSavedSession,
  restoreSavedSession,
  saveTabsAsSession,
  suggestSessionTitle,
} from '../src/background/sessions';
import { isRecentlyRestoredTab } from '../src/background/undo';
import { DEFAULT_SETTINGS, STORAGE_KEY } from '../src/shared/settings';
import type { SavedSession, TabEchoSettings, TabSnapshot } from '../src/shared/types';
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
        },
        session: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => {}),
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
    });
    expect(await getSavedSessions()).toHaveLength(MAX_SAVED_SESSIONS);
  });
});
