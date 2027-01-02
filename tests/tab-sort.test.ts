import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  SESSION_SORT_UNDO_KEY,
  clearSortUndoForWindow,
  sortTabs,
  undoSortTabs,
} from '../src/background/tab-sort';
import { DEFAULT_SETTINGS, STORAGE_KEY } from '../src/shared/settings';
import { planGroupTabSort, planWindowTabSort, stripWwwPrefix } from '../src/shared/tab-sort';
import {
  MAX_SORT_UNDO_ENTRIES,
  POPUP_CACHE_KEY,
  type TabGroupSnapshot,
  type TabSnapshot,
} from '../src/shared/types';

function makeTab(overrides: Partial<TabSnapshot> & { id: number; index: number }): TabSnapshot {
  return {
    windowId: 1,
    url: `https://example${overrides.id}.com/`,
    title: `Tab ${overrides.id}`,
    active: false,
    pinned: false,
    audible: false,
    incognito: false,
    groupId: -1,
    ...overrides,
  };
}

describe('pure tab sorting plans', () => {
  it('strips www. safely without mangling www.<tld>', () => {
    expect(stripWwwPrefix('www.github.com')).toBe('github.com');
    expect(stripWwwPrefix('WWW.docs.google.com')).toBe('docs.google.com');
    expect(stripWwwPrefix('www.com')).toBe('www.com');
  });

  it('sorts a group by domain (non-HTTP last), numeric title, and recency (missing timestamps last)', () => {
    const groupTabs: TabSnapshot[] = [
      makeTab({ id: 1, index: 2, groupId: 10, url: 'chrome://settings', title: 'Issue 10' }),
      makeTab({
        id: 2,
        index: 3,
        groupId: 10,
        url: 'https://www.zeta.example/',
        title: 'Issue 2',
        lastAccessed: 500,
      }),
      makeTab({
        id: 3,
        index: 4,
        groupId: 10,
        url: 'https://alpha.example/',
        title: 'Issue 1',
        lastAccessed: 1000,
      }),
      makeTab({
        id: 4,
        index: 5,
        groupId: 10,
        url: 'https://beta.example/',
        title: 'Issue 3',
        lastAccessed: 0,
      }),
    ];

    const byDomain = planGroupTabSort(groupTabs, 10, { sortBy: 'domain', locale: 'en' });
    expect(byDomain.baseIndex).toBe(2);
    expect(byDomain.changed).toBe(true);
    expect(byDomain.orderedTabIds).toEqual([3, 4, 2, 1]);

    const byTitle = planGroupTabSort(groupTabs, 10, { sortBy: 'title', locale: 'en' });
    expect(byTitle.orderedTabIds).toEqual([3, 2, 4, 1]);

    const byRecent = planGroupTabSort(groupTabs, 10, {
      sortBy: 'lastAccessed',
      direction: 'desc',
      locale: 'en',
    });
    expect(byRecent.orderedTabIds).toEqual([3, 2, 1, 4]);

    const byOldest = planGroupTabSort(groupTabs, 10, {
      sortBy: 'lastAccessed',
      direction: 'asc',
      locale: 'en',
    });
    expect(byOldest.orderedTabIds).toEqual([2, 3, 1, 4]);

    // Already sorted returns changed: false
    const already = [
      makeTab({ id: 1, index: 0, groupId: 5, url: 'https://a.example/' }),
      makeTab({ id: 2, index: 1, groupId: 5, url: 'https://b.example/' }),
    ];
    expect(planGroupTabSort(already, 5, { sortBy: 'domain', locale: 'en' }).changed).toBe(false);
  });

  it('keeps Split View pairs atomic inside a sort pool', () => {
    const tabs: TabSnapshot[] = [
      makeTab({ id: 1, index: 0, url: 'https://zebra.example/', splitViewId: 77 }),
      makeTab({ id: 2, index: 1, url: 'https://middle.example/' }),
      makeTab({ id: 3, index: 2, url: 'https://aardvark.example/', splitViewId: 77 }),
    ];
    const plan = planWindowTabSort(tabs, [], { sortBy: 'domain', locale: 'en' });
    // Split pair [1, 3] stays contiguous in original relative order (1 before 3)
    expect(plan.ungroupedTabIds).toEqual([2, 1, 3]);
  });

  it('leaves pinned tabs untouched, places coherent groups first, and sorts ungrouped after groups', () => {
    const tabs: TabSnapshot[] = [
      makeTab({ id: 1, index: 0, pinned: true, url: 'https://z-pinned.example/' }),
      makeTab({ id: 2, index: 1, url: 'https://z-ungrouped.example/' }),
      makeTab({ id: 3, index: 2, groupId: 20, url: 'https://delta.example/' }),
      makeTab({ id: 4, index: 3, groupId: 20, url: 'https://alpha.example/' }),
      makeTab({ id: 5, index: 4, url: 'https://a-ungrouped.example/' }),
      makeTab({ id: 6, index: 5, groupId: 10, url: 'https://beta.example/' }),
    ];
    const groups: TabGroupSnapshot[] = [
      { id: 20, windowId: 1, title: 'Docs', color: 'blue', collapsed: false },
      { id: 10, windowId: 1, title: 'App', color: 'green', collapsed: false },
    ];

    const plan = planWindowTabSort(tabs, groups, { sortBy: 'domain', locale: 'en' });
    expect(plan.baseIndex).toBe(1);
    expect(plan.groups).toEqual([
      { groupId: 20, targetIndex: 1, tabIds: [4, 3] },
      { groupId: 10, targetIndex: 3, tabIds: [6] },
    ]);
    expect(plan.ungroupedStartIndex).toBe(4);
    expect(plan.ungroupedTabIds).toEqual([5, 2]);
    expect(plan.finalUnpinnedOrder).toEqual([4, 3, 6, 5, 2]);
  });
});

describe('background sortTabs and undoSortTabs', () => {
  let sessionStore: Record<string, unknown>;
  let syncStore: Record<string, unknown>;
  let tabs: TabSnapshot[];
  let groups: chrome.tabGroups.TabGroup[];
  let localRemoveMock: ReturnType<typeof vi.fn>;
  let groupMoveMock: ReturnType<typeof vi.fn>;

  function moveTabInMock(tabId: number, targetIndex: number) {
    tabs.sort((a, b) => a.index - b.index);
    const currentIdx = tabs.findIndex((t) => t.id === tabId);
    if (currentIdx === -1) return;
    const [tab] = tabs.splice(currentIdx, 1);
    const bounded = Math.max(0, Math.min(targetIndex, tabs.length));
    tabs.splice(bounded, 0, tab!);
    tabs.forEach((t, idx) => {
      t.index = idx;
    });
  }

  beforeEach(() => {
    sessionStore = {};
    syncStore = { [STORAGE_KEY]: structuredClone(DEFAULT_SETTINGS) };
    tabs = [
      makeTab({ id: 1, index: 0, pinned: true, url: 'https://pinned.example/' }),
      makeTab({ id: 2, index: 1, url: 'https://zeta.example/' }),
      makeTab({ id: 3, index: 2, groupId: 10, url: 'https://delta.example/' }),
      makeTab({ id: 4, index: 3, groupId: 10, url: 'https://alpha.example/' }),
      makeTab({ id: 5, index: 4, url: 'https://beta.example/' }),
    ];
    groups = [
      { id: 10, windowId: 1, title: 'Work', color: 'blue', collapsed: false, shared: false },
    ];
    localRemoveMock = vi.fn(async () => {});
    groupMoveMock = vi.fn(async (groupId: number, props: { index: number }) => {
      tabs.sort((a, b) => a.index - b.index);
      const groupItems = tabs.filter((t) => t.groupId === groupId);
      const rest = tabs.filter((t) => t.groupId !== groupId);
      const bounded = Math.max(0, Math.min(props.index, rest.length));
      rest.splice(bounded, 0, ...groupItems);
      rest.forEach((t, idx) => {
        t.index = idx;
      });
      tabs = rest;
      return groups[0]!;
    });

    vi.stubGlobal('chrome', {
      storage: {
        session: {
          get: vi.fn(async (key: string) => ({ [key]: sessionStore[key] })),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(sessionStore, items);
          }),
        },
        sync: {
          get: vi.fn(async (key: string) => ({ [key]: syncStore[key] })),
        },
        local: {
          remove: localRemoveMock,
        },
      },
      action: {
        setBadgeText: vi.fn(async () => {}),
        setBadgeBackgroundColor: vi.fn(async () => {}),
        setTitle: vi.fn(async () => {}),
      },
      windows: {
        WINDOW_ID_NONE: -1,
        getAll: vi.fn(async () => [{ id: 1, incognito: false }]),
      },
      tabs: {
        query: vi.fn(async () => [...tabs].sort((a, b) => a.index - b.index)),
        move: vi.fn(async (id: number, props: { index: number }) => {
          moveTabInMock(id, props.index);
          return {};
        }),
        group: vi.fn(async () => 10),
      },
      tabGroups: {
        TAB_GROUP_ID_NONE: -1,
        query: vi.fn(async () => groups),
        move: groupMoveMock,
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sorts a window coherently via tabGroups.move and restores exact pre-sort order on undo', async () => {
    const res = await sortTabs({ windowId: 1, sortBy: 'domain', direction: 'asc' });
    expect(res.undoId).toBeDefined();
    expect(res.movedCount).toBe(4);
    expect(groupMoveMock).toHaveBeenCalledWith(10, { index: 1 });
    expect(localRemoveMock).toHaveBeenCalledWith(POPUP_CACHE_KEY);
    expect(tabs.map((t) => t.id)).toEqual([1, 4, 3, 5, 2]);

    // Wrong profile cannot pop normal undo record
    expect(await undoSortTabs(res.undoId!, true)).toEqual({ restoredCount: 0 });

    const undone = await undoSortTabs(res.undoId!, false);
    expect(undone.restoredCount).toBe(4);
    expect(tabs.map((t) => t.id)).toEqual([1, 2, 3, 4, 5]);
  });

  it('sorts within a group only, handles fallback if tabGroups.move throws, and caps undo entries at 5', async () => {
    const groupRes = await sortTabs({ windowId: 1, groupId: 10, sortBy: 'domain' });
    expect(groupRes.movedCount).toBe(2);
    expect(tabs.map((t) => t.id)).toEqual([1, 2, 4, 3, 5]);

    const undoneGroup = await undoSortTabs(groupRes.undoId!, false);
    expect(undoneGroup.restoredCount).toBe(2);
    expect(tabs.map((t) => t.id)).toEqual([1, 2, 3, 4, 5]);

    groupMoveMock.mockRejectedValue(new Error('tabGroups.move failed'));
    for (let i = 0; i < MAX_SORT_UNDO_ENTRIES + 2; i += 1) {
      await sortTabs({ windowId: 1, sortBy: i % 2 === 0 ? 'domain' : 'title' });
    }
    const stored = sessionStore[SESSION_SORT_UNDO_KEY] as unknown[];
    expect(stored.length).toBe(MAX_SORT_UNDO_ENTRIES);

    await clearSortUndoForWindow(1);
    expect((sessionStore[SESSION_SORT_UNDO_KEY] as unknown[]).length).toBe(0);
  });
});
