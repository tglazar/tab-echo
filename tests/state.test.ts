import { describe, expect, it } from 'vite-plus/test';
import { buildFilterMenuModel } from '../src/popup/filter-menu';
import {
  createInitialUiState,
  getEffectiveGroups,
  getFilteredAutoSnapshots,
  getFilteredGroupResults,
  getFilteredSavedSessions,
  getFilteredTabResults,
  getFilteredUndoBatches,
  getRemainingMatchingTabs,
  getVisibleTabIds,
  pruneExpandedSnapshots,
  remapKeeperOverrides,
} from '../src/popup/state';
import { parseSearchQuery } from '../src/shared/search-query';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import type {
  AutoSnapshot,
  DuplicateGroup,
  PopupStatePayload,
  SavedSession,
  TabSnapshot,
  UndoBatch,
} from '../src/shared/types';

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

function makeUi(
  tabs: TabSnapshot[],
  groups: DuplicateGroup[],
  overrides?: Partial<PopupStatePayload>
) {
  const ui = createInitialUiState();
  ui.data = {
    settings: structuredClone(DEFAULT_SETTINGS),
    currentWindowId: 1,
    activeTabId: tabs[0]?.id ?? null,
    groups,
    totalDuplicateCount: groups.reduce((sum, g) => sum + g.closableIds.length, 0),
    allWindowsDuplicateCount: groups.reduce((sum, g) => sum + g.closableIds.length, 0),
    allTabs: tabs,
    ...overrides,
  };
  return ui;
}

describe('popup state selection visibility', () => {
  it('treats command palette queries (>...) as empty tab filters so select-all stays enabled', () => {
    const tabs = [
      makeTab({ id: 1, url: 'https://github.com/a', title: 'Alpha' }),
      makeTab({ id: 2, url: 'https://github.com/b', title: 'Beta' }),
    ];
    const ui = makeUi(tabs, []);
    ui.view = 'all';
    ui.query = '>';
    expect(getVisibleTabIds(ui, [])).toEqual([1, 2]);

    ui.query = '>zaznacz';
    expect(getVisibleTabIds(ui, [])).toEqual([1, 2]);
  });

  it('deduplicates remaining matching tabs from duplicate cards during search', () => {
    const tabs = [
      makeTab({ id: 10, url: 'https://github.com/dup', title: 'GitHub Dup' }),
      makeTab({ id: 11, url: 'https://github.com/dup', title: 'GitHub Dup' }),
      makeTab({ id: 30, url: 'https://github.com/unique', title: 'GitHub Unique' }),
      makeTab({ id: 40, url: 'https://example.org/', title: 'Other' }),
    ];
    const group: DuplicateGroup = {
      key: 'w:1|https://github.com/dup',
      displayUrl: 'https://github.com/dup',
      hostname: 'github.com',
      tabs: [tabs[0]!, tabs[1]!],
      keeperId: 10,
      closableIds: [11],
      protectedIds: [],
      windowIds: [1],
    };
    const ui = makeUi(tabs, [group]);
    ui.view = 'duplicates';
    ui.query = 'github';

    const effective = getEffectiveGroups(ui.data!, ui.keeperOverrides);
    const groupResults = getFilteredGroupResults(effective, ui.query);
    const remaining = getRemainingMatchingTabs(ui, groupResults);
    expect(remaining.map((m) => m.tab.id)).toEqual([30]);

    const visibleIds = getVisibleTabIds(ui, effective);
    expect(visibleIds).toEqual([10, 11, 30]);
    expect(new Set(visibleIds).size).toBe(visibleIds.length);
  });

  it('orders current window first in all-windows view', () => {
    const tabs = [
      makeTab({ id: 1, windowId: 2, index: 0, url: 'https://other.example/' }),
      makeTab({ id: 2, windowId: 1, index: 0, url: 'https://current.example/' }),
      makeTab({ id: 3, windowId: 3, index: 0, url: 'https://third.example/' }),
    ];
    const ui = makeUi(tabs, [], {
      currentWindowId: 1,
      settings: { ...structuredClone(DEFAULT_SETTINGS), scope: 'all-windows' },
    });
    ui.view = 'all';

    expect(getVisibleTabIds(ui, [])).toEqual([2, 1, 3]);
  });

  it('returns empty visible tab ids for history view and filters batches with exact phrases', () => {
    const ui = createInitialUiState();
    ui.view = 'history';
    ui.data = {
      settings: structuredClone(DEFAULT_SETTINGS),
      currentWindowId: 1,
      activeTabId: null,
      groups: [],
      totalDuplicateCount: 0,
      allWindowsDuplicateCount: 0,
      allTabs: [makeTab({ id: 1, url: 'https://a.example/' })],
    };
    expect(getVisibleTabIds(ui, [])).toEqual([]);

    const batches: UndoBatch[] = [
      {
        id: 'b1',
        createdAt: 1000,
        source: 'bulk',
        tabs: [
          {
            id: 'b1:0',
            url: 'https://github.com/tglazar/tab-echo/pulls',
            title: 'Pull Requests — TabEcho',
            windowId: 1,
            index: 0,
            pinned: false,
            groupId: -1,
          },
          {
            id: 'b1:1',
            url: 'https://example.com/pull/open/requests',
            title: 'Pull Open Requests',
            windowId: 1,
            index: 1,
            pinned: false,
            groupId: -1,
          },
        ],
      },
    ];

    const exact = getFilteredUndoBatches(batches, '"pull requests"');
    expect(exact).toHaveLength(1);
    expect(exact[0]!.records.map((r) => r.record.id)).toEqual(['b1:0']);
    expect(exact[0]!.records[0]!.titleIndices.length).toBeGreaterThan(0);

    expect(getFilteredUndoBatches(batches, '"nonexistent phrase"')).toEqual([]);
  });

  it('returns empty visible tab ids for saved view and filters sessions by title or tab', () => {
    const ui = createInitialUiState();
    ui.view = 'saved';
    ui.data = {
      settings: structuredClone(DEFAULT_SETTINGS),
      currentWindowId: 1,
      activeTabId: null,
      groups: [],
      totalDuplicateCount: 0,
      allWindowsDuplicateCount: 0,
      allTabs: [makeTab({ id: 1, url: 'https://a.example/' })],
    };
    expect(getVisibleTabIds(ui, [])).toEqual([]);

    const sessions: SavedSession[] = [
      {
        id: 's1',
        title: 'Vacation Planning',
        createdAt: 1000,
        updatedAt: 1000,
        tabs: [
          { id: 's1:0', url: 'https://booking.com/hotels', title: 'Hotels Rome', pinned: false },
          { id: 's1:1', url: 'https://maps.google.com/', title: 'Maps', pinned: false },
        ],
      },
    ];

    const byTitle = getFilteredSavedSessions(sessions, 'vacation');
    expect(byTitle).toHaveLength(1);
    expect(byTitle[0]!.partialTabMatch).toBe(false);
    expect(byTitle[0]!.tabs).toHaveLength(2);
    expect(byTitle[0]!.titleIndices.length).toBeGreaterThan(0);

    const byTab = getFilteredSavedSessions(sessions, 'rome');
    expect(byTab).toHaveLength(1);
    expect(byTab[0]!.partialTabMatch).toBe(true);
    expect(byTab[0]!.tabs.map((t) => t.tab.id)).toEqual(['s1:0']);
  });
});

describe('search filter tokens integration in popup state', () => {
  const NOW = 1_700_000_000_000;
  const DAY_MS = 86_400_000;

  it('filters All Tabs with filter-only queries in original order and ranks mixed queries by score', () => {
    const tabs = [
      makeTab({
        id: 1,
        url: 'https://reddit.com/r/chrome',
        title: 'Chrome Sub',
        lastAccessed: NOW - 20 * DAY_MS,
        pinned: true,
      }),
      makeTab({
        id: 2,
        url: 'https://old.reddit.com/r/extensions',
        title: 'Extensions Guide',
        lastAccessed: NOW - 15 * DAY_MS,
        discarded: true,
        frozen: true,
      }),
      makeTab({
        id: 3,
        url: 'https://github.com/tglazar/tab-echo',
        title: 'TabEcho',
        audible: true,
        groupId: 7,
        lastAccessed: NOW - 1 * DAY_MS,
      }),
      makeTab({
        id: 4,
        url: 'https://github.com/tglazar/tab-echo',
        title: 'TabEcho Copy',
        lastAccessed: NOW - 1 * DAY_MS,
      }),
    ];
    const dupGroup: DuplicateGroup = {
      key: 'w:1|https://github.com/tglazar/tab-echo',
      displayUrl: 'https://github.com/tglazar/tab-echo',
      hostname: 'github.com',
      tabs: [tabs[2]!, tabs[3]!],
      keeperId: 3,
      closableIds: [4],
      protectedIds: [],
      windowIds: [1],
    };

    const ui = makeUi(tabs, [dupGroup]);
    ui.view = 'all';

    ui.query = 'older:14d site:reddit.com';
    expect(getFilteredTabResults(ui, NOW).map((m) => m.tab.id)).toEqual([1, 2]);

    ui.query = 'is:pinned';
    expect(getFilteredTabResults(ui, NOW).map((m) => m.tab.id)).toEqual([1]);

    ui.query = 'is:discarded is:frozen';
    expect(getFilteredTabResults(ui, NOW).map((m) => m.tab.id)).toEqual([2]);

    ui.query = 'is:audible in:group';
    expect(getFilteredTabResults(ui, NOW).map((m) => m.tab.id)).toEqual([3]);

    ui.query = 'is:dup';
    expect(getFilteredTabResults(ui, NOW).map((m) => m.tab.id)).toEqual([3, 4]);

    ui.query = '-is:dup';
    expect(getFilteredTabResults(ui, NOW).map((m) => m.tab.id)).toEqual([1, 2]);

    ui.query = 'site:reddit.com extensions';
    const mixed = getFilteredTabResults(ui, NOW);
    expect(mixed.map((m) => m.tab.id)).toEqual([2]);
    expect(mixed[0]!.score).toBeGreaterThan(0);
    expect(mixed[0]!.titleIndices.length).toBeGreaterThan(0);
  });

  it('filters duplicate groups and updates getVisibleTabIds for filter-only queries', () => {
    const tabs = [
      makeTab({
        id: 1,
        url: 'https://github.com/a',
        title: 'Repo A',
        pinned: true,
        lastAccessed: NOW - 10 * DAY_MS,
      }),
      makeTab({
        id: 2,
        url: 'https://github.com/a',
        title: 'Repo A Copy',
        lastAccessed: NOW - 10 * DAY_MS,
      }),
      makeTab({
        id: 3,
        url: 'https://reddit.com/old',
        title: 'Old Reddit Post',
        lastAccessed: NOW - 20 * DAY_MS,
      }),
    ];
    const group: DuplicateGroup = {
      key: 'w:1|https://github.com/a',
      displayUrl: 'https://github.com/a',
      hostname: 'github.com',
      tabs: [tabs[0]!, tabs[1]!],
      keeperId: 1,
      closableIds: [2],
      protectedIds: [1],
      windowIds: [1],
    };

    const ui = makeUi(tabs, [group]);
    ui.view = 'duplicates';

    ui.query = 'is:pinned';
    expect(getFilteredGroupResults([group], ui.query, NOW)).toHaveLength(1);
    expect(getVisibleTabIds(ui, [group], NOW)).toEqual([1]);

    ui.query = '-is:pinned';
    expect(getVisibleTabIds(ui, [group], NOW)).toEqual([2, 3]);

    ui.query = 'older:14d site:reddit.com';
    expect(getFilteredGroupResults([group], ui.query, NOW)).toHaveLength(0);
    expect(getVisibleTabIds(ui, [group], NOW)).toEqual([3]);

    ui.query = '-is:dup';
    expect(getFilteredGroupResults([group], ui.query, NOW)).toHaveLength(0);
    expect(getVisibleTabIds(ui, [group], NOW)).toEqual([3]);

    // When keeper is filtered out by is:pinned=false, header title must not match keeper-only text,
    // while URL/hostname still highlights in the card header.
    const mixedGroup: DuplicateGroup = {
      ...group,
      tabs: [
        makeTab({ id: 1, url: 'https://github.com/a', title: 'AlphaKeeper', pinned: true }),
        makeTab({ id: 2, url: 'https://github.com/a', title: 'BetaCopy', pinned: false }),
      ],
      keeperId: 1,
    };
    expect(getFilteredGroupResults([mixedGroup], '-is:pinned alphakeeper', NOW)).toHaveLength(0);
    expect(getFilteredGroupResults([mixedGroup], '-is:pinned betacopy', NOW)).toHaveLength(1);

    const urlHeaderMatch = getFilteredGroupResults([mixedGroup], '-is:pinned github', NOW);
    expect(urlHeaderMatch).toHaveLength(1);
    expect(urlHeaderMatch[0]!.cardTitleIndices).toEqual([]);
    expect(urlHeaderMatch[0]!.cardUrlIndices.length).toBeGreaterThan(0);
  });

  it('builds filter menu model with accurate counts, epoch-zero guard, active states, and top HTTP domains', () => {
    const tabs = [
      makeTab({
        id: 1,
        url: 'https://github.com/a',
        pinned: true,
        lastAccessed: NOW - 10 * DAY_MS,
      }),
      makeTab({
        id: 2,
        url: 'https://github.com/a',
        audible: true,
        discarded: true,
        frozen: true,
        groupId: 3,
        splitViewId: 0,
        lastAccessed: 0,
      }),
      makeTab({
        id: 3,
        url: 'chrome://settings',
        lastAccessed: NOW - 1 * DAY_MS,
      }),
    ];
    const group: DuplicateGroup = {
      key: 'w:1|https://github.com/a',
      displayUrl: 'https://github.com/a',
      hostname: 'github.com',
      tabs: [tabs[0]!, tabs[1]!],
      keeperId: 1,
      closableIds: [2],
      protectedIds: [1],
      windowIds: [1],
    };
    const ui = makeUi(tabs, [group]);
    const model = buildFilterMenuModel(
      ui.data!,
      [group],
      parseSearchQuery('is:split site:github.com'),
      NOW
    );
    const byToken = new Map(model.quickFilters.map((f) => [f.token, f]));
    const staleByToken = new Map(model.staleFilters.map((f) => [f.token, f]));
    expect(byToken.get('is:dup')?.count).toBe(2);
    expect(byToken.get('is:pinned')?.count).toBe(1);
    expect(byToken.get('is:audible')?.count).toBe(1);
    expect(byToken.get('is:discarded')?.count).toBe(1);
    expect(byToken.get('is:frozen')?.count).toBe(1);
    expect(byToken.get('in:group')?.count).toBe(1);
    expect(byToken.get('in:split')?.count).toBe(1);
    expect(byToken.get('in:split')?.active).toBe(true);
    expect(byToken.has('older:7d')).toBe(false);
    expect(staleByToken.get('older:7d')?.count).toBe(1);
    expect(staleByToken.get('older:3d')?.count).toBe(1);
    expect(staleByToken.get('older:30d')?.count).toBe(0);
    expect(model.topDomains).toEqual([
      { token: 'site:github.com', domain: 'github.com', count: 2, active: true },
    ]);
    expect(model.activeFilterCount).toBe(2);
  });

  it('filters saved sessions and undo history without leaking non-matching tabs via session title', () => {
    const sessions: SavedSession[] = [
      {
        id: 's1',
        title: 'GitHub Research',
        createdAt: NOW - 10 * DAY_MS,
        updatedAt: NOW - 10 * DAY_MS,
        tabs: [
          { id: 's1:0', url: 'https://github.com/a', title: 'Repo', pinned: true },
          { id: 's1:1', url: 'https://docs.example.com/', title: 'Docs', pinned: false },
        ],
      },
      {
        id: 's2',
        title: 'Fresh Session',
        createdAt: NOW - 1 * DAY_MS,
        updatedAt: NOW - 1 * DAY_MS,
        tabs: [{ id: 's2:0', url: 'https://news.ycombinator.com/', title: 'HN', pinned: false }],
      },
    ];

    const bySite = getFilteredSavedSessions(sessions, 'site:github.com', NOW);
    expect(bySite).toHaveLength(1);
    expect(bySite[0]!.partialTabMatch).toBe(true);
    expect(bySite[0]!.tabs.map((t) => t.tab.id)).toEqual(['s1:0']);

    expect(getFilteredSavedSessions(sessions, 'site:nonexistent.org github', NOW)).toEqual([]);
    expect(
      getFilteredSavedSessions(sessions, 'older:7d is:pinned', NOW).map((m) => m.session.id)
    ).toEqual(['s1']);

    const batches: UndoBatch[] = [
      {
        id: 'b1',
        createdAt: NOW - 10 * DAY_MS,
        source: 'duplicates',
        tabs: [
          {
            id: 'b1:0',
            url: 'https://github.com/a',
            title: 'Repo',
            windowId: 1,
            index: 0,
            pinned: true,
            groupId: -1,
          },
          {
            id: 'b1:1',
            url: 'https://reddit.com/r/chrome',
            title: 'Reddit',
            windowId: 1,
            index: 1,
            pinned: false,
            groupId: -1,
          },
        ],
      },
    ];

    const filteredBatches = getFilteredUndoBatches(batches, 'is:dup older:7d site:reddit.com', NOW);
    expect(filteredBatches).toHaveLength(1);
    expect(filteredBatches[0]!.records.map((r) => r.record.id)).toEqual(['b1:1']);
  });

  it('remaps keeper overrides when Chrome replaces a discarded tab ID', () => {
    const overrides = new Map<string, number>([
      ['w:1|https://a.example/', 10],
      ['w:1|https://b.example/', 20],
    ]);

    remapKeeperOverrides(overrides, 10, 101);
    expect(overrides.get('w:1|https://a.example/')).toBe(101);
    expect(overrides.get('w:1|https://b.example/')).toBe(20);

    // No-op when removed ID is not present
    remapKeeperOverrides(overrides, 999, 1000);
    expect(overrides.size).toBe(2);
  });
});

describe('crash backup snapshots UI state and filtering', () => {
  const NOW = 1_700_000_000_000;
  const DAY_MS = 86_400_000;

  const makeSnapshots = (): AutoSnapshot[] => [
    {
      id: 'snap-new',
      createdAt: NOW - 1 * DAY_MS,
      reason: 'auto',
      signature: 'sig-new',
      windowCount: 2,
      tabCount: 3,
      windows: [
        {
          tabs: [
            {
              id: 'snap-new:w0:0',
              url: 'https://github.com/tglazar/tab-echo',
              title: 'TabEcho Repo',
              pinned: true,
            },
          ],
        },
        {
          tabs: [
            {
              id: 'snap-new:w1:0',
              url: 'https://docs.example.com/guide',
              title: 'API Reference',
              pinned: false,
              groupKey: 'g-work',
            },
            {
              id: 'snap-new:w1:1',
              url: 'https://news.ycombinator.com/',
              title: 'Hacker News',
              pinned: false,
            },
          ],
          groups: [{ id: 'g-work', title: 'Backend Docs', color: 'blue', collapsed: false }],
        },
      ],
    },
    {
      id: 'snap-old',
      createdAt: NOW - 10 * DAY_MS,
      reason: 'manual',
      signature: 'sig-old',
      windowCount: 1,
      tabCount: 1,
      windows: [
        {
          tabs: [
            {
              id: 'snap-old:w0:0',
              url: 'https://wikipedia.org/',
              title: 'Wikipedia',
              pinned: false,
            },
          ],
        },
      ],
    },
  ];

  it('defaults savedSubView to sessions and auto-expands only the newest snapshot once', () => {
    const ui = createInitialUiState();
    expect(ui.savedSubView).toBe('sessions');
    expect(ui.confirmClearSnapshots).toBe(false);
    expect(ui.snapshotsExpandInitialized).toBe(false);

    const snaps = makeSnapshots();
    pruneExpandedSnapshots(snaps, ui);
    expect(ui.snapshotsExpandInitialized).toBe(true);
    expect(Array.from(ui.expandedSnapshotIds)).toEqual(['snap-new']);

    // Collapsing the newest snapshot persists across subsequent prune calls
    ui.expandedSnapshotIds.delete('snap-new');
    pruneExpandedSnapshots(snaps, ui);
    expect(Array.from(ui.expandedSnapshotIds)).toEqual([]);

    // Deleting a snapshot prunes its expanded ID
    ui.expandedSnapshotIds.add('snap-old');
    pruneExpandedSnapshots([snaps[0]!], ui);
    expect(ui.expandedSnapshotIds.has('snap-old')).toBe(false);

    // Clearing all snapshots resets the initialization flag
    pruneExpandedSnapshots([], ui);
    expect(ui.snapshotsExpandInitialized).toBe(false);
    expect(ui.expandedSnapshotIds.size).toBe(0);
  });

  it('filters snapshots by fuzzy tab text, group title, and filter tokens while preserving original windowIndex', () => {
    const snaps = makeSnapshots();

    // Matches tab in window index 1 only — original windowIndex must stay 1
    const byTab = getFilteredAutoSnapshots(snaps, 'hacker', NOW);
    expect(byTab).toHaveLength(1);
    expect(byTab[0]!.snapshot.id).toBe('snap-new');
    expect(byTab[0]!.partialMatch).toBe(true);
    expect(byTab[0]!.windows).toHaveLength(1);
    expect(byTab[0]!.windows[0]!.windowIndex).toBe(1);
    expect(byTab[0]!.windows[0]!.totalTabCount).toBe(2);
    expect(byTab[0]!.windows[0]!.tabs.map((t) => t.tab.id)).toEqual(['snap-new:w1:1']);

    // Matches group title -> returns tab inside that group
    const byGroup = getFilteredAutoSnapshots(snaps, 'backend', NOW);
    expect(byGroup).toHaveLength(1);
    expect(byGroup[0]!.windows[0]!.windowIndex).toBe(1);
    expect(byGroup[0]!.windows[0]!.tabs.map((t) => t.tab.id)).toEqual(['snap-new:w1:0']);

    // Search filters (is:pinned, in:group, older:7d, site:)
    const pinned = getFilteredAutoSnapshots(snaps, 'is:pinned', NOW);
    expect(pinned.map((m) => m.snapshot.id)).toEqual(['snap-new']);
    expect(pinned[0]!.windows[0]!.windowIndex).toBe(0);

    const grouped = getFilteredAutoSnapshots(snaps, 'in:group', NOW);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]!.windows[0]!.windowIndex).toBe(1);
    expect(grouped[0]!.windows[0]!.tabs.map((t) => t.tab.id)).toEqual(['snap-new:w1:0']);

    const older = getFilteredAutoSnapshots(snaps, 'older:7d', NOW);
    expect(older.map((m) => m.snapshot.id)).toEqual(['snap-old']);
  });
});
