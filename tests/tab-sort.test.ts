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

  it('handles mid-sort tab close without off-by-one, ignores moved-out tabs on group undo, and ungroups/advances cursor accurately on window undo', async () => {
    // 1. Mid-sort tab close in group undo (tab 4 throws once when moving)
    tabs = [
      makeTab({ id: 1, index: 0, pinned: true, url: 'https://pinned.example/' }),
      makeTab({ id: 2, index: 1, groupId: 10, url: 'https://c.example/' }),
      makeTab({ id: 3, index: 2, groupId: 10, url: 'https://b.example/' }),
      makeTab({ id: 4, index: 3, groupId: 10, url: 'https://a.example/' }),
      makeTab({ id: 5, index: 4, groupId: -1, url: 'https://after.example/' }),
    ];
    const tabsApi = chrome.tabs as unknown as {
      move: ReturnType<typeof vi.fn>;
      ungroup?: ReturnType<typeof vi.fn>;
    };
    const moveMock = tabsApi.move;
    const originalMove = moveMock.getMockImplementation() as (
      id: number,
      props: { index: number }
    ) => Promise<Record<string, never>>;
    moveMock.mockImplementation(async (id: number, props: { index: number }) => {
      if (id === 4) {
        tabs = tabs.filter((t) => t.id !== 4);
        tabs.forEach((t, idx) => {
          t.index = idx;
        });
        throw new Error('Tab closed mid-sort');
      }
      return originalMove(id, props);
    });
    const resClose = await sortTabs({ windowId: 1, groupId: 10, sortBy: 'domain' });
    expect(resClose.movedCount).toBe(2);
    // Surviving tabs [3, 2] stay inside [1, 2]; tab 5 stays at index 3 (no off-by-one push)
    expect(tabs.map((t) => t.id)).toEqual([1, 3, 2, 5]);
    moveMock.mockImplementation(originalMove);

    // 2. Group undo skips a tab moved out of the group before undo
    tabs = [
      makeTab({ id: 1, index: 0, groupId: -1, url: 'https://outside.example/' }),
      makeTab({ id: 2, index: 1, groupId: 10, url: 'https://z.example/' }),
      makeTab({ id: 3, index: 2, groupId: 10, url: 'https://a.example/' }),
    ];
    const gSort = await sortTabs({ windowId: 1, groupId: 10, sortBy: 'domain' });
    expect(tabs.map((t) => t.id)).toEqual([1, 3, 2]);
    // User pulls tab 2 out to index 0 before clicking Undo
    tabs.find((t) => t.id === 2)!.groupId = -1;
    moveTabInMock(2, 0);
    const gUndone = await undoSortTabs(gSort.undoId!, false);
    expect(gUndone.restoredCount).toBe(1);
    expect(tabs.map((t) => t.id)).toEqual([2, 1, 3]);

    // 3. Window undo ungroups an absorbed ungrouped tab and accounts for a newly added tab inside a group
    const ungroupMock = vi.fn(async (tabId: number) => {
      const target = tabs.find((t) => t.id === tabId);
      if (target) target.groupId = -1;
    });
    tabsApi.ungroup = ungroupMock;

    tabs = [
      makeTab({ id: 1, index: 0, groupId: 10, url: 'https://alpha.example/' }),
      makeTab({ id: 2, index: 1, groupId: -1, url: 'https://u1.example/' }),
      makeTab({ id: 3, index: 2, groupId: 20, url: 'https://beta.example/' }),
    ];
    groups = [
      { id: 10, windowId: 1, title: 'G10', color: 'blue', collapsed: false, shared: false },
      { id: 20, windowId: 1, title: 'G20', color: 'green', collapsed: false, shared: false },
    ];
    const wSort = await sortTabs({ windowId: 1, sortBy: 'domain' });
    expect(tabs.map((t) => t.id)).toEqual([1, 3, 2]);

    // Before Undo: user opened a new tab (id 99) inside group 10 and Chromium absorbed tab 2 into group 20
    tabs.splice(
      1,
      0,
      makeTab({ id: 99, index: 1, groupId: 10, url: 'https://new-in-g10.example/' })
    );
    tabs.find((t) => t.id === 2)!.groupId = 20;
    tabs.forEach((t, idx) => {
      t.index = idx;
    });

    await undoSortTabs(wSort.undoId!, false);
    expect(ungroupMock).toHaveBeenCalledWith(2);
    expect(tabs.find((t) => t.id === 2)?.groupId).toBe(-1);
    // Group 10 stays contiguous ([1, 99]), followed by ungrouped 2, then group 20 ([3])
    expect(tabs.map((t) => t.id)).toEqual([1, 99, 2, 3]);
  });
});
