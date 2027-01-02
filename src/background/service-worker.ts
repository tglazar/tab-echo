import { resolveLocale, t, tCount } from '../shared/i18n';
import {
  DEFAULT_SETTINGS,
  STORAGE_KEY,
  loadSettings,
  mergeSettings,
  saveSettings,
} from '../shared/settings';
import {
  AUTO_SNAPSHOT_ALARM,
  LOCAL_AUTO_SNAPSHOTS_KEY,
  type CloseTabResult,
  type ExtensionMessage,
  type ExtensionResponse,
  type HighlightTabsResult,
  type TabEchoSettings,
} from '../shared/types';
import {
  buildExportData,
  buildPopupState,
  closeDomainTabs,
  closeDuplicates,
  closeTabs,
  discardInactiveTabs,
  discardTabs,
  groupSelectedTabs,
  groupTabsByDomain,
  handleCloseFeedback,
  highlightDuplicatesForTab,
  highlightTabs,
  invalidatePopupCache,
  maybeAutoDedup,
  moveTabsToGroup,
  moveTabsToNewWindow,
  moveTabsToWindow,
  resolveWindowIncognito,
  saveAndCloseTabs,
  saveWindowSession,
  setTabsPinned,
  switchToTab,
  undoReplaceWindowSession,
  ungroupAllTabs,
} from './actions';
import {
  captureAutoSnapshot,
  clearAutoSnapshots,
  deleteAutoSnapshot,
  getAutoSnapshots,
  invalidateAutoSnapshotsCache,
  promoteSnapshotToSavedSession,
  recordStartupTimestamp,
  reinsertAutoSnapshot,
  restoreAutoSnapshot,
  syncAutoSnapshotAlarm,
} from './auto-snapshots';
import {
  BADGE_COLOR_MUTED,
  BADGE_COLOR_SUCCESS,
  BADGE_RESET_ALARM,
  SESSION_FLASH_KEY,
  flashBadgeFeedback,
  refreshBadge,
  scheduleBadgeRefresh,
} from './badge';
import {
  MENU_CLOSE_ALL,
  MENU_CLOSE_CURRENT,
  MENU_GROUP_DOMAIN,
  MENU_HIGHLIGHT_CURRENT,
  MENU_OPEN_SIDE_PANEL,
  registerContextMenus,
} from './context-menus';
import { clearIgnoredGroups, ignoreDuplicateGroup, unignoreDuplicateGroup } from './ignored-groups';
import {
  deleteSavedSession,
  deleteSavedSessions,
  getSavedSessions,
  importSavedSessions,
  reinsertSavedSession,
  renameSavedSession,
  restoreSavedSession,
  setSavedSessionPinned,
} from './sessions';
import { syncActionSurface } from './side-panel';
import { toTabSnapshot } from './snapshots';
import { clearSortUndoForWindow, sortTabs, undoSortTabs } from './tab-sort';
import {
  clearRestoredTabGuard,
  clearUndoHistory,
  deleteUndoBatch,
  recordUndoBatch,
  restoreClosedTabs,
} from './undo';
import { removeWindowName, setWindowName } from './window-names';

let suppressNextSyncChange = false;

async function applySettingsSideEffects(
  nextSettings: TabEchoSettings,
  prevSettings?: TabEchoSettings
): Promise<void> {
  await invalidatePopupCache();
  if (!prevSettings || prevSettings.openSurface !== nextSettings.openSurface) {
    await syncActionSurface(nextSettings);
  }
  if (
    !prevSettings ||
    prevSettings.domainGrouping.enabled !== nextSettings.domainGrouping.enabled ||
    prevSettings.language !== nextSettings.language
  ) {
    await registerContextMenus(nextSettings);
  }
  if (
    !prevSettings ||
    prevSettings.autoSnapshot.enabled !== nextSettings.autoSnapshot.enabled ||
    prevSettings.autoSnapshot.intervalMinutes !== nextSettings.autoSnapshot.intervalMinutes
  ) {
    await syncAutoSnapshotAlarm(nextSettings);
  }
  if (prevSettings && !prevSettings.autoSnapshot.enabled && nextSettings.autoSnapshot.enabled) {
    try {
      await captureAutoSnapshot({ reason: 'auto' });
    } catch (err) {
      console.warn('[TabEcho] Initial auto-snapshot error:', err);
    }
  }
  await refreshBadge(true);
}

async function handleMessage(message: ExtensionMessage): Promise<ExtensionResponse> {
  switch (message.type) {
    case 'GET_POPUP_STATE': {
      const data = await buildPopupState(message.windowId);
      return { ok: true, data };
    }
    case 'HIGHLIGHT_GROUP_TABS': {
      const sortedTargets = [...message.targets]
        .filter((target) => target.tabIds.length > 0)
        .sort((a, b) => {
          const aIsFocus = a.windowId === message.focusWindowId;
          const bIsFocus = b.windowId === message.focusWindowId;
          if (aIsFocus === bIsFocus) return a.windowId - b.windowId;
          return aIsFocus ? 1 : -1;
        });

      let highlightedCount = 0;
      let windowCount = 0;
      for (const target of sortedTargets) {
        const res = await highlightTabs(target.windowId, target.tabIds);
        if (res.highlightedCount > 0) {
          highlightedCount += res.highlightedCount;
          windowCount += 1;
        }
      }
      return {
        ok: true,
        data: { highlightedCount, windowCount } satisfies HighlightTabsResult,
      };
    }
    case 'CLOSE_DUPLICATES': {
      const data = await closeDuplicates({
        groupKey: message.groupKey,
        targetTabId: message.targetTabId,
        keeperTabId: message.keeperTabId,
        keeperOverrides: message.keeperOverrides,
      });
      await refreshBadge(true);
      return { ok: true, data };
    }
    case 'CLOSE_TAB': {
      let undoBatchId: string | undefined;
      try {
        const rawTab = await chrome.tabs.get(message.tabId);
        const snapshot = toTabSnapshot(rawTab);
        if (snapshot) {
          undoBatchId = await recordUndoBatch([snapshot], 'single');
        }
      } catch {
        // Tab may already be closing or inaccessible
      }
      let closedCount = 0;
      try {
        await chrome.tabs.remove(message.tabId);
        closedCount = 1;
      } catch {
        // Tab may already be closed (e.g. clicked from cached state)
      }
      await refreshBadge(true);
      return { ok: true, data: { closedCount, undoBatchId } satisfies CloseTabResult };
    }
    case 'CLOSE_TABS': {
      const data = await closeTabs(message.tabIds);
      await refreshBadge(true);
      return { ok: true, data };
    }
    case 'CLOSE_DOMAIN_TABS': {
      const data = await closeDomainTabs(message.domain, message.windowId);
      if (data.closedCount > 0) {
        await invalidatePopupCache();
      }
      await refreshBadge(true);
      return { ok: true, data };
    }
    case 'IGNORE_DUPLICATE_GROUP': {
      const isIncognito = await resolveWindowIncognito(message.windowId);
      const data = await ignoreDuplicateGroup({
        key: message.groupKey,
        displayUrl: message.displayUrl,
        hostname: message.hostname,
        incognito: isIncognito,
      });
      await invalidatePopupCache();
      await refreshBadge(true);
      return { ok: true, data };
    }
    case 'UNIGNORE_DUPLICATE_GROUP': {
      const includeIncognito = await resolveWindowIncognito(message.windowId);
      const data = await unignoreDuplicateGroup(message.groupKey, includeIncognito);
      await invalidatePopupCache();
      await refreshBadge(true);
      return { ok: true, data };
    }
    case 'CLEAR_IGNORED_GROUPS': {
      const includeIncognito = await resolveWindowIncognito(message.windowId);
      const data = await clearIgnoredGroups(includeIncognito);
      await invalidatePopupCache();
      await refreshBadge(true);
      return { ok: true, data };
    }
    case 'GROUP_TABS': {
      const data = await groupSelectedTabs(message.tabIds, message.title);
      await refreshBadge(true);
      return { ok: true, data };
    }
    case 'MOVE_TABS_TO_NEW_WINDOW': {
      const data = await moveTabsToNewWindow(message.tabIds);
      if (data.movedCount > 0) {
        await refreshBadge(true);
      }
      return { ok: true, data };
    }
    case 'MOVE_TABS_TO_WINDOW': {
      const data = await moveTabsToWindow(message.tabIds, message.targetWindowId);
      if (data.movedCount > 0) {
        await refreshBadge(true);
      }
      return { ok: true, data };
    }
    case 'MOVE_TABS_TO_GROUP': {
      const data = await moveTabsToGroup(message.tabIds, message.groupId);
      if (data.movedCount > 0) {
        await refreshBadge(true);
      }
      return { ok: true, data };
    }
    case 'SET_TABS_PINNED': {
      const data = await setTabsPinned(message.tabIds, message.pinned);
      await refreshBadge(true);
      return { ok: true, data };
    }
    case 'DISCARD_TABS': {
      const data = await discardTabs(message.tabIds);
      return { ok: true, data };
    }
    case 'DISCARD_INACTIVE_TABS': {
      const data = await discardInactiveTabs(message.windowId);
      return { ok: true, data };
    }
    case 'RESTORE_CLOSED_TABS': {
      const includeIncognito = await resolveWindowIncognito(message.windowId);
      const data = await restoreClosedTabs(message.batchId, message.recordIds, includeIncognito);
      return { ok: true, data };
    }
    case 'GET_EXPORT_DATA': {
      const data = await buildExportData(message.scope, message.windowId);
      return { ok: true, data };
    }
    case 'DELETE_UNDO_BATCH': {
      const includeIncognito = await resolveWindowIncognito(message.windowId);
      await deleteUndoBatch(message.batchId, includeIncognito);
      return { ok: true, data: null };
    }
    case 'CLEAR_UNDO_HISTORY': {
      const includeIncognito = await resolveWindowIncognito(message.windowId);
      await clearUndoHistory(includeIncognito);
      return { ok: true, data: null };
    }
    case 'SAVE_AND_CLOSE_TABS': {
      const data = await saveAndCloseTabs(message.tabIds, {
        title: message.title,
        closeTabs: message.closeTabs,
      });
      if (data.closedCount > 0) {
        await refreshBadge(true);
      }
      return { ok: true, data };
    }
    case 'SAVE_WINDOW_SESSION': {
      const data = await saveWindowSession(message.windowId, {
        title: message.title,
        closeTabs: message.closeTabs,
        closeWindow: message.closeWindow,
      });
      if (data.closedCount > 0 || data.closedWindow) {
        await refreshBadge(true);
      }
      return { ok: true, data };
    }
    case 'UNDO_REPLACE_WINDOW_SESSION': {
      const data = await undoReplaceWindowSession({
        sessionId: message.sessionId,
        closedWindow: message.closedWindow,
        replacedWithNewTab: message.replacedWithNewTab,
        previousWindowName: message.previousWindowName,
        targetWindowId: message.targetWindowId,
      });
      return { ok: true, data };
    }
    case 'RESTORE_SAVED_SESSION': {
      const data = await restoreSavedSession(message.sessionId, {
        tabIds: message.tabIds,
        openInNewWindow: message.openInNewWindow,
        windowId: message.windowId,
        skipAlreadyOpen: message.skipAlreadyOpen,
        lazyRestore: message.lazyRestore,
      });
      return { ok: true, data };
    }
    case 'RENAME_SAVED_SESSION': {
      const data = await renameSavedSession(message.sessionId, message.title);
      return { ok: true, data };
    }
    case 'SET_SAVED_SESSION_PINNED': {
      const data = await setSavedSessionPinned(message.sessionId, message.pinned);
      return { ok: true, data };
    }
    case 'DELETE_SAVED_SESSION': {
      const data = await deleteSavedSession(message.sessionId);
      return { ok: true, data };
    }
    case 'DELETE_SAVED_SESSIONS': {
      const data = await deleteSavedSessions(message.sessionIds);
      return { ok: true, data };
    }
    case 'REINSERT_SAVED_SESSION': {
      const data = await reinsertSavedSession(message.session);
      return { ok: true, data };
    }
    case 'GET_SAVED_SESSIONS': {
      const data = await getSavedSessions();
      return { ok: true, data };
    }
    case 'IMPORT_SAVED_SESSIONS': {
      const data = await importSavedSessions(message.sessions, {
        preserveIds: message.preserveIds,
      });
      return { ok: true, data };
    }
    case 'CAPTURE_AUTO_SNAPSHOT': {
      const data = await captureAutoSnapshot({ reason: 'manual' });
      return { ok: true, data };
    }
    case 'GET_AUTO_SNAPSHOTS': {
      const data = await getAutoSnapshots();
      return { ok: true, data };
    }
    case 'DELETE_AUTO_SNAPSHOT': {
      const data = await deleteAutoSnapshot(message.snapshotId);
      return { ok: true, data };
    }
    case 'REINSERT_AUTO_SNAPSHOT': {
      const data = await reinsertAutoSnapshot(message.snapshot);
      return { ok: true, data };
    }
    case 'CLEAR_AUTO_SNAPSHOTS': {
      await clearAutoSnapshots();
      return { ok: true, data: null };
    }
    case 'RESTORE_AUTO_SNAPSHOT': {
      const data = await restoreAutoSnapshot({
        snapshotId: message.snapshotId,
        windowIndex: message.windowIndex,
        tabId: message.tabId,
        target: message.target,
        windowId: message.windowId,
        skipAlreadyOpen: message.skipAlreadyOpen,
        lazyRestore: message.lazyRestore,
      });
      return { ok: true, data };
    }
    case 'PROMOTE_AUTO_SNAPSHOT': {
      const data = await promoteSnapshotToSavedSession({
        snapshotId: message.snapshotId,
        windowIndex: message.windowIndex,
        title: message.title,
      });
      return { ok: true, data };
    }
    case 'SWITCH_TO_TAB': {
      await switchToTab(message.tabId, message.windowId);
      return { ok: true, data: null };
    }
    case 'SET_WINDOW_NAME': {
      const data = await setWindowName(message.windowId, message.name);
      return { ok: true, data };
    }
    case 'SORT_TABS': {
      const data = await sortTabs({
        windowId: message.windowId,
        groupId: message.groupId,
        sortBy: message.sortBy,
        direction: message.direction,
      });
      return { ok: true, data };
    }
    case 'UNDO_SORT_TABS': {
      const includeIncognito = await resolveWindowIncognito(message.windowId);
      const data = await undoSortTabs(message.undoId, includeIncognito);
      return { ok: true, data };
    }
    case 'GROUP_BY_DOMAIN': {
      const data = await groupTabsByDomain(message.windowId);
      await refreshBadge(true);
      return { ok: true, data };
    }
    case 'UNGROUP_ALL': {
      const data = await ungroupAllTabs(message.windowId);
      await refreshBadge(true);
      return { ok: true, data };
    }
    case 'UPDATE_SETTINGS': {
      const current = await loadSettings();
      const updated = mergeSettings(message.patch, current);
      suppressNextSyncChange = true;
      let saved: TabEchoSettings;
      try {
        saved = await saveSettings(updated);
      } catch (err) {
        suppressNextSyncChange = false;
        throw err;
      }
      await applySettingsSideEffects(saved, current);
      return { ok: true, data: saved };
    }
    case 'RESET_SETTINGS': {
      const current = await loadSettings();
      suppressNextSyncChange = true;
      let saved: TabEchoSettings;
      try {
        saved = await saveSettings(DEFAULT_SETTINGS);
      } catch (err) {
        suppressNextSyncChange = false;
        throw err;
      }
      await applySettingsSideEffects(saved, current);
      return { ok: true, data: saved };
    }
    default: {
      const unknownType = (message as { type?: unknown })?.type;
      return { ok: false, error: `Unsupported message type: ${String(unknownType)}` };
    }
  }
}

// Top-level synchronous listener registration is required for MV3 service workers.
chrome.runtime.onInstalled.addListener(async (details) => {
  try {
    if (details.reason === 'install') {
      const existing = await chrome.storage.sync.get(STORAGE_KEY);
      if (existing[STORAGE_KEY] === undefined) {
        await saveSettings(DEFAULT_SETTINGS);
      }
    }
    const settings = await loadSettings();
    await syncActionSurface(settings);
    await registerContextMenus(settings);
    await syncAutoSnapshotAlarm(settings);
    await refreshBadge(true);
  } catch (err) {
    console.warn('[TabEcho] onInstalled error:', err);
  }
});

chrome.runtime.onStartup.addListener(() => {
  void recordStartupTimestamp();
  void loadSettings()
    .then(async (settings) => {
      await syncActionSurface(settings);
      await registerContextMenus(settings);
      await syncAutoSnapshotAlarm(settings);
    })
    .catch((err) => console.warn('[TabEcho] onStartup error:', err));
  void refreshBadge(true);
});

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === BADGE_RESET_ALARM) {
      void chrome.storage.session.remove(SESSION_FLASH_KEY).finally(() => {
        void refreshBadge(true);
      });
    } else if (alarm.name === AUTO_SNAPSHOT_ALARM) {
      void captureAutoSnapshot({ reason: 'auto' }).catch((err) => {
        console.warn('[TabEcho] auto-snapshot alarm error:', err);
      });
    }
  });
}

chrome.tabs.onCreated.addListener((tab) => {
  if (tab.url || tab.pendingUrl) {
    void maybeAutoDedup(tab).finally(() => {
      scheduleBadgeRefresh();
    });
    return;
  }
  scheduleBadgeRefresh();
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    void maybeAutoDedup(tab).finally(() => {
      scheduleBadgeRefresh();
    });
    return;
  }
  if (
    changeInfo.status === 'loading' ||
    changeInfo.status === 'complete' ||
    changeInfo.pinned !== undefined ||
    changeInfo.audible !== undefined ||
    changeInfo.groupId !== undefined ||
    changeInfo.splitViewId !== undefined
  ) {
    scheduleBadgeRefresh();
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  clearRestoredTabGuard(tabId);
  scheduleBadgeRefresh();
});
chrome.tabs.onReplaced?.addListener((_addedTabId, removedTabId) => {
  clearRestoredTabGuard(removedTabId);
  scheduleBadgeRefresh();
});
chrome.tabs.onActivated.addListener(() => scheduleBadgeRefresh());
chrome.tabs.onMoved.addListener(() => scheduleBadgeRefresh());
chrome.tabs.onAttached.addListener(() => scheduleBadgeRefresh());
chrome.tabs.onDetached.addListener(() => scheduleBadgeRefresh());

if (chrome.tabGroups) {
  chrome.tabGroups.onUpdated.addListener(() => scheduleBadgeRefresh());
  chrome.tabGroups.onRemoved.addListener(() => scheduleBadgeRefresh());
}

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) {
    scheduleBadgeRefresh();
  }
});

chrome.windows.onRemoved?.addListener((windowId) => {
  void removeWindowName(windowId);
  void clearSortUndoForWindow(windowId);
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes[LOCAL_AUTO_SNAPSHOTS_KEY]) {
    invalidateAutoSnapshotsCache();
    return;
  }
  if (areaName === 'sync' && changes[STORAGE_KEY]) {
    if (suppressNextSyncChange) {
      suppressNextSyncChange = false;
      return;
    }
    const prevSettings = changes[STORAGE_KEY].oldValue
      ? mergeSettings(changes[STORAGE_KEY].oldValue as Partial<TabEchoSettings>)
      : undefined;
    const nextSettings = mergeSettings(
      changes[STORAGE_KEY].newValue as Partial<TabEchoSettings> | undefined
    );
    void applySettingsSideEffects(nextSettings, prevSettings);
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_OPEN_SIDE_PANEL) {
    // Call sidePanel.open synchronously inside the user gesture before any await gap.
    if (tab?.windowId !== undefined && chrome.sidePanel?.open) {
      void chrome.sidePanel.open({ windowId: tab.windowId }).catch((err) => {
        console.warn('[TabEcho] sidePanel.open error:', err);
      });
    }
    return;
  }

  void (async () => {
    try {
      switch (info.menuItemId) {
        case MENU_CLOSE_CURRENT: {
          let targetId = tab?.id;
          if (targetId === undefined) {
            const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
            targetId = active?.id;
          }
          if (targetId !== undefined) {
            const result = await closeDuplicates({ targetTabId: targetId });
            await handleCloseFeedback(result);
          }
          break;
        }
        case MENU_CLOSE_ALL: {
          const result = await closeDuplicates();
          await handleCloseFeedback(result);
          break;
        }
        case MENU_HIGHLIGHT_CURRENT: {
          await highlightDuplicatesForTab(tab?.id);
          break;
        }
        case MENU_GROUP_DOMAIN: {
          const settings = await loadSettings();
          const locale = resolveLocale(settings.language);
          const result = await groupTabsByDomain(tab?.windowId);
          await flashBadgeFeedback(
            result.groupCount > 0 ? `G${result.groupCount}` : '0',
            result.groupCount > 0
              ? t(
                  'badge.groupedDomains',
                  {
                    groups: tCount(result.groupCount, 'groupAcc', locale),
                    tabs: tCount(result.tabCount, 'tabNom', locale),
                  },
                  locale
                )
              : t('badge.noDomainsToGroup', undefined, locale),
            result.groupCount > 0 ? BADGE_COLOR_SUCCESS : BADGE_COLOR_MUTED
          );
          break;
        }
      }
    } catch (err) {
      console.warn('[TabEcho] contextMenu error:', err);
    }
  })();
});

chrome.commands.onCommand.addListener((command) => {
  void (async () => {
    try {
      if (command === 'close-duplicates') {
        const result = await closeDuplicates();
        await handleCloseFeedback(result);
      } else if (command === 'highlight-current-duplicates') {
        await highlightDuplicatesForTab();
      }
    } catch (err) {
      console.warn('[TabEcho] command error:', err);
    }
  })();
});

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  void (async () => {
    try {
      const response = await handleMessage(message);
      sendResponse(response);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      console.error('[TabEcho] message handler error:', err);
      sendResponse({ ok: false, error: errorMessage } satisfies ExtensionResponse);
    }
  })();
  return true;
});
