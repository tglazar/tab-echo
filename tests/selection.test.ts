import { describe, expect, it } from 'vite-plus/test';
import {
  applyDragSelection,
  formatSelectedTabs,
  formatTabsAsMarkdown,
  formatTabsAsUrls,
  getOrderedSelectedTabs,
  getSelectionSummary,
  isTabDiscardable,
  pruneSelection,
  toggleSelectAllVisible,
  toggleTabSelection,
} from '../src/shared/selection';
import type { TabSnapshot } from '../src/shared/types';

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

describe('selection helpers', () => {
  it('toggles single items and updates the anchor', () => {
    const first = toggleTabSelection(new Set(), [1, 2, 3, 4], 2, null, false);
    expect(Array.from(first.selectedIds)).toEqual([2]);
    expect(first.anchorTabId).toBe(2);

    const second = toggleTabSelection(first.selectedIds, [1, 2, 3, 4], 2, first.anchorTabId, false);
    expect(Array.from(second.selectedIds)).toEqual([]);
    expect(second.anchorTabId).toBe(2);
  });

  it('selects and deselects contiguous ranges forward and backward with Shift+Click', () => {
    const visible = [10, 20, 30, 40, 50];

    // Forward range selection
    const forward = toggleTabSelection(new Set([20]), visible, 40, 20, true);
    expect(Array.from(forward.selectedIds).sort((a, b) => a - b)).toEqual([20, 30, 40]);
    expect(forward.anchorTabId).toBe(20);

    // Backward range selection from anchor 40 to 10
    const backward = toggleTabSelection(new Set([40]), visible, 10, 40, true);
    expect(Array.from(backward.selectedIds).sort((a, b) => a - b)).toEqual([10, 20, 30, 40]);
    expect(backward.anchorTabId).toBe(40);

    // Deselect range when anchor is unselected even if target is also unselected
    const afterUncheckAnchor = toggleTabSelection(new Set([20, 30, 40]), visible, 20, null, false);
    const deselectBothUnchecked = toggleTabSelection(
      afterUncheckAnchor.selectedIds,
      visible,
      50,
      afterUncheckAnchor.anchorTabId,
      true
    );
    expect(Array.from(deselectBothUnchecked.selectedIds)).toEqual([]);
  });

  it('falls back to single toggle when range anchor is missing from visible items', () => {
    const res = toggleTabSelection(new Set([99]), [1, 2, 3], 2, 99, true);
    expect(Array.from(res.selectedIds).sort((a, b) => a - b)).toEqual([2, 99]);
    expect(res.anchorTabId).toBe(2);
  });

  it('toggles all visible items without clearing hidden selections', () => {
    const initial = new Set([99, 1]);
    const selectedAll = toggleSelectAllVisible(initial, [1, 2, 3]);
    expect(Array.from(selectedAll).sort((a, b) => a - b)).toEqual([1, 2, 3, 99]);

    const clearedVisible = toggleSelectAllVisible(selectedAll, [1, 2, 3]);
    expect(Array.from(clearedVisible)).toEqual([99]);

    // Empty visible list leaves selection unchanged
    expect(Array.from(toggleSelectAllVisible(new Set([99]), []))).toEqual([99]);
  });

  it('applies drag selection ranges with single direction and restores snapshot on back-off', () => {
    const visible = [1, 2, 3, 4, 5];
    const snapshot = new Set([1, 4]);

    // Drag down from unchecked 2 to 4 checks 2, 3, 4 while keeping 1
    const forward = applyDragSelection(snapshot, visible, 2, 4, true);
    expect(Array.from(forward).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);

    // Backing off from 4 to 2 restores row 4 from snapshot and unchecks row 3
    const backedOff = applyDragSelection(snapshot, visible, 2, 2, true);
    expect(Array.from(backedOff).sort((a, b) => a - b)).toEqual([1, 2, 4]);

    // Drag up from checked 4 to 2 clears 4, 3, 2 while keeping 1
    const deselectUp = applyDragSelection(snapshot, visible, 4, 2, false);
    expect(Array.from(deselectUp).sort((a, b) => a - b)).toEqual([1]);

    // Missing anchor or current row falls back to toggling anchor only
    const fallback = applyDragSelection(snapshot, visible, 9, 2, true);
    expect(Array.from(fallback).sort((a, b) => a - b)).toEqual([1, 4, 9]);
  });

  it('prunes stale tab IDs and clears anchor if removed', () => {
    const selected = new Set([1, 2, 3]);
    expect(pruneSelection(selected, new Set([2, 4]), 1)).toBeNull();
    expect(Array.from(selected)).toEqual([2]);

    expect(pruneSelection(selected, new Set([2, 4]), 2)).toBe(2);
  });

  it('computes summary accurately including duplicate visible IDs, indeterminate, pinned, and groupable counts', () => {
    const tabs = [
      makeTab({ id: 1, url: 'https://a.example/', pinned: true }),
      makeTab({ id: 2, url: 'https://b.example/', pinned: false }),
      makeTab({ id: 3, url: 'https://c.example/', pinned: false }),
    ];

    const partial = getSelectionSummary(new Set([1, 2]), [1, 2, 2, 3], tabs);
    expect(partial.selectedCount).toBe(2);
    expect(partial.visibleSelectedCount).toBe(2);
    expect(partial.allVisibleSelected).toBe(false);
    expect(partial.someVisibleSelected).toBe(true);
    expect(partial.allSelectedPinned).toBe(false);
    expect(partial.groupableCount).toBe(1);

    const pinnedOnly = getSelectionSummary(new Set([1]), [1], tabs);
    expect(pinnedOnly.allVisibleSelected).toBe(true);
    expect(pinnedOnly.someVisibleSelected).toBe(false);
    expect(pinnedOnly.allSelectedPinned).toBe(true);
    expect(pinnedOnly.groupableCount).toBe(0);
  });

  it('orders selected tabs by visible order first and appends hidden selections', () => {
    const tabs = [
      makeTab({ id: 1, url: 'https://a.example/' }),
      makeTab({ id: 2, url: 'https://b.example/' }),
      makeTab({ id: 3, url: 'https://c.example/' }),
      makeTab({ id: 4, url: 'https://d.example/' }),
    ];

    const ordered = getOrderedSelectedTabs(new Set([1, 2, 4]), [4, 2, 2], tabs);
    expect(ordered.map((tab) => tab.id)).toEqual([4, 2, 1]);
  });

  it('determines discardability and counts discardableCount in summary', () => {
    expect(isTabDiscardable({ active: false, discarded: false })).toBe(true);
    expect(isTabDiscardable({ active: false, discarded: undefined })).toBe(true);
    expect(isTabDiscardable({ active: true, discarded: false })).toBe(false);
    expect(isTabDiscardable({ active: false, discarded: true })).toBe(false);
    expect(isTabDiscardable({ active: true, discarded: true })).toBe(false);

    const tabs = [
      makeTab({ id: 1, url: 'https://active.example/', active: true }),
      makeTab({ id: 2, url: 'https://sleeping.example/', discarded: true }),
      makeTab({ id: 3, url: 'https://frozen.example/', frozen: true }),
      makeTab({ id: 4, url: 'https://normal.example/' }),
    ];

    const summary = getSelectionSummary(new Set([1, 2, 3, 4]), [1, 2, 3, 4], tabs);
    expect(summary.discardableCount).toBe(2);

    const activeOnly = getSelectionSummary(new Set([1]), [1], tabs);
    expect(activeOnly.discardableCount).toBe(0);

    const sleepingOnly = getSelectionSummary(new Set([2]), [2], tabs);
    expect(sleepingOnly.discardableCount).toBe(0);
  });
});

describe('clipboard formatters', () => {
  it('formats tabs as a newline-separated URL list skipping empty URLs and returning exact count', () => {
    const tabs = [
      makeTab({ id: 1, url: 'https://example.com/one' }),
      makeTab({ id: 2, url: '   ' }),
      makeTab({ id: 3, url: 'https://example.com/two' }),
    ];
    expect(formatTabsAsUrls(tabs)).toBe('https://example.com/one\nhttps://example.com/two');
    expect(formatSelectedTabs(tabs, 'urls')).toEqual({
      text: 'https://example.com/one\nhttps://example.com/two',
      count: 2,
    });
  });

  it('formats tabs as Markdown links while escaping brackets, backslashes, newlines, parentheses, and spaces', () => {
    const tabs = [
      makeTab({
        id: 1,
        title: 'Docs [v2]\nGuide \\ Core',
        url: 'https://en.wikipedia.org/wiki/Foo_(bar baz)?q=\\',
      }),
      makeTab({
        id: 2,
        title: '   ',
        url: 'https://github.com/tglazar/tab-echo',
      }),
    ];
    expect(formatTabsAsMarkdown(tabs)).toBe(
      '- [Docs \\[v2\\] Guide \\\\ Core](https://en.wikipedia.org/wiki/Foo_%28bar%20baz%29?q=%5C)\n- [github.com](https://github.com/tglazar/tab-echo)'
    );
    expect(formatSelectedTabs(tabs, 'markdown').count).toBe(2);
  });
});
