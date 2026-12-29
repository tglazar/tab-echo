import { isProtectedTab } from './dedup';
import { isTabDiscardable } from './selection';
import type { TabEchoSettings, TabSnapshot } from './types';
import { isOptionsPageUrl, isSavableTabUrl } from './url-normalizer';
import { hasValidLastAccessed } from './utils';

export const DAY_MS = 86_400_000;
export const STALE_THRESHOLD_DAYS = [3, 7, 30] as const;
export type StaleThresholdDays = (typeof STALE_THRESHOLD_DAYS)[number];

export const DEFAULT_STALE_THRESHOLD_DAYS: StaleThresholdDays = 7;

export interface StaleActionSummary {
  sleepableIds: number[];
  saveableIds: number[];
  closableIds: number[];
  protectedCount: number;
  alreadyDiscardedCount: number;
  incognitoCount: number;
}

export function isTabStale(
  tab: Pick<TabSnapshot, 'active' | 'lastAccessed'>,
  thresholdDays: StaleThresholdDays,
  now = Date.now()
): boolean {
  if (tab.active || !hasValidLastAccessed(tab.lastAccessed)) {
    return false;
  }
  return now - tab.lastAccessed >= thresholdDays * DAY_MS;
}

export function getStaleAgeDays(lastAccessed: number, now = Date.now()): number {
  return Math.max(0, Math.floor((now - lastAccessed) / DAY_MS));
}

export function getStaleTabs(
  tabs: readonly TabSnapshot[],
  thresholdDays: StaleThresholdDays,
  now = Date.now()
): TabSnapshot[] {
  return tabs
    .filter((tab) => isTabStale(tab, thresholdDays, now))
    .sort((a, b) => {
      const aTs = a.lastAccessed ?? 0;
      const bTs = b.lastAccessed ?? 0;
      if (aTs !== bTs) {
        return aTs - bTs;
      }
      if (a.windowId !== b.windowId) {
        return a.windowId - b.windowId;
      }
      if (a.index !== b.index) {
        return a.index - b.index;
      }
      return a.id - b.id;
    });
}

export function getStaleCountsByThreshold(
  tabs: readonly TabSnapshot[],
  now = Date.now()
): Record<StaleThresholdDays, number> {
  const counts: Record<StaleThresholdDays, number> = {
    3: 0,
    7: 0,
    30: 0,
  };

  for (const tab of tabs) {
    for (const threshold of STALE_THRESHOLD_DAYS) {
      if (isTabStale(tab, threshold, now)) {
        counts[threshold] += 1;
      }
    }
  }

  return counts;
}

export function getStaleActionSummary(
  staleTabs: readonly TabSnapshot[],
  settings: TabEchoSettings
): StaleActionSummary {
  const summary: StaleActionSummary = {
    sleepableIds: [],
    saveableIds: [],
    closableIds: [],
    protectedCount: 0,
    alreadyDiscardedCount: 0,
    incognitoCount: 0,
  };

  for (const tab of staleTabs) {
    const protectedTab = isProtectedTab(tab, settings);
    const isDiscarded = Boolean(tab.discarded);
    const isIncognito = tab.incognito === true;

    if (protectedTab) {
      summary.protectedCount += 1;
    } else {
      summary.closableIds.push(tab.id);
      if (isTabDiscardable(tab)) {
        summary.sleepableIds.push(tab.id);
      }
      if (!isIncognito && !isOptionsPageUrl(tab.url) && isSavableTabUrl(tab.url)) {
        summary.saveableIds.push(tab.id);
      }
    }

    if (isDiscarded) {
      summary.alreadyDiscardedCount += 1;
    }
    if (isIncognito) {
      summary.incognitoCount += 1;
    }
  }

  return summary;
}
