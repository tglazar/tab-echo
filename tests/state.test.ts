import { describe, expect, it } from 'vite-plus/test';
import {
  createInitialUiState,
  getEffectiveGroups,
  getFilteredGroupResults,
  getFilteredSavedSessions,
  getFilteredUndoBatches,
  getRemainingMatchingTabs,
  getVisibleTabIds,
} from '../src/popup/state';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import type {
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
