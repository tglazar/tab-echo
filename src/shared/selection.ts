import { getTabDisplayTitle } from './fuzzy';
import { t, type ResolvedLocale } from './i18n';
import type { TabSnapshot } from './types';
import { isSavableTabUrl } from './url-normalizer';

export interface SelectionUpdateResult {
  selectedIds: Set<number>;
  anchorTabId: number | null;
}

export interface SelectionSummary {
  selectedTabs: TabSnapshot[];
  selectedCount: number;
  visibleSelectedCount: number;
  allVisibleSelected: boolean;
  someVisibleSelected: boolean;
  allSelectedPinned: boolean;
  groupableCount: number;
  saveableCount: number;
  discardableCount: number;
}

export function isTabDiscardable(tab: Pick<TabSnapshot, 'active' | 'discarded'>): boolean {
  return !tab.active && !tab.discarded;
}

export function toggleTabSelection(
  selectedIds: ReadonlySet<number>,
  visibleIds: readonly number[],
  tabId: number,
  anchorTabId: number | null,
  rangeSelect: boolean
): SelectionUpdateResult {
  const next = new Set(selectedIds);

  if (rangeSelect && anchorTabId !== null) {
    const anchorIdx = visibleIds.indexOf(anchorTabId);
    const targetIdx = visibleIds.indexOf(tabId);
    if (anchorIdx >= 0 && targetIdx >= 0) {
      const start = Math.min(anchorIdx, targetIdx);
      const end = Math.max(anchorIdx, targetIdx);
      const shouldSelect = selectedIds.has(anchorTabId);
      for (const id of visibleIds.slice(start, end + 1)) {
        if (shouldSelect) {
          next.add(id);
        } else {
          next.delete(id);
        }
      }
      return { selectedIds: next, anchorTabId };
    }
  }

  if (next.has(tabId)) {
    next.delete(tabId);
  } else {
    next.add(tabId);
  }

  return { selectedIds: next, anchorTabId: tabId };
}

export function applyDragSelection(
  snapshotIds: ReadonlySet<number>,
  visibleIds: readonly number[],
  anchorTabId: number,
  currentTabId: number,
  targetSelected: boolean
): Set<number> {
  const next = new Set(snapshotIds);
  const anchorIdx = visibleIds.indexOf(anchorTabId);
  const currentIdx = visibleIds.indexOf(currentTabId);

  if (anchorIdx < 0 || currentIdx < 0) {
    if (targetSelected) {
      next.add(anchorTabId);
    } else {
      next.delete(anchorTabId);
    }
    return next;
  }

  const start = Math.min(anchorIdx, currentIdx);
  const end = Math.max(anchorIdx, currentIdx);
  for (let i = start; i <= end; i += 1) {
    const id = visibleIds[i]!;
    if (targetSelected) {
      next.add(id);
    } else {
      next.delete(id);
    }
  }

  return next;
}

export function toggleSelectAllVisible(
  selectedIds: ReadonlySet<number>,
  visibleIds: readonly number[]
): Set<number> {
  const next = new Set(selectedIds);
  const uniqueVisible = Array.from(new Set(visibleIds));
  if (uniqueVisible.length === 0) return next;

  const allSelected = uniqueVisible.every((id) => next.has(id));
  for (const id of uniqueVisible) {
    if (allSelected) {
      next.delete(id);
    } else {
      next.add(id);
    }
  }

  return next;
}

export function pruneSelection(
  selectedIds: Set<number>,
  validTabIds: ReadonlySet<number>,
  anchorTabId: number | null
): number | null {
  for (const id of selectedIds) {
    if (!validTabIds.has(id)) {
      selectedIds.delete(id);
    }
  }
  return anchorTabId !== null && validTabIds.has(anchorTabId) ? anchorTabId : null;
}

export function getOrderedSelectedTabs(
  selectedIds: ReadonlySet<number>,
  visibleIds: readonly number[],
  allTabs: readonly TabSnapshot[]
): TabSnapshot[] {
  if (selectedIds.size === 0) return [];

  const byId = new Map(allTabs.map((tab) => [tab.id, tab]));
  const seen = new Set<number>();
  const ordered: TabSnapshot[] = [];

  for (const id of visibleIds) {
    if (!selectedIds.has(id) || seen.has(id)) continue;
    const tab = byId.get(id);
    if (tab) {
      seen.add(id);
      ordered.push(tab);
    }
  }

  for (const tab of allTabs) {
    if (!selectedIds.has(tab.id) || seen.has(tab.id)) continue;
    seen.add(tab.id);
    ordered.push(tab);
  }

  return ordered;
}

export function getSelectionSummary(
  selectedIds: ReadonlySet<number>,
  visibleIds: readonly number[],
  allTabs: readonly TabSnapshot[]
): SelectionSummary {
  const uniqueVisible = Array.from(new Set(visibleIds));
  const selectedTabs = getOrderedSelectedTabs(selectedIds, uniqueVisible, allTabs);
  const visibleSelectedCount = uniqueVisible.filter((id) => selectedIds.has(id)).length;
  const allVisibleSelected =
    uniqueVisible.length > 0 && visibleSelectedCount === uniqueVisible.length;
  const someVisibleSelected =
    visibleSelectedCount > 0 && visibleSelectedCount < uniqueVisible.length;
  const allSelectedPinned = selectedTabs.length > 0 && selectedTabs.every((tab) => tab.pinned);
  const groupableCount = selectedTabs.filter((tab) => !tab.pinned).length;
  const saveableCount = selectedTabs.filter(
    (tab) => tab.incognito !== true && isSavableTabUrl(tab.url)
  ).length;
  const discardableCount = selectedTabs.filter(isTabDiscardable).length;

  return {
    selectedTabs,
    selectedCount: selectedTabs.length,
    visibleSelectedCount,
    allVisibleSelected,
    someVisibleSelected,
    allSelectedPinned,
    groupableCount,
    saveableCount,
    discardableCount,
  };
}

export function escapeMarkdownText(text: string): string {
  return text.replace(/\r?\n/g, ' ').replace(/([\\[\]])/g, '\\$1');
}

export function escapeMarkdownUrl(url: string): string {
  return url
    .trim()
    .replace(/\\/g, '%5C')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/\s/g, '%20');
}

export function formatTabMarkdownLine(
  tab: Pick<TabSnapshot, 'title' | 'url'>,
  locale?: ResolvedLocale
): string {
  const safeTitle = escapeMarkdownText(tab.title.trim() || t('common.untitled', undefined, locale));
  const safeUrl = escapeMarkdownUrl(tab.url);
  return `- [${safeTitle}](${safeUrl})`;
}

export function formatSelectedTabs(
  tabs: readonly TabSnapshot[],
  format: 'urls' | 'markdown'
): { text: string; count: number } {
  const nonEmpty = tabs.filter((tab) => tab.url.trim().length > 0);
  if (nonEmpty.length === 0) {
    return { text: '', count: 0 };
  }

  const lines =
    format === 'urls'
      ? nonEmpty.map((tab) => tab.url.trim())
      : nonEmpty.map((tab) =>
          formatTabMarkdownLine({ title: getTabDisplayTitle(tab), url: tab.url })
        );

  return {
    text: lines.join('\n'),
    count: nonEmpty.length,
  };
}

export function formatTabsAsUrls(tabs: readonly TabSnapshot[]): string {
  return formatSelectedTabs(tabs, 'urls').text;
}

export function formatTabsAsMarkdown(tabs: readonly TabSnapshot[]): string {
  return formatSelectedTabs(tabs, 'markdown').text;
}
