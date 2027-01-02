import { loadSettings } from '../shared/settings';
import {
  DEFAULT_LAZY_RESTORE_THRESHOLD,
  type SavedSessionGroup,
  type SavedSessionTab,
  type TabEchoSettings,
  type TabSnapshot,
} from '../shared/types';
import { normalizeTabUrl } from '../shared/url-normalizer';
import { normalizeWindowName } from '../shared/window-names';
import { invalidatePopupCache } from './cache';
import { getFocusedWindowId, queryTabSnapshots } from './snapshots';
import { markRestoredTab, withRestoringGuard } from './undo';
import { setWindowName } from './window-names';

export interface RestoreWindowPlan {
  tabs: readonly SavedSessionTab[];
  groups?: readonly SavedSessionGroup[];
  targetWindowId?: number;
  openInNewWindow: boolean;
  activateSingle?: boolean;
  windowName?: string;
}

export interface ExecuteRestorePlanOptions {
  windows: readonly RestoreWindowPlan[];
  skipAlreadyOpen: boolean;
  lazyRestore?: boolean;
  lazyRestoreThreshold?: number;
  preferredWindowId?: number;
  compareAllWindows?: boolean;
  focusExistingSingleTab?: boolean;
  settings?: TabEchoSettings;
  logPrefix?: string;
}

export interface ExecuteRestorePlanResult {
  restoredCount: number;
  skippedOpenCount: number;
  discardedCount: number;
  lazyRestored: boolean;
  focusedExisting: boolean;
  allAlreadyOpen: boolean;
  windowsCreated: number;
  createdWindowIds?: number[];
}

interface CreatedTabEntry {
  tabId: number;
  url: string;
  pinned: boolean;
  active: boolean;
  groupKey?: string;
}

interface CreatedWindowBucket {
  windowId: number;
  entries: CreatedTabEntry[];
  groupMetaByKey: Map<string, SavedSessionGroup>;
}

interface ResolvedWindowPlan {
  tabs: SavedSessionTab[];
  groups: readonly SavedSessionGroup[];
  targetWindowId?: number;
  openInNewWindow: boolean;
  activateSingle: boolean;
  windowName?: string;
}

export async function resolveNormalTargetWindowId(
  requestedWindowId?: number
): Promise<number | undefined> {
  const windows = await chrome.windows.getAll({ populate: false });
  const nonIncognitoById = new Map<number, chrome.windows.Window>();
  for (const win of windows) {
    if (
      win.id !== undefined &&
      !win.incognito &&
      (win.type === undefined || win.type === 'normal')
    ) {
      nonIncognitoById.set(win.id, win);
    }
  }

  if (requestedWindowId !== undefined && nonIncognitoById.has(requestedWindowId)) {
    return requestedWindowId;
  }

  const focusedId = await getFocusedWindowId();
  if (focusedId !== undefined && nonIncognitoById.has(focusedId)) {
    return focusedId;
  }

  return nonIncognitoById.keys().next().value;
}

function emptyResult(): ExecuteRestorePlanResult {
  return {
    restoredCount: 0,
    skippedOpenCount: 0,
    discardedCount: 0,
    lazyRestored: false,
    focusedExisting: false,
    allAlreadyOpen: false,
    windowsCreated: 0,
  };
}

export async function executeRestorePlan(
  options: ExecuteRestorePlanOptions
): Promise<ExecuteRestorePlanResult> {
  const nonEmptyPlans = options.windows.filter((plan) => plan.tabs.length > 0);
  if (nonEmptyPlans.length === 0) {
    return emptyResult();
  }

  const totalInputTabs = nonEmptyPlans.reduce((sum, plan) => sum + plan.tabs.length, 0);
  const settings = options.settings ?? (await loadSettings());
  const normalizeOptions = { domainQueryRules: settings.domainQueryRules };
  const logPrefix = options.logPrefix ?? 'restoreTabs';

  let skippedOpenCount = 0;
  let plansToExecute: ResolvedWindowPlan[] = nonEmptyPlans.map((plan) => ({
    tabs: [...plan.tabs],
    groups: plan.groups ?? [],
    targetWindowId: plan.targetWindowId,
    openInNewWindow: plan.openInNewWindow || plan.targetWindowId === undefined,
    activateSingle: Boolean(plan.activateSingle),
    ...(plan.windowName ? { windowName: plan.windowName } : {}),
  }));

  if (options.skipAlreadyOpen) {
    const targetWindowIds = new Set<number>();
    let hasNewWindowPlan = false;
    for (const plan of plansToExecute) {
      if (plan.openInNewWindow || plan.targetWindowId === undefined) {
        hasNewWindowPlan = true;
      } else {
        targetWindowIds.add(plan.targetWindowId);
      }
    }

    const compareAllWindows =
      options.compareAllWindows ?? (hasNewWindowPlan || settings.scope === 'all-windows');
    const preferredWindowId =
      options.preferredWindowId ??
      (plansToExecute.length === 1 ? plansToExecute[0]?.targetWindowId : undefined);
    const openTabByKey = new Map<string, TabSnapshot>();

    if (compareAllWindows || targetWindowIds.size > 0) {
      const openTabs = await queryTabSnapshots({});
      for (const tab of openTabs) {
        // Strict incognito isolation: never compare against or focus incognito tabs.
        if (tab.incognito === true) continue;
        if (!compareAllWindows && !targetWindowIds.has(tab.windowId)) continue;
        const key = normalizeTabUrl(tab.url, settings.matchMode, normalizeOptions);
        if (!key) continue;
        const existing = openTabByKey.get(key);
        const shouldReplace =
          !existing ||
          (preferredWindowId !== undefined &&
          (existing.windowId === preferredWindowId) !== (tab.windowId === preferredWindowId)
            ? tab.windowId === preferredWindowId
            : !existing.active && tab.active);
        if (shouldReplace) {
          openTabByKey.set(key, tab);
        }
      }
    }

    const seenKeys = new Set<string>(openTabByKey.keys());

    if (options.focusExistingSingleTab !== false && totalInputTabs === 1) {
      const single = plansToExecute[0]!.tabs[0]!;
      const key = normalizeTabUrl(single.url, settings.matchMode, normalizeOptions);
      const existing = key ? openTabByKey.get(key) : undefined;
      if (existing) {
        try {
          await chrome.tabs.update(existing.id, { active: true });
          try {
            await chrome.windows.update?.(existing.windowId, { focused: true });
          } catch {
            // Ignore window focus errors once the tab is active.
          }
          return {
            restoredCount: 0,
            skippedOpenCount: 1,
            discardedCount: 0,
            lazyRestored: false,
            focusedExisting: true,
            allAlreadyOpen: false,
            windowsCreated: 0,
          };
        } catch {
          // Existing tab may have closed concurrently; fall back to opening it.
          if (key) {
            openTabByKey.delete(key);
            seenKeys.delete(key);
          }
        }
      }
    }

    const nextPlans: ResolvedWindowPlan[] = [];
    for (const plan of plansToExecute) {
      const filteredTabs: SavedSessionTab[] = [];
      for (const tab of plan.tabs) {
        const key = normalizeTabUrl(tab.url, settings.matchMode, normalizeOptions);
        if (!key) {
          filteredTabs.push(tab);
          continue;
        }
        if (seenKeys.has(key)) {
          skippedOpenCount += 1;
          continue;
        }
        seenKeys.add(key);
        filteredTabs.push(tab);
      }

      // Never create an empty window when all tabs for that window were filtered out.
      if (filteredTabs.length > 0) {
        nextPlans.push({
          ...plan,
          tabs: filteredTabs,
        });
      }
    }

    plansToExecute = nextPlans;
    if (plansToExecute.length === 0) {
      return {
        restoredCount: 0,
        skippedOpenCount,
        discardedCount: 0,
        lazyRestored: false,
        focusedExisting: false,
        allAlreadyOpen: skippedOpenCount > 0,
        windowsCreated: 0,
      };
    }
  }

  const totalTabsToOpen = plansToExecute.reduce((sum, plan) => sum + plan.tabs.length, 0);
  const lazyThreshold = options.lazyRestoreThreshold ?? DEFAULT_LAZY_RESTORE_THRESHOLD;
  const shouldLazyRestore =
    options.lazyRestore ??
    (settings.lazyRestoreOnLargeSessions && totalTabsToOpen >= lazyThreshold);

  let restoredCount = 0;
  let discardedCount = 0;
  let windowsCreated = 0;
  const createdWindowIds: number[] = [];

  // Step 1: guard against autoDedup for the entire multi-window restore lifecycle.
  await withRestoringGuard(async () => {
    const createdBuckets: CreatedWindowBucket[] = [];

    const applyCreatedWindowName = async (windowId: number, rawName?: string) => {
      const normalizedName = normalizeWindowName(rawName);
      if (!normalizedName) return;
      try {
        await setWindowName(windowId, normalizedName, { incognito: false });
      } catch {
        // Naming a newly created window must never break tab restoration.
      }
    };

    const recordCreated = (
      bucket: CreatedWindowBucket,
      tabId: number,
      url: string,
      pinned: boolean,
      active: boolean,
      groupKey?: string
    ) => {
      bucket.entries.push({
        tabId,
        url,
        pinned,
        active,
        ...(pinned || !groupKey ? {} : { groupKey }),
      });
    };

    const createInWindow = async (
      bucket: CreatedWindowBucket,
      items: readonly SavedSessionTab[],
      activateFirst = false
    ) => {
      let hasActivated = false;
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i]!;
        const requestedActive = activateFirst && !hasActivated;
        try {
          const created = await chrome.tabs.create({
            url: item.url,
            windowId: bucket.windowId,
            pinned: item.pinned,
            active: requestedActive,
          });
          if (requestedActive) {
            hasActivated = true;
          }
          if (created?.id !== undefined) {
            markRestoredTab(created.id, item.url);
            recordCreated(
              bucket,
              created.id,
              item.url,
              item.pinned,
              Boolean(created.active ?? requestedActive),
              item.groupKey
            );
          }
          restoredCount += 1;
        } catch (err) {
          console.warn(`[TabEcho] ${logPrefix} tab error:`, err);
        }
      }
    };

    const openNewNormalWindow = async (
      plan: ResolvedWindowPlan,
      groupMetaByKey: Map<string, SavedSessionGroup>,
      focused: boolean
    ): Promise<void> => {
      const first = plan.tabs[0]!;
      try {
        const createdWin = await chrome.windows.create({
          url: first.url,
          focused,
        });
        const firstTab = createdWin?.tabs?.[0];
        let bucket: CreatedWindowBucket | undefined;
        if (createdWin?.id !== undefined) {
          windowsCreated += 1;
          createdWindowIds.push(createdWin.id);
          await applyCreatedWindowName(createdWin.id, plan.windowName);
          bucket = {
            windowId: createdWin.id,
            entries: [],
            groupMetaByKey,
          };
          createdBuckets.push(bucket);
          restoredCount += 1;
        }
        if (firstTab?.id !== undefined) {
          markRestoredTab(firstTab.id, first.url);
          if (first.pinned) {
            try {
              await chrome.tabs.update(firstTab.id, { pinned: true });
            } catch {
              // Ignore pinning errors on special URLs
            }
          }
          if (bucket) {
            recordCreated(bucket, firstTab.id, first.url, first.pinned, true, first.groupKey);
          }
        }
        if (bucket && plan.tabs.length > 1) {
          await createInWindow(bucket, plan.tabs.slice(1));
        }
      } catch (err) {
        console.warn(`[TabEcho] ${logPrefix} window.create fallback:`, err);
        let fallbackWin: chrome.windows.Window | undefined;
        try {
          fallbackWin = await chrome.windows.create({ focused });
        } catch (fallbackErr) {
          console.warn(`[TabEcho] ${logPrefix} window.create fallback failed:`, fallbackErr);
          return;
        }
        const starterTabId = fallbackWin?.tabs?.[0]?.id;
        if (fallbackWin?.id === undefined) return;
        const bucket: CreatedWindowBucket = {
          windowId: fallbackWin.id,
          entries: [],
          groupMetaByKey,
        };
        createdBuckets.push(bucket);
        const countBefore = restoredCount;
        await createInWindow(bucket, plan.tabs, true);
        if (restoredCount > countBefore) {
          windowsCreated += 1;
          createdWindowIds.push(fallbackWin.id);
          await applyCreatedWindowName(fallbackWin.id, plan.windowName);
          if (starterTabId !== undefined) {
            try {
              await chrome.tabs.remove(starterTabId);
            } catch {
              // Starter tab may already be closed
            }
          }
        } else {
          createdBuckets.pop();
          try {
            await chrome.windows.remove?.(fallbackWin.id);
          } catch {
            // Ignore cleanup errors for empty fallback window
          }
        }
      }
    };

    // Step 4: create all windows and tabs before grouping or discarding.
    for (let i = 0; i < plansToExecute.length; i += 1) {
      const plan = plansToExecute[i]!;
      const groupMetaByKey = new Map<string, SavedSessionGroup>();
      for (const group of plan.groups) {
        groupMetaByKey.set(group.id, group);
      }

      if (plan.openInNewWindow || plan.targetWindowId === undefined) {
        await openNewNormalWindow(plan, groupMetaByKey, windowsCreated === 0);
      } else {
        const bucket: CreatedWindowBucket = {
          windowId: plan.targetWindowId,
          entries: [],
          groupMetaByKey,
        };
        createdBuckets.push(bucket);
        const activateFirst =
          plan.activateSingle || (plansToExecute.length === 1 && plan.tabs.length === 1);
        await createInWindow(bucket, plan.tabs, activateFirst);
      }
    }

    // Step 5 (critical MV3 order): recreate Chrome tab groups BEFORE discarding tabs,
    // because chrome.tabs.discard(id) can return a Tab with a new id.
    if (chrome.tabs?.group) {
      for (const bucket of createdBuckets) {
        if (bucket.groupMetaByKey.size === 0) continue;

        const tabIdsByGroupKey = new Map<string, { tabIds: number[]; hasActive: boolean }>();
        for (const entry of bucket.entries) {
          if (entry.pinned || !entry.groupKey || !bucket.groupMetaByKey.has(entry.groupKey)) {
            continue;
          }
          let groupBucket = tabIdsByGroupKey.get(entry.groupKey);
          if (!groupBucket) {
            groupBucket = { tabIds: [], hasActive: false };
            tabIdsByGroupKey.set(entry.groupKey, groupBucket);
          }
          groupBucket.tabIds.push(entry.tabId);
          if (entry.active) {
            groupBucket.hasActive = true;
          }
        }

        for (const [groupKey, { tabIds, hasActive }] of tabIdsByGroupKey.entries()) {
          if (tabIds.length === 0) continue;
          const meta = bucket.groupMetaByKey.get(groupKey)!;
          try {
            const groupId = await chrome.tabs.group({
              tabIds: tabIds as [number, ...number[]],
              createProperties: { windowId: bucket.windowId },
            });
            if (chrome.tabGroups?.update && groupId !== undefined) {
              try {
                const updateProps: chrome.tabGroups.UpdateProperties = {
                  color: meta.color,
                  // Never collapse a tab group over an active restored tab.
                  collapsed: meta.collapsed && !hasActive,
                };
                if (meta.title) {
                  updateProps.title = meta.title;
                }
                await chrome.tabGroups.update(groupId, updateProps);
              } catch (err) {
                console.warn(`[TabEcho] ${logPrefix} tabGroups.update error:`, err);
              }
            }
          } catch (err) {
            console.warn(`[TabEcho] ${logPrefix} group error:`, err);
          }
        }
      }
    }

    // Step 6: discard inactive tabs only AFTER grouping is complete.
    if (shouldLazyRestore && chrome.tabs?.discard) {
      for (const bucket of createdBuckets) {
        for (const entry of bucket.entries) {
          if (entry.active) continue;
          try {
            const discarded = await chrome.tabs.discard(entry.tabId);
            if (discarded?.id !== undefined) {
              markRestoredTab(discarded.id, entry.url);
            }
            if (discarded && discarded.discarded !== false) {
              discardedCount += 1;
            }
          } catch {
            // Skip active or undiscardable tabs (e.g., special/audible URLs) cleanly
          }
        }
      }
    }
  });

  // Step 7: invalidate popup cache only when at least one tab was restored.
  if (restoredCount > 0) {
    await invalidatePopupCache();
  }

  const lazyRestored = shouldLazyRestore && discardedCount > 0;
  return {
    restoredCount,
    skippedOpenCount,
    discardedCount,
    lazyRestored,
    focusedExisting: false,
    allAlreadyOpen: false,
    windowsCreated,
    ...(createdWindowIds.length > 0 ? { createdWindowIds } : {}),
  };
}
