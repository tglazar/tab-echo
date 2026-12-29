import { describe, expect, it } from 'vite-plus/test';
import {
  applyKeeperOverride,
  buildWindowLabelMap,
  countTotalClosable,
  countTotalExtras,
  findDuplicateGroups,
  findDuplicatesForTab,
  findExistingDuplicateForNewTab,
  getDomainCloseSummary,
  getKeeperReasonLabel,
  isInSplitView,
  normalizeDomainKey,
} from '../src/shared/dedup';
import { DEFAULT_SETTINGS, mergeSettings } from '../src/shared/settings';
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

describe('findDuplicateGroups', () => {
  it('detects duplicates only within current window when scope is window', () => {
    const tabs = [
      makeTab({ id: 1, windowId: 1, index: 0, url: 'https://a.com' }),
      makeTab({ id: 2, windowId: 1, index: 1, url: 'https://a.com' }),
      makeTab({ id: 3, windowId: 2, index: 0, url: 'https://a.com' }),
    ];

    const groups = findDuplicateGroups(tabs, DEFAULT_SETTINGS, 1);
    expect(groups).toHaveLength(1);
    expect(groups[0].tabs.map((t) => t.id)).toEqual([1, 2]);
    expect(countTotalExtras(groups)).toBe(1);
    expect(countTotalClosable(groups)).toBe(1);
  });

  it('detects duplicates across all windows when scope is all-windows', () => {
    const tabs = [
      makeTab({ id: 1, windowId: 1, index: 0, url: 'https://a.com' }),
      makeTab({ id: 2, windowId: 2, index: 0, url: 'https://a.com' }),
    ];
    const settings = mergeSettings({ scope: 'all-windows' });
    const groups = findDuplicateGroups(tabs, settings, 1);
    expect(groups).toHaveLength(1);
    expect(groups[0].windowIds).toEqual([1, 2]);
  });

  it('separates duplicates by tab group when scope is tab-group', () => {
    const tabs = [
      makeTab({ id: 1, windowId: 1, groupId: 10, url: 'https://a.com' }),
      makeTab({ id: 2, windowId: 1, groupId: 20, url: 'https://a.com' }),
      makeTab({ id: 3, windowId: 1, groupId: 20, url: 'https://a.com' }),
    ];
    const settings = mergeSettings({ scope: 'tab-group' });
    const groups = findDuplicateGroups(tabs, settings, 1);
    expect(groups).toHaveLength(1);
    expect(groups[0].tabs.map((t) => t.id)).toEqual([2, 3]);
  });

  it('applies keepStrategy correctly', () => {
    const tabs = [
      makeTab({ id: 1, index: 0, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, active: true, url: 'https://a.com' }),
      makeTab({ id: 3, index: 2, url: 'https://a.com' }),
    ];

    expect(
      findDuplicateGroups(tabs, mergeSettings({ keepStrategy: 'active-or-oldest' }), 1)[0].keeperId
    ).toBe(2);
    expect(
      findDuplicateGroups(tabs, mergeSettings({ keepStrategy: 'oldest' }), 1)[0].keeperId
    ).toBe(1);
    expect(
      findDuplicateGroups(tabs, mergeSettings({ keepStrategy: 'newest' }), 1)[0].keeperId
    ).toBe(3);

    const noActive = tabs.map((t) => ({ ...t, active: false }));
    expect(
      findDuplicateGroups(noActive, mergeSettings({ keepStrategy: 'active-or-oldest' }), 1)[0]
        .keeperId
    ).toBe(1);
    expect(
      findDuplicateGroups(noActive, mergeSettings({ keepStrategy: 'active-or-newest' }), 1)[0]
        .keeperId
    ).toBe(3);
  });

  it('protects pinned and audible tabs from closing', () => {
    const tabs = [
      makeTab({ id: 1, index: 0, pinned: true, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, audible: true, url: 'https://a.com' }),
      makeTab({ id: 3, index: 2, url: 'https://a.com' }),
    ];
    const groups = findDuplicateGroups(tabs, DEFAULT_SETTINGS, 1);
    expect(groups[0].keeperId).toBe(1);
    expect(groups[0].protectedIds).toEqual([2]);
    expect(groups[0].closableIds).toEqual([3]);
  });

  it('skips whitelisted domains', () => {
    const tabs = [
      makeTab({ id: 1, url: 'http://localhost:3000/home' }),
      makeTab({ id: 2, url: 'http://localhost:3000/home' }),
    ];
    const settings = mergeSettings({ whitelistDomains: ['localhost'] });
    expect(findDuplicateGroups(tabs, settings, 1)).toEqual([]);
  });

  it('selects most recently used tab when keepStrategy is last-accessed', () => {
    const lastAccessedSettings = mergeSettings({ keepStrategy: 'last-accessed' });

    const tabs = [
      makeTab({ id: 1, index: 0, lastAccessed: 1000, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, lastAccessed: 5000, url: 'https://a.com' }),
      makeTab({ id: 3, index: 2, lastAccessed: 3000, url: 'https://a.com' }),
    ];
    expect(findDuplicateGroups(tabs, lastAccessedSettings, 1)[0].keeperId).toBe(2);

    // Respects protectPinned when pinned tabs exist
    const withPinned = [
      makeTab({ id: 1, index: 0, pinned: true, lastAccessed: 1000, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, pinned: true, lastAccessed: 2000, url: 'https://a.com' }),
      makeTab({ id: 3, index: 2, lastAccessed: 9000, url: 'https://a.com' }),
    ];
    expect(findDuplicateGroups(withPinned, lastAccessedSettings, 1)[0].keeperId).toBe(2);

    // Falls back to active in current window (or leftmost) when lastAccessed is missing
    const noTimestamps = [
      makeTab({ id: 1, index: 0, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, active: true, url: 'https://a.com' }),
    ];
    expect(findDuplicateGroups(noTimestamps, lastAccessedSettings, 1)[0].keeperId).toBe(2);

    const noTimestampsNoActive = [
      makeTab({ id: 1, index: 0, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, url: 'https://a.com' }),
    ];
    expect(findDuplicateGroups(noTimestampsNoActive, lastAccessedSettings, 1)[0].keeperId).toBe(1);

    // Exact timestamp ties prefer active tab in current window, then deterministic order
    const tied = [
      makeTab({ id: 1, index: 0, windowId: 1, lastAccessed: 4000, url: 'https://a.com' }),
      makeTab({
        id: 2,
        index: 1,
        windowId: 1,
        active: true,
        lastAccessed: 4000,
        url: 'https://a.com',
      }),
    ];
    expect(findDuplicateGroups(tied, lastAccessedSettings, 1)[0].keeperId).toBe(2);
  });

  it('protects Split View tabs by default and allows closing when disabled', () => {
    expect(isInSplitView({ splitViewId: 0 })).toBe(true);
    expect(isInSplitView({ splitViewId: 42 })).toBe(true);
    expect(isInSplitView({ splitViewId: -1 })).toBe(false);
    expect(isInSplitView({ splitViewId: undefined })).toBe(false);
    expect(isInSplitView({ splitViewId: Number.NaN })).toBe(false);

    const twoSplitTabs = [
      makeTab({ id: 1, index: 0, splitViewId: 7, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, splitViewId: 7, url: 'https://a.com' }),
    ];
    const defaultGroup = findDuplicateGroups(twoSplitTabs, DEFAULT_SETTINGS, 1)[0];
    expect(defaultGroup.closableIds).toEqual([]);
    expect(defaultGroup.protectedIds).toEqual([2]);

    const mixedTabs = [
      makeTab({ id: 1, index: 0, splitViewId: 7, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, splitViewId: 7, url: 'https://a.com' }),
      makeTab({ id: 3, index: 2, url: 'https://a.com' }),
    ];
    const mixedGroup = findDuplicateGroups(mixedTabs, DEFAULT_SETTINGS, 1)[0];
    expect(mixedGroup.keeperId).toBe(1);
    expect(mixedGroup.protectedIds).toEqual([2]);
    expect(mixedGroup.closableIds).toEqual([3]);

    const overridden = applyKeeperOverride(mixedGroup, 3, DEFAULT_SETTINGS);
    expect(overridden.keeperId).toBe(3);
    expect(overridden.protectedIds).toEqual([1, 2]);
    expect(overridden.closableIds).toEqual([]);

    const disabledSettings = mergeSettings({ protectSplitView: false });
    const disabledGroup = findDuplicateGroups(twoSplitTabs, disabledSettings, 1)[0];
    expect(disabledGroup.closableIds).toEqual([2]);
    expect(disabledGroup.protectedIds).toEqual([]);
  });

  it('prefers protected Split View and audible tabs as keeper so unprotected copies stay closable', () => {
    const splitSecond = [
      makeTab({ id: 1, index: 0, url: 'https://a.com', lastAccessed: 9000 }),
      makeTab({ id: 2, index: 1, url: 'https://a.com', splitViewId: 3, lastAccessed: 1000 }),
    ];
    for (const keepStrategy of ['oldest', 'last-accessed'] as const) {
      const group = findDuplicateGroups(splitSecond, mergeSettings({ keepStrategy }), 1)[0];
      expect(group.keeperId).toBe(2);
      expect(group.closableIds).toEqual([1]);
      expect(group.protectedIds).toEqual([]);
    }

    const audibleFirst = [
      makeTab({ id: 1, index: 0, url: 'https://a.com', audible: true, lastAccessed: 1000 }),
      makeTab({ id: 2, index: 1, url: 'https://a.com', lastAccessed: 9000 }),
    ];
    for (const keepStrategy of ['newest', 'last-accessed'] as const) {
      const group = findDuplicateGroups(audibleFirst, mergeSettings({ keepStrategy }), 1)[0];
      expect(group.keeperId).toBe(1);
      expect(group.closableIds).toEqual([2]);
      expect(group.protectedIds).toEqual([]);
    }
  });

  it('ignores epoch-zero lastAccessed in last-accessed strategy', () => {
    const settings = mergeSettings({ keepStrategy: 'last-accessed' });
    const tabs = [
      makeTab({ id: 1, index: 0, url: 'https://a.com', lastAccessed: 0 }),
      makeTab({ id: 2, index: 1, url: 'https://a.com', active: true }),
    ];
    expect(findDuplicateGroups(tabs, settings, 1)[0].keeperId).toBe(2);
  });

  it('normalizes www./trailing slash and applies domain query rules when matching duplicates', () => {
    const ignoreHashSettings = mergeSettings({ matchMode: 'ignore-hash' });
    const normalizedPair = [
      makeTab({ id: 1, index: 0, url: 'https://www.example.com/docs/#top' }),
      makeTab({ id: 2, index: 1, url: 'https://example.com/docs/' }),
    ];
    expect(findDuplicateGroups(normalizedPair, ignoreHashSettings, 1)).toHaveLength(1);

    const ignoreQuerySettings = mergeSettings({ matchMode: 'ignore-query' });
    const youtubeTabs = [
      makeTab({ id: 1, index: 0, url: 'https://www.youtube.com/watch?v=aaa&t=5s' }),
      makeTab({ id: 2, index: 1, url: 'https://youtube.com/watch?v=aaa&feature=share' }),
      makeTab({ id: 3, index: 2, url: 'https://youtube.com/watch?v=bbb' }),
    ];
    const ytGroups = findDuplicateGroups(youtubeTabs, ignoreQuerySettings, 1);
    expect(ytGroups).toHaveLength(1);
    expect(ytGroups[0]!.tabs.map((t) => t.id)).toEqual([1, 2]);
  });
});

describe('findDuplicatesForTab', () => {
  it('forces clicked targetTabId as keeper even if another tab is active', () => {
    const tabs = [
      makeTab({ id: 1, index: 0, active: true, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, url: 'https://a.com' }),
      makeTab({ id: 3, index: 2, url: 'https://a.com' }),
    ];
    const group = findDuplicatesForTab(tabs, 2, DEFAULT_SETTINGS);
    expect(group).not.toBeNull();
    expect(group?.keeperId).toBe(2);
    expect(group?.closableIds).toEqual([1, 3]);
  });

  it('returns null when tab has no duplicates', () => {
    const tabs = [makeTab({ id: 1, url: 'https://unique.com' })];
    expect(findDuplicatesForTab(tabs, 1, DEFAULT_SETTINGS)).toBeNull();
  });
});

describe('findExistingDuplicateForNewTab', () => {
  it('finds matching existing tab while respecting scope and matchMode', () => {
    const existing = makeTab({ id: 1, windowId: 1, url: 'https://example.com/post?a=1' });
    const newTab = makeTab({
      id: 2,
      windowId: 1,
      url: 'https://example.com/post?a=1&utm_source=news',
    });

    expect(findExistingDuplicateForNewTab([existing, newTab], newTab, DEFAULT_SETTINGS)).toBeNull();

    const stripSettings = mergeSettings({ matchMode: 'strip-tracking' });
    expect(findExistingDuplicateForNewTab([existing, newTab], newTab, stripSettings)?.id).toBe(1);
  });

  it('does not auto-close pinned or whitelisted new tabs', () => {
    const existing = makeTab({ id: 1, url: 'https://example.com' });
    const pinnedNew = makeTab({ id: 2, pinned: true, url: 'https://example.com' });
    expect(
      findExistingDuplicateForNewTab([existing, pinnedNew], pinnedNew, DEFAULT_SETTINGS)
    ).toBeNull();

    const normalNew = makeTab({ id: 3, url: 'https://example.com' });
    const whitelisted = mergeSettings({ whitelistDomains: ['example.com'] });
    expect(
      findExistingDuplicateForNewTab([existing, normalNew], normalNew, whitelisted)
    ).toBeNull();
  });

  it('respects protectSplitView and prefers lastAccessed existing tab when configured', () => {
    const existing = makeTab({ id: 1, url: 'https://example.com' });
    const splitNew = makeTab({ id: 2, splitViewId: 5, url: 'https://example.com' });
    expect(
      findExistingDuplicateForNewTab([existing, splitNew], splitNew, DEFAULT_SETTINGS)
    ).toBeNull();
    expect(
      findExistingDuplicateForNewTab(
        [existing, splitNew],
        splitNew,
        mergeSettings({ protectSplitView: false })
      )?.id
    ).toBe(1);

    const olderExisting = makeTab({
      id: 10,
      index: 0,
      lastAccessed: 1000,
      url: 'https://example.com',
    });
    const newerExisting = makeTab({
      id: 11,
      index: 1,
      lastAccessed: 9000,
      url: 'https://example.com',
    });
    const newTab = makeTab({ id: 12, index: 2, url: 'https://example.com' });
    expect(
      findExistingDuplicateForNewTab(
        [olderExisting, newerExisting, newTab],
        newTab,
        mergeSettings({ keepStrategy: 'last-accessed' })
      )?.id
    ).toBe(11);

    // Prefers protected (audible/split) existing tab and ignores pinned when protectPinned is false
    const unprotected = makeTab({ id: 20, index: 0, pinned: true, url: 'https://example.com' });
    const protectedSplit = makeTab({
      id: 21,
      index: 1,
      splitViewId: 4,
      url: 'https://example.com',
    });
    const newUnpinned = makeTab({ id: 22, index: 2, url: 'https://example.com' });
    expect(
      findExistingDuplicateForNewTab(
        [unprotected, protectedSplit, newUnpinned],
        newUnpinned,
        mergeSettings({ protectPinned: false, protectSplitView: true })
      )?.id
    ).toBe(21);

    const unprotectedFirst = makeTab({ id: 30, index: 0, url: 'https://example.com' });
    const audibleSecond = makeTab({
      id: 31,
      index: 1,
      audible: true,
      url: 'https://example.com',
    });
    expect(
      findExistingDuplicateForNewTab(
        [unprotectedFirst, audibleSecond, newUnpinned],
        newUnpinned,
        mergeSettings({ protectAudible: true })
      )?.id
    ).toBe(31);
  });
});

describe('applyKeeperOverride', () => {
  it('recomputes keeperId, closableIds, and protectedIds when overriding keeper', () => {
    const tabs = [
      makeTab({ id: 1, index: 0, pinned: true, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, audible: true, url: 'https://a.com' }),
      makeTab({ id: 3, index: 2, url: 'https://a.com' }),
    ];
    const [group] = findDuplicateGroups(tabs, DEFAULT_SETTINGS, 1);
    const overridden = applyKeeperOverride(group, 3, DEFAULT_SETTINGS);

    expect(overridden.keeperId).toBe(3);
    expect(overridden.protectedIds).toEqual([1, 2]);
    expect(overridden.closableIds).toEqual([]);
  });

  it('returns original group unchanged for unknown keeperTabId', () => {
    const tabs = [
      makeTab({ id: 1, index: 0, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, url: 'https://a.com' }),
    ];
    const [group] = findDuplicateGroups(tabs, DEFAULT_SETTINGS, 1);
    expect(applyKeeperOverride(group, 999, DEFAULT_SETTINGS)).toBe(group);
  });
});

describe('getKeeperReasonLabel', () => {
  it('reports manual override, active, pinned, oldest, and newest reasons in EN and PL', () => {
    const activeTabs = [
      makeTab({ id: 1, index: 0, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, active: true, url: 'https://a.com' }),
    ];
    const [activeGroup] = findDuplicateGroups(activeTabs, DEFAULT_SETTINGS, 1);
    expect(getKeeperReasonLabel(activeGroup, DEFAULT_SETTINGS, true, 'pl')).toBe('Wybrana');
    expect(getKeeperReasonLabel(activeGroup, DEFAULT_SETTINGS, false, 'pl')).toBe('Aktywna');
    expect(getKeeperReasonLabel(activeGroup, DEFAULT_SETTINGS, true, 'en')).toBe('Selected');
    expect(getKeeperReasonLabel(activeGroup, DEFAULT_SETTINGS, false, 'en')).toBe('Active');

    const pinnedTabs = [
      makeTab({ id: 1, index: 0, pinned: true, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, url: 'https://a.com' }),
    ];
    const [pinnedGroup] = findDuplicateGroups(pinnedTabs, DEFAULT_SETTINGS, 1);
    expect(getKeeperReasonLabel(pinnedGroup, DEFAULT_SETTINGS, false, 'pl')).toBe('Przypięta');
    expect(getKeeperReasonLabel(pinnedGroup, DEFAULT_SETTINGS, false, 'en')).toBe('Pinned');

    const plainTabs = [
      makeTab({ id: 1, index: 0, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, url: 'https://a.com' }),
    ];
    const oldestSettings = mergeSettings({ keepStrategy: 'oldest' });
    const newestSettings = mergeSettings({ keepStrategy: 'newest' });
    expect(
      getKeeperReasonLabel(
        findDuplicateGroups(plainTabs, oldestSettings, 1)[0],
        oldestSettings,
        false,
        'pl'
      )
    ).toBe('Najstarsza');
    expect(
      getKeeperReasonLabel(
        findDuplicateGroups(plainTabs, newestSettings, 1)[0],
        newestSettings,
        false,
        'pl'
      )
    ).toBe('Najnowsza');
    expect(
      getKeeperReasonLabel(
        findDuplicateGroups(plainTabs, oldestSettings, 1)[0],
        oldestSettings,
        false,
        'en'
      )
    ).toBe('Oldest');
    expect(
      getKeeperReasonLabel(
        findDuplicateGroups(plainTabs, newestSettings, 1)[0],
        newestSettings,
        false,
        'en'
      )
    ).toBe('Newest');

    const lastAccessedSettings = mergeSettings({ keepStrategy: 'last-accessed' });
    const lastAccessedTabs = [
      makeTab({ id: 1, index: 0, lastAccessed: 1000, url: 'https://a.com' }),
      makeTab({ id: 2, index: 1, lastAccessed: 5000, url: 'https://a.com' }),
    ];
    expect(
      getKeeperReasonLabel(
        findDuplicateGroups(lastAccessedTabs, lastAccessedSettings, 1)[0],
        lastAccessedSettings,
        false,
        'en'
      )
    ).toBe('Last used');
    expect(
      getKeeperReasonLabel(
        findDuplicateGroups(lastAccessedTabs, lastAccessedSettings, 1)[0],
        lastAccessedSettings,
        false,
        'pl'
      )
    ).toBe('Ostatnio używana');

    expect(
      getKeeperReasonLabel(
        findDuplicateGroups(pinnedTabs, lastAccessedSettings, 1)[0],
        lastAccessedSettings,
        false,
        'en'
      )
    ).toBe('Pinned');
    expect(
      getKeeperReasonLabel(
        findDuplicateGroups(pinnedTabs, lastAccessedSettings, 1)[0],
        lastAccessedSettings,
        false,
        'pl'
      )
    ).toBe('Przypięta');
  });
});

describe('buildWindowLabelMap', () => {
  it('maps current window and other windows to localized friendly labels', () => {
    const tabs = [
      makeTab({ id: 1, windowId: 198400, url: 'https://a.com' }),
      makeTab({ id: 2, windowId: 198402, url: 'https://b.com' }),
      makeTab({ id: 3, windowId: 198401, url: 'https://c.com' }),
    ];
    const plLabels = buildWindowLabelMap(tabs, 198401, 'pl');
    expect(plLabels.get(198401)).toBe('Bieżące');
    expect(plLabels.get(198400)).toBe('Okno 2');
    expect(plLabels.get(198402)).toBe('Okno 3');

    const enLabels = buildWindowLabelMap(tabs, 198401, 'en');
    expect(enLabels.get(198401)).toBe('Current');
    expect(enLabels.get(198400)).toBe('Window 2');
    expect(enLabels.get(198402)).toBe('Window 3');
  });
});

describe('ignoredGroupKeys and domain close summary', () => {
  it('excludes ignored group keys from duplicate detection helpers', () => {
    const tabs = [
      makeTab({ id: 1, windowId: 1, index: 0, url: 'https://a.com/' }),
      makeTab({ id: 2, windowId: 1, index: 1, url: 'https://a.com/' }),
      makeTab({ id: 3, windowId: 1, index: 2, url: 'https://b.com/' }),
      makeTab({ id: 4, windowId: 1, index: 3, url: 'https://b.com/' }),
    ];
    const ignored = new Set(['w:1|https://a.com/']);

    const groups = findDuplicateGroups(tabs, DEFAULT_SETTINGS, 1, ignored);
    expect(groups.map((g) => g.hostname)).toEqual(['b.com']);

    expect(findDuplicatesForTab(tabs, 1, DEFAULT_SETTINGS, ignored)).toBeNull();
    expect(findDuplicatesForTab(tabs, 3, DEFAULT_SETTINGS, ignored)?.hostname).toBe('b.com');

    const newA = makeTab({ id: 5, windowId: 1, index: 4, url: 'https://a.com/' });
    const newB = makeTab({ id: 6, windowId: 1, index: 5, url: 'https://b.com/' });
    expect(findExistingDuplicateForNewTab(tabs, newA, DEFAULT_SETTINGS, ignored)).toBeNull();
    expect(findExistingDuplicateForNewTab(tabs, newB, DEFAULT_SETTINGS, ignored)?.id).toBe(3);
  });

  it('matches exact normalized hostname, respects scope, protection, and Incognito isolation', () => {
    expect(normalizeDomainKey('  WWW.Docs.Google.COM.  ')).toBe('docs.google.com');
    expect(normalizeDomainKey('www.com')).toBe('www.com');
    expect(normalizeDomainKey('WWW.ORG.')).toBe('www.org');

    const tabs = [
      makeTab({ id: 1, windowId: 1, url: 'https://www.docs.google.com/doc1' }),
      makeTab({ id: 2, windowId: 1, url: 'https://docs.google.com/doc2', pinned: true }),
      makeTab({ id: 3, windowId: 1, url: 'https://mail.google.com/mail' }),
      makeTab({ id: 4, windowId: 2, url: 'https://docs.google.com/other-window' }),
      makeTab({ id: 5, windowId: 1, url: 'https://docs.google.com/secret', incognito: true }),
      makeTab({ id: 6, windowId: 1, url: 'file:///Users/me/notes.html' }),
      makeTab({ id: 7, windowId: 1, url: 'chrome://settings' }),
    ];

    // Non-HTTP(S) schemes are never matched for domain closing
    expect(getDomainCloseSummary(tabs, 'file', DEFAULT_SETTINGS, 1, false)).toEqual({
      domain: 'file',
      closableIds: [],
      protectedIds: [],
    });
    expect(getDomainCloseSummary(tabs, 'settings', DEFAULT_SETTINGS, 1, false)).toEqual({
      domain: 'settings',
      closableIds: [],
      protectedIds: [],
    });

    const winSummary = getDomainCloseSummary(
      tabs,
      'www.docs.google.com',
      DEFAULT_SETTINGS,
      1,
      false
    );
    expect(winSummary).toEqual({
      domain: 'docs.google.com',
      closableIds: [1],
      protectedIds: [2],
    });

    const allWinSettings = mergeSettings({ scope: 'all-windows' });
    const allSummary = getDomainCloseSummary(tabs, 'docs.google.com', allWinSettings, 1, false);
    expect(allSummary).toEqual({
      domain: 'docs.google.com',
      closableIds: [1, 4],
      protectedIds: [2],
    });

    const incogSummary = getDomainCloseSummary(tabs, 'docs.google.com', allWinSettings, 1, true);
    expect(incogSummary).toEqual({
      domain: 'docs.google.com',
      closableIds: [5],
      protectedIds: [],
    });

    expect(getDomainCloseSummary(tabs, '   ', DEFAULT_SETTINGS, 1, false)).toEqual({
      domain: '',
      closableIds: [],
      protectedIds: [],
    });
  });

  it('partitions normal and Incognito tabs strictly in all-windows scope', () => {
    const allWinSettings = mergeSettings({ scope: 'all-windows' });
    const mixedTabs = [
      makeTab({ id: 1, windowId: 1, index: 0, url: 'https://shared.example/' }),
      makeTab({ id: 2, windowId: 2, index: 0, url: 'https://shared.example/' }),
      makeTab({ id: 3, windowId: 3, index: 0, url: 'https://shared.example/', incognito: true }),
      makeTab({ id: 4, windowId: 4, index: 0, url: 'https://shared.example/', incognito: true }),
      makeTab({ id: 5, windowId: 1, index: 1, url: 'https://only-one-each.example/' }),
      makeTab({
        id: 6,
        windowId: 3,
        index: 1,
        url: 'https://only-one-each.example/',
        incognito: true,
      }),
    ];

    const groups = findDuplicateGroups(mixedTabs, allWinSettings);
    const byKey = new Map(groups.map((g) => [g.key, g]));
    expect(Array.from(byKey.keys()).sort()).toEqual([
      'all:inc|https://shared.example/',
      'all|https://shared.example/',
    ]);
    expect(byKey.get('all|https://shared.example/')?.tabs.map((t) => t.id)).toEqual([1, 2]);
    expect(byKey.get('all:inc|https://shared.example/')?.tabs.map((t) => t.id)).toEqual([3, 4]);

    // Single normal + single Incognito tab with identical URL are NOT duplicates
    expect(findDuplicatesForTab(mixedTabs, 5, allWinSettings)).toBeNull();
    expect(findDuplicatesForTab(mixedTabs, 6, allWinSettings)).toBeNull();

    // findDuplicatesForTab stays within its own profile
    expect(findDuplicatesForTab(mixedTabs, 1, allWinSettings)?.tabs.map((t) => t.id)).toEqual([
      1, 2,
    ]);
    expect(findDuplicatesForTab(mixedTabs, 3, allWinSettings)?.tabs.map((t) => t.id)).toEqual([
      3, 4,
    ]);

    // Auto-dedup never cross-matches normal and Incognito tabs
    const newNormal = makeTab({
      id: 7,
      windowId: 1,
      index: 2,
      url: 'https://only-one-each.example/',
      incognito: false,
    });
    const newIncognito = makeTab({
      id: 8,
      windowId: 3,
      index: 2,
      url: 'https://only-one-each.example/',
      incognito: true,
    });
    expect(findExistingDuplicateForNewTab(mixedTabs, newNormal, allWinSettings)?.id).toBe(5);
    expect(findExistingDuplicateForNewTab(mixedTabs, newIncognito, allWinSettings)?.id).toBe(6);

    const onlyNormalExisting = [
      makeTab({ id: 10, windowId: 1, index: 0, url: 'https://secret.example/', incognito: false }),
    ];
    const incomingIncog = makeTab({
      id: 11,
      windowId: 3,
      index: 0,
      url: 'https://secret.example/',
      incognito: true,
    });
    expect(
      findExistingDuplicateForNewTab(onlyNormalExisting, incomingIncog, allWinSettings)
    ).toBeNull();
  });
});
