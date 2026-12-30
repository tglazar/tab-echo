import { describe, expect, it } from 'vite-plus/test';
import { buildAllViewSections, getVisibleAllTabIds } from '../src/popup/all-groups';
import { buildNextCacheMap, readValidCachedPayload } from '../src/popup/cache';
import { createInitialUiState, getVisibleTabIds } from '../src/popup/state';
import type { TabFuzzyMatch } from '../src/shared/fuzzy';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import type { PopupStatePayload, TabGroupSnapshot, TabSnapshot } from '../src/shared/types';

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

function toMatch(tab: TabSnapshot): TabFuzzyMatch {
  return { tab, score: 0, titleIndices: [], urlIndices: [] };
}

describe('buildAllViewSections & getVisibleAllTabIds', () => {
  it('orders current window first, groups tabs by Chrome tab group metadata, and computes sleepableIds', () => {
    const tabGroups: TabGroupSnapshot[] = [
      { id: 10, windowId: 1, title: 'Docs', color: 'blue', collapsed: false },
      { id: 20, windowId: 2, title: '', color: 'green', collapsed: false },
    ];
    const matches = [
      toMatch(makeTab({ id: 1, windowId: 2, index: 0, url: 'https://win2.example/', groupId: 20 })),
      toMatch(
        makeTab({
          id: 2,
          windowId: 1,
          index: 0,
          url: 'https://pinned.example/',
          pinned: true,
          groupId: 10,
        })
      ),
      toMatch(
        makeTab({
          id: 3,
          windowId: 1,
          index: 1,
          url: 'https://active.example/',
          active: true,
          groupId: 10,
        })
      ),
      toMatch(makeTab({ id: 4, windowId: 1, index: 2, url: 'https://idle.example/', groupId: 10 })),
      toMatch(
        makeTab({
          id: 5,
          windowId: 1,
          index: 3,
          url: 'https://sleeping.example/',
          discarded: true,
          groupId: 10,
        })
      ),
      toMatch(makeTab({ id: 6, windowId: 1, index: 4, url: 'https://ungrouped.example/' })),
      toMatch(
        makeTab({ id: 7, windowId: 1, index: 5, url: 'https://orphan-group.example/', groupId: 99 })
      ),
    ];

    const settings = structuredClone(DEFAULT_SETTINGS);
    const sections = buildAllViewSections(matches, tabGroups, 1, settings);

    expect(sections.map((s) => s.windowId)).toEqual([1, 2]);
    expect(sections[0]!.blocks.map((b) => b.kind)).toEqual(['group', 'ungrouped']);
    const win1Group = sections[0]!.blocks[0]!;
    if (win1Group.kind !== 'group') throw new Error('Expected group block');
    expect(win1Group.group.title).toBe('Docs');
    expect(win1Group.matches.map((m) => m.tab.id)).toEqual([2, 3, 4, 5]);
    expect(win1Group.sleepableIds).toEqual([4]);

    const win1Ungrouped = sections[0]!.blocks[1]!;
    expect(win1Ungrouped.matches.map((m) => m.tab.id)).toEqual([6, 7]);
  });

  it('skips collapsed groups and collapsed multi-window sections unless autoExpand is true', () => {
    const tabGroups: TabGroupSnapshot[] = [
      { id: 10, windowId: 1, title: 'Docs', color: 'blue', collapsed: false },
      { id: 20, windowId: 2, title: 'News', color: 'red', collapsed: false },
    ];
    const matches = [
      toMatch(makeTab({ id: 1, windowId: 1, url: 'https://a.example/', groupId: 10 })),
      toMatch(makeTab({ id: 2, windowId: 1, url: 'https://b.example/' })),
      toMatch(makeTab({ id: 3, windowId: 2, url: 'https://c.example/', groupId: 20 })),
    ];
    const sections = buildAllViewSections(matches, tabGroups, 1);

    expect(getVisibleAllTabIds(sections, new Set(), new Set([10]), false)).toEqual([2, 3]);
    expect(getVisibleAllTabIds(sections, new Set([2]), new Set(), false)).toEqual([1, 2]);
    expect(getVisibleAllTabIds(sections, new Set([2]), new Set([10]), true)).toEqual([1, 2, 3]);

    // Single window ignores collapsedWindowIds
    const singleWinSections = buildAllViewSections(matches.slice(0, 2), tabGroups, 1);
    expect(getVisibleAllTabIds(singleWinSections, new Set([1]), new Set(), false)).toEqual([1, 2]);
  });

  it('integrates collapse state into getVisibleTabIds and auto-expands during search', () => {
    const tabs = [
      makeTab({ id: 1, windowId: 1, url: 'https://docs.example/', title: 'API Docs', groupId: 10 }),
      makeTab({ id: 2, windowId: 1, url: 'https://home.example/', title: 'Home' }),
    ];
    const ui = createInitialUiState();
    ui.view = 'all';
    ui.collapsedTabGroupIds.add(10);
    ui.data = {
      settings: structuredClone(DEFAULT_SETTINGS),
      currentWindowId: 1,
      activeTabId: 2,
      groups: [],
      totalDuplicateCount: 0,
      allWindowsDuplicateCount: 0,
      allTabs: tabs,
      tabGroups: [{ id: 10, windowId: 1, title: 'Docs', color: 'cyan', collapsed: false }],
    };

    expect(getVisibleTabIds(ui, [])).toEqual([2]);

    ui.query = 'api';
    expect(getVisibleTabIds(ui, [])).toEqual([1]);
  });
});

describe('popup cache tabGroups sanitization', () => {
  it('filters cached tabGroups to visible windowIds and falls back invalid colors to grey', () => {
    const now = 1_700_000_000_000;
    const payload: PopupStatePayload = {
      settings: structuredClone(DEFAULT_SETTINGS),
      currentWindowId: 1,
      activeTabId: 1,
      groups: [],
      totalDuplicateCount: 0,
      allWindowsDuplicateCount: 0,
      allTabs: [makeTab({ id: 1, windowId: 1, url: 'https://a.example/', groupId: 5 })],
      tabGroups: [
        { id: 5, windowId: 1, title: '  Work  ', color: 'purple', collapsed: false },
        { id: 6, windowId: 2, title: 'Other window', color: 'red', collapsed: true },
        {
          id: 7,
          windowId: 1,
          title: 'Bad color',
          color: 'magenta' as TabGroupSnapshot['color'],
          collapsed: false,
        },
      ],
    };

    const next = buildNextCacheMap({}, 1, payload, now);
    const restored = readValidCachedPayload(next, 1, now);
    expect(restored?.tabGroups).toEqual([
      { id: 5, windowId: 1, title: 'Work', color: 'purple', collapsed: false },
      { id: 7, windowId: 1, title: 'Bad color', color: 'grey', collapsed: false },
    ]);
  });
});
