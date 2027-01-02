import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { buildCommands, type CommandContext } from '../src/popup/commands';
import { buildFilterMenuModel } from '../src/popup/filter-menu';
import { shouldHandleArrowRowNavigation } from '../src/popup/keyboard';
import { createInitialUiState, getFilteredTabResults, getVisibleTabIds } from '../src/popup/state';
import { parseSearchQuery } from '../src/shared/search-query';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import {
  DAY_MS,
  DEFAULT_STALE_THRESHOLD_DAYS,
  STALE_THRESHOLD_DAYS,
  getStaleActionSummary,
  getStaleAgeDays,
  getStaleCountsByThreshold,
  getStaleTabs,
  isTabStale,
} from '../src/shared/stale-tabs';
import type { TabSnapshot } from '../src/shared/types';

const NOW = 1_750_000_000_000;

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

describe('stale-tabs pure logic', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('exposes canonical thresholds and default', () => {
    expect(STALE_THRESHOLD_DAYS).toEqual([3, 7, 30]);
    expect(DEFAULT_STALE_THRESHOLD_DAYS).toBe(7);
  });

  it('excludes active tabs and invalid lastAccessed values', () => {
    const oldTs = NOW - 40 * DAY_MS;

    expect(isTabStale({ active: true, lastAccessed: oldTs }, 3, NOW)).toBe(false);
    expect(isTabStale({ active: false, lastAccessed: undefined }, 3, NOW)).toBe(false);
    expect(isTabStale({ active: false, lastAccessed: 0 }, 3, NOW)).toBe(false);
    expect(isTabStale({ active: false, lastAccessed: -1000 }, 3, NOW)).toBe(false);
    expect(isTabStale({ active: false, lastAccessed: Number.NaN }, 3, NOW)).toBe(false);
    expect(isTabStale({ active: false, lastAccessed: Number.POSITIVE_INFINITY }, 3, NOW)).toBe(
      false
    );

    expect(isTabStale({ active: false, lastAccessed: NOW - 3 * DAY_MS + 1 }, 3, NOW)).toBe(false);
    expect(isTabStale({ active: false, lastAccessed: NOW - 3 * DAY_MS }, 3, NOW)).toBe(true);
    expect(isTabStale({ active: false, lastAccessed: NOW - 7 * DAY_MS }, 7, NOW)).toBe(true);
    expect(isTabStale({ active: false, lastAccessed: NOW - 30 * DAY_MS }, 30, NOW)).toBe(true);
  });

  it('computes floored non-negative age in days', () => {
    expect(getStaleAgeDays(NOW + 5000, NOW)).toBe(0);
    expect(getStaleAgeDays(NOW - 3 * DAY_MS, NOW)).toBe(3);
    expect(getStaleAgeDays(NOW - 7.9 * DAY_MS, NOW)).toBe(7);
  });

  it('sorts stale tabs oldest first with deterministic tie-breakers', () => {
    const tabs = [
      makeTab({ id: 1, windowId: 1, index: 0, url: 'https://new.example/', lastAccessed: NOW }),
      makeTab({
        id: 2,
        windowId: 1,
        index: 1,
        url: 'https://active.example/',
        active: true,
        lastAccessed: NOW - 50 * DAY_MS,
      }),
      makeTab({
        id: 3,
        windowId: 1,
        index: 2,
        url: 'https://mid.example/',
        lastAccessed: NOW - 10 * DAY_MS,
      }),
      makeTab({
        id: 4,
        windowId: 2,
        index: 0,
        url: 'https://oldest-win2.example/',
        lastAccessed: NOW - 35 * DAY_MS,
      }),
      makeTab({
        id: 5,
        windowId: 1,
        index: 4,
        url: 'https://oldest-win1-b.example/',
        lastAccessed: NOW - 35 * DAY_MS,
      }),
      makeTab({
        id: 6,
        windowId: 1,
        index: 3,
        url: 'https://oldest-win1-a.example/',
        lastAccessed: NOW - 35 * DAY_MS,
      }),
    ];

    expect(getStaleTabs(tabs, 3, NOW).map((t) => t.id)).toEqual([6, 5, 4, 3]);
    expect(getStaleTabs(tabs, 7, NOW).map((t) => t.id)).toEqual([6, 5, 4, 3]);
    expect(getStaleTabs(tabs, 30, NOW).map((t) => t.id)).toEqual([6, 5, 4]);
    expect(getStaleCountsByThreshold(tabs, NOW)).toEqual({ 3: 4, 7: 4, 30: 3 });
  });

  it('computes action summary enforcing protection, discardability, and Incognito isolation', () => {
    vi.stubGlobal('chrome', {
      runtime: { getURL: (path: string) => `chrome-extension://abc/${path}` },
    });

    const staleTabs = [
      makeTab({ id: 1, url: 'https://normal.example/', lastAccessed: NOW - 10 * DAY_MS }),
      makeTab({
        id: 2,
        url: 'https://sleeping.example/',
        discarded: true,
        lastAccessed: NOW - 12 * DAY_MS,
      }),
      makeTab({
        id: 3,
        url: 'https://pinned.example/',
        pinned: true,
        lastAccessed: NOW - 15 * DAY_MS,
      }),
      makeTab({
        id: 4,
        url: 'https://audible.example/',
        audible: true,
        lastAccessed: NOW - 15 * DAY_MS,
      }),
      makeTab({
        id: 5,
        url: 'https://split.example/',
        splitViewId: 2,
        lastAccessed: NOW - 15 * DAY_MS,
      }),
      makeTab({
        id: 6,
        url: 'https://secret.example/',
        incognito: true,
        lastAccessed: NOW - 14 * DAY_MS,
      }),
      makeTab({
        id: 7,
        url: 'chrome://newtab/',
        lastAccessed: NOW - 14 * DAY_MS,
      }),
      makeTab({
        id: 8,
        url: 'chrome-extension://abc/options.html',
        lastAccessed: NOW - 14 * DAY_MS,
      }),
      makeTab({
        id: 9,
        url: 'chrome://settings',
        lastAccessed: NOW - 14 * DAY_MS,
      }),
    ];

    const summary = getStaleActionSummary(staleTabs, structuredClone(DEFAULT_SETTINGS));
    expect(summary.sleepableIds).toEqual([1, 6, 7, 8, 9]);
    expect(summary.saveableIds).toEqual([1, 2, 9]);
    expect(summary.closableIds).toEqual([1, 2, 6, 7, 8, 9]);
    expect(summary.protectedCount).toBe(3);
    expect(summary.alreadyDiscardedCount).toBe(1);
    expect(summary.incognitoCount).toBe(1);

    // Turning off protection unlocks pinned/audible/split tabs
    const unprotectedSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      protectPinned: false,
      protectAudible: false,
      protectSplitView: false,
    };
    const unprotectedSummary = getStaleActionSummary(staleTabs, unprotectedSettings);
    expect(unprotectedSummary.protectedCount).toBe(0);
    expect(unprotectedSummary.closableIds).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(unprotectedSummary.saveableIds).toEqual([1, 2, 3, 4, 5, 9]);
    expect(unprotectedSummary.sleepableIds).toEqual([1, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe('contextual stale preset filtering in All view', () => {
  it('filters stale tabs oldest-first in All view with positive older: tokens and flat all-windows order', () => {
    const tabs = [
      makeTab({
        id: 1,
        windowId: 1,
        url: 'https://github.com/old',
        title: 'Old Repo',
        lastAccessed: NOW - 20 * DAY_MS,
      }),
      makeTab({
        id: 2,
        windowId: 2,
        url: 'https://docs.example.com/guide',
        title: 'API Guide',
        discarded: true,
        lastAccessed: NOW - 25 * DAY_MS,
      }),
      makeTab({
        id: 3,
        windowId: 1,
        url: 'https://fresh.example.com/',
        title: 'Fresh Page',
        lastAccessed: NOW - 1 * DAY_MS,
      }),
      makeTab({
        id: 4,
        windowId: 1,
        url: 'https://github.com/active',
        title: 'Active Repo',
        active: true,
        lastAccessed: NOW - 50 * DAY_MS,
      }),
    ];

    const ui = createInitialUiState();
    ui.view = 'all';
    ui.query = 'older:7d';
    ui.data = {
      settings: { ...structuredClone(DEFAULT_SETTINGS), scope: 'all-windows' },
      currentWindowId: 1,
      activeTabId: 4,
      groups: [],
      totalDuplicateCount: 0,
      allWindowsDuplicateCount: 0,
      allTabs: tabs,
    };

    // Flat global oldest-first order (window 2 tab @ 25d comes before window 1 tab @ 20d)
    expect(getVisibleTabIds(ui, [], NOW)).toEqual([2, 1]);

    ui.query = 'older:7d is:discarded';
    expect(getFilteredTabResults(ui, NOW).map((m) => m.tab.id)).toEqual([2]);

    ui.query = 'older:7d site:github.com';
    expect(getVisibleTabIds(ui, [], NOW)).toEqual([1]);

    ui.query = 'older:7d guide';
    expect(getFilteredTabResults(ui, NOW).map((m) => m.tab.id)).toEqual([2]);

    ui.query = 'older:30d';
    expect(getVisibleTabIds(ui, [], NOW)).toEqual([]);

    // Negated -older:7d keeps default window-grouped order (current window first)
    ui.query = '-older:7d';
    expect(getVisibleTabIds(ui, [], NOW)).toEqual([3, 4]);
  });
});

describe('keyboard arrow guard for stale threshold radiogroup', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('prevents ArrowUp/ArrowDown row hijacking on radio, tab, defaultPrevented, and non-search text inputs', () => {
    class MockHTMLElement {
      isContentEditable = false;
      private attrs = new Map<string, string>();
      constructor(role?: string) {
        if (role) this.attrs.set('role', role);
      }
      getAttribute(name: string): string | null {
        return this.attrs.get(name) ?? null;
      }
    }
    class MockHTMLTextAreaElement extends MockHTMLElement {}
    class MockHTMLInputElement extends MockHTMLElement {
      type: string;
      constructor(type: string) {
        super();
        this.type = type;
      }
    }

    vi.stubGlobal('HTMLElement', MockHTMLElement);
    vi.stubGlobal('HTMLTextAreaElement', MockHTMLTextAreaElement);
    vi.stubGlobal('HTMLInputElement', MockHTMLInputElement);

    const searchInput = new MockHTMLInputElement('search') as unknown as Element;
    const radioBtn = new MockHTMLElement('radio') as unknown as Element;
    const tabBtn = new MockHTMLElement('tab') as unknown as Element;
    const otherInput = new MockHTMLInputElement('text') as unknown as Element;
    const rowBtn = new MockHTMLElement() as unknown as Element;

    expect(shouldHandleArrowRowNavigation({ defaultPrevented: false }, radioBtn, searchInput)).toBe(
      false
    );
    expect(shouldHandleArrowRowNavigation({ defaultPrevented: false }, tabBtn, searchInput)).toBe(
      false
    );
    expect(shouldHandleArrowRowNavigation({ defaultPrevented: true }, rowBtn, searchInput)).toBe(
      false
    );
    expect(
      shouldHandleArrowRowNavigation({ defaultPrevented: false }, otherInput, searchInput)
    ).toBe(false);
    expect(
      shouldHandleArrowRowNavigation({ defaultPrevented: false }, searchInput, searchInput)
    ).toBe(true);
    expect(shouldHandleArrowRowNavigation({ defaultPrevented: false }, rowBtn, searchInput)).toBe(
      true
    );
  });
});

describe('older:7d alignment across filter menu, commands, and stale tabs', () => {
  it('excludes active tabs consistently across getStaleTabs, buildFilterMenuModel, and buildCommands', () => {
    const now = Date.now();
    const tabs = [
      makeTab({
        id: 1,
        url: 'https://active-old.example/',
        active: true,
        lastAccessed: now - 10 * DAY_MS,
      }),
      makeTab({
        id: 2,
        url: 'https://inactive-old.example/',
        lastAccessed: now - 10 * DAY_MS,
      }),
      makeTab({
        id: 3,
        url: 'https://no-ts.example/',
        lastAccessed: 0,
      }),
      makeTab({
        id: 4,
        url: 'https://fresh.example/',
        lastAccessed: now - 2 * DAY_MS,
      }),
    ];
    const data = {
      settings: structuredClone(DEFAULT_SETTINGS),
      currentWindowId: 1,
      activeTabId: 1,
      groups: [],
      totalDuplicateCount: 0,
      allWindowsDuplicateCount: 0,
      allTabs: tabs,
    };

    const staleCount = getStaleTabs(tabs, 7, now).length;
    expect(staleCount).toBe(1);

    const filterModel = buildFilterMenuModel(data, [], parseSearchQuery(''), now);
    const olderFilter = filterModel.staleFilters.find((item) => item.token === 'older:7d');
    expect(olderFilter?.count).toBe(staleCount);
    expect(filterModel.staleFilters.map((item) => item.token)).toEqual([
      'older:3d',
      'older:7d',
      'older:30d',
    ]);
    expect(filterModel.quickFilters.some((item) => item.token.startsWith('older:'))).toBe(false);

    const noop = () => undefined;
    const ctx: CommandContext = {
      data,
      effectiveGroups: [],
      selectedTabIds: new Set(),
      visibleTabIds: tabs.map((t) => t.id),
      isSidePanel: false,
      view: 'all',
      staleThresholdDays: 7,
      busy: false,
      onCloseAll: noop,
      onHighlightActiveDuplicates: noop,
      onRestoreUndo: noop,
      onGroupByDomain: noop,
      onUngroupAll: noop,
      onToggleAutoDedup: noop,
      onToggleSkipAlreadyOpen: noop,
      onToggleLazyRestore: noop,
      onSetScope: noop,
      onSwitchView: noop,
      onViewSavedSessions: noop,
      onCaptureSnapshot: noop,
      onViewSnapshots: noop,
      onRestoreLatestSnapshot: noop,
      onToggleAutoSnapshots: noop,
      onApplySearchFilter: noop,
      onSidePanelAction: noop,
      onSetLanguage: noop,
      onSetTheme: noop,
      onSetDensity: noop,
      onOpenOptions: noop,
      onToggleSelectAllVisible: noop,
      onClearSelection: noop,
      onCloseSelected: noop,
      onSaveAndCloseSelected: noop,
      onSaveWindowSession: noop,
      onReplaceWindowWithSession: noop,
      onTogglePinSavedSession: noop,
      onStartRenameWindow: noop,
      onClearWindowName: noop,
      onSortWindowTabs: noop,
      onDiscardSelected: noop,
      onDiscardInactiveTabs: noop,
      onOpenStalePreset: noop,
      onSleepStaleTabs: noop,
      onSaveAndCloseStaleTabs: noop,
      onCloseStaleTabs: noop,
      onGroupSelected: noop,
      onMoveSelectedToNewWindow: noop,
      onTogglePinSelected: noop,
      onCopySelectedUrls: noop,
      onCopySelectedMarkdown: noop,
      onExportTabs: noop,
      onExportSessions: noop,
      onImportSessions: noop,
      onClearUndoHistory: noop,
      onCloseDomain: noop,
      onRestoreIgnoredGroups: noop,
    };

    const filterStaleCmd = buildCommands(ctx).find((cmd) => cmd.id === 'filter-stale');
    expect(filterStaleCmd?.badge).toBe(String(staleCount));
  });
});
