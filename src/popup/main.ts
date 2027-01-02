import {
  buildExportFilename,
  formatTabsExport,
  type SessionExportFormat,
  type TabExportFormat,
  type TabExportScope,
} from '../shared/export-import';
import {
  getDensityModeLabel,
  getLanguageModeLabel,
  getOpenSurfaceLabel,
  getScopeLabel,
  getThemeModeLabel,
  t,
  tCount,
} from '../shared/i18n';
import {
  appendFilterToken,
  findMatchingFilter,
  parseSearchQuery,
  removeAllFilterTokens,
  removeFilterToken,
  replacePositiveOlderFilter,
  toggleFilterToken,
  type SearchFilterToken,
} from '../shared/search-query';
import { buildWindowLabelMap } from '../shared/dedup';
import { getOrderedSelectedTabs, getSelectionSummary, pruneSelection } from '../shared/selection';
import { DEFAULT_STALE_THRESHOLD_DAYS, type StaleThresholdDays } from '../shared/stale-tabs';
import {
  DEFAULT_LAZY_RESTORE_THRESHOLD,
  LOCAL_AUTO_SNAPSHOTS_KEY,
  LOCAL_SAVED_SESSIONS_KEY,
  MAX_SAVED_SESSIONS,
  MAX_TABS_PER_SESSION,
  SESSION_IGNORED_GROUPS_KEY,
  SESSION_UNDO_KEY,
  SESSION_WINDOW_NAMES_KEY,
  WINDOW_ID_NONE,
  type AutoSnapshot,
  type CaptureAutoSnapshotResult,
  type CloseDomainTabsResult,
  type CloseDuplicatesResult,
  type CloseTabResult,
  type CloseTabsResult,
  type DedupScope,
  type DeleteAutoSnapshotResult,
  type DeleteSavedSessionResult,
  type DensityMode,
  type DiscardTabsResult,
  type DuplicateGroup,
  type GroupByDomainResult,
  type HighlightTabsResult,
  type IgnoredDuplicateGroupRecord,
  type LanguageMode,
  type OpenSurface,
  type PopupStatePayload,
  type PromoteAutoSnapshotResult,
  type RestoreAutoSnapshotResult,
  type RestoreClosedTabsResult,
  type RestoreSavedSessionResult,
  type SaveSessionResult,
  type SavedSession,
  type SetWindowNameResult,
  type SortTabsResult,
  type TabEchoSettings,
  type TabSnapshot,
  type TabSortBy,
  type TabSortDirection,
  type ThemeMode,
  type UndoReplaceWindowSessionResult,
  type UndoSortTabsResult,
  type UngroupAllResult,
} from '../shared/types';
import { copyTextToClipboard } from '../ui/clipboard';
import { createToastController } from '../ui/components/toast';
import { downloadTextFile } from '../ui/download';
import {
  applyLanguage,
  initLanguageFromLocalStorage,
  subscribeExternalLanguageChanges,
} from '../ui/locale';
import { sendExtensionMessage } from '../ui/messaging';
import { runViewTransition } from '../ui/view-transition';
import {
  createSessionsFileInput,
  downloadAutoSnapshotExport,
  importSavedSessionsFromFile,
  runSavedSessionsExport,
} from '../ui/session-io';
import { formatExactDateTime } from '../ui/time';
import { normalizeWindowName } from '../shared/window-names';
import {
  applyDensity,
  applyTheme,
  subscribeExternalDensityChanges,
  subscribeExternalThemeChanges,
} from '../ui/theme';
import { createBulkActionHandlers } from './bulk-actions';
import { attachDragSelect } from './drag-select';
import { loadCachedPopupState, saveCachedPopupState } from './cache';
import { isCommandQuery, type CommandItem } from './commands';
import {
  buildFilterMenuModel,
  positionFilterPopoverFallback,
  renderFilterPopover,
} from './filter-menu';
import { buildMoveMenuModel, positionMovePopoverFallback, renderMovePopover } from './move-menu';
import { positionSortPopover, renderSortPopover, type SortTarget } from './sort-menu';
import { bindKeyboardShortcuts } from './keyboard';
import {
  createInitialUiState,
  getEffectiveGroups,
  getTabSearchQuery,
  getVisibleTabIds,
  pruneKeeperOverrides,
  remapKeeperOverrides,
  type ActiveView,
  type SavedSubView,
} from './state';
import {
  createPopupShell,
  renderBulkBar,
  renderContent,
  renderHeaderActions,
  renderPopup,
  syncSearchDecorations,
  syncSelectionInDom,
  type PopupRenderCallbacks,
  type PopupShell,
} from './views';

const root = document.getElementById('app');
if (!root) {
  throw new Error('Missing #app container in popup.html');
}

const isSidePanel = document.documentElement.classList.contains('is-sidepanel');
initLanguageFromLocalStorage();

function syncDocumentTitle(): void {
  document.title = isSidePanel ? t('common.sidePanelTitle') : t('common.appName');
}
syncDocumentTitle();
let hostWindowId: number | undefined;
let isHostWindowIncognito = false;
let canUsePopupCache = false;
let didCacheInSidePanel = false;
let hasLiveState = false;
let windowContextPromise: Promise<void> | null = null;
let clearHistoryConfirmTimer: number | undefined;
let clearSnapshotsConfirmTimer: number | undefined;

function ensureWindowContext(): Promise<void> {
  if (windowContextPromise) return windowContextPromise;
  if (!chrome.windows?.getCurrent) {
    windowContextPromise = Promise.resolve();
    return windowContextPromise;
  }
  windowContextPromise = chrome.windows
    .getCurrent()
    .then((win) => {
      if (win.id !== undefined) {
        hostWindowId = win.id;
      }
      isHostWindowIncognito = win.incognito === true;
      // Fail-closed: enable local popup cache only after confirming a non-Incognito window.
      canUsePopupCache = win.incognito === false;
    })
    .catch(() => {
      isHostWindowIncognito = false;
      canUsePopupCache = false;
    });
  return windowContextPromise;
}

function resetClearHistoryConfirmTimer(): void {
  if (clearHistoryConfirmTimer !== undefined) {
    window.clearTimeout(clearHistoryConfirmTimer);
    clearHistoryConfirmTimer = undefined;
  }
}

function cancelClearHistoryConfirm(restoreFocus = false): void {
  resetClearHistoryConfirmTimer();
  if (!ui.confirmClearHistory) return;
  ui.confirmClearHistory = false;
  render();
  if (restoreFocus) {
    shell.contentPanel.querySelector<HTMLElement>('[data-history-action="clear"]')?.focus();
  }
}

function resetClearSnapshotsConfirmTimer(): void {
  if (clearSnapshotsConfirmTimer !== undefined) {
    window.clearTimeout(clearSnapshotsConfirmTimer);
    clearSnapshotsConfirmTimer = undefined;
  }
}

function cancelClearSnapshotsConfirm(restoreFocus = false): void {
  resetClearSnapshotsConfirmTimer();
  if (!ui.confirmClearSnapshots) return;
  ui.confirmClearSnapshots = false;
  render();
  if (restoreFocus) {
    shell.contentPanel.querySelector<HTMLElement>('[data-snapshot-action="clear"]')?.focus();
  }
}

const toast = createToastController(document.body);
const ui = createInitialUiState();

const sessionsFileInput = isSidePanel
  ? createSessionsFileInput((file) => {
      void importSavedSessionsFromFile(file, toast, {
        onAfterChange: () => refreshState(),
      });
    })
  : null;
if (sessionsFileInput) {
  root.append(sessionsFileInput);
}

let shellRef: PopupShell | null = null;
const bulkActions = createBulkActionHandlers({
  ui,
  getShell: () => shellRef!,
  toast,
  runAction,
  onRestoreBatch: handleRestoreBatch,
  onViewSaved: () => switchView('saved', true),
});

const callbacks: PopupRenderCallbacks = {
  onCloseAll: () => void handleCloseAll(),
  onHighlightActiveDuplicates: () => void handleHighlightActiveDuplicates(),
  onRestoreIgnoredGroups: () => void handleRestoreIgnoredGroups(),
  onCloseDomain: (domain) => void handleCloseDomain(domain),
  onRestoreUndo: (batchId, recordIds) => void handleRestoreBatch(batchId, recordIds),
  onDeleteUndoBatch: (batchId) => void handleDeleteUndoBatch(batchId),
  onRequestClearHistory: () => {
    resetClearHistoryConfirmTimer();
    ui.confirmClearHistory = true;
    render();
    shell.contentPanel.querySelector<HTMLElement>('[data-history-action="cancel"]')?.focus();
    clearHistoryConfirmTimer = window.setTimeout(() => {
      cancelClearHistoryConfirm(false);
    }, 5000);
  },
  onCancelClearHistory: () => cancelClearHistoryConfirm(true),
  onClearUndoHistory: () => void handleClearUndoHistory(),
  onSaveWindowSession: (windowId) => void handleSaveWindowSession(windowId),
  onReplaceWindowWithSession: (windowId) => void handleReplaceWindowWithSession(windowId),
  onTogglePinSavedSession: (sessionId, pinned) =>
    void handleTogglePinSavedSession(sessionId, pinned),
  onRestoreSavedSession: (sessionId, options) => void handleRestoreSavedSession(sessionId, options),
  onStartRenameSession: (sessionId) => {
    const target = ui.data?.savedSessions?.find((session) => session.id === sessionId);
    ui.editingSessionId = sessionId;
    ui.editingSessionDraft = target?.title ?? '';
    render();
    const input = shell.contentPanel.querySelector<HTMLInputElement>(
      `[data-rename-session-id="${CSS.escape(sessionId)}"]`
    );
    if (input) {
      input.focus({ preventScroll: true });
      input.select();
    }
  },
  onCommitRenameSession: (sessionId, nextTitle) =>
    void handleRenameSavedSession(sessionId, nextTitle),
  onCancelRenameSession: () => cancelRenameSession(),
  onDeleteSavedSession: (sessionId) => void handleDeleteSavedSession(sessionId),
  onSwitchSavedSubView: (subView, focusTabButton) => switchSavedSubView(subView, focusTabButton),
  onViewSavedSessions: () => handleViewSavedSessions(),
  onEnableAutoSnapshots: () => void handleToggleAutoSnapshots(true),
  onCaptureSnapshot: () => void handleCaptureSnapshot(),
  onViewSnapshots: () => handleViewSnapshots(),
  onRestoreLatestSnapshot: () => void handleRestoreLatestSnapshot(),
  onToggleAutoSnapshots: (enabled) => void handleToggleAutoSnapshots(enabled),
  onOpenAutoSnapshotSettings: () => handleOpenAutoSnapshotSettings(),
  onRequestClearSnapshots: () => {
    resetClearSnapshotsConfirmTimer();
    ui.confirmClearSnapshots = true;
    render();
    shell.contentPanel.querySelector<HTMLElement>('[data-snapshot-action="cancel"]')?.focus();
    clearSnapshotsConfirmTimer = window.setTimeout(() => {
      cancelClearSnapshotsConfirm(false);
    }, 5000);
  },
  onCancelClearSnapshots: () => cancelClearSnapshotsConfirm(true),
  onClearAutoSnapshots: () => void handleClearAutoSnapshots(),
  onToggleSnapshotExpand: (snapshotId) => {
    if (ui.expandedSnapshotIds.has(snapshotId)) {
      ui.expandedSnapshotIds.delete(snapshotId);
    } else {
      ui.expandedSnapshotIds.add(snapshotId);
    }
    ui.snapshotsExpandInitialized = true;
    render();
  },
  onRestoreSnapshot: (snapshotId, options) => void handleRestoreSnapshot(snapshotId, options),
  onPromoteSnapshot: (snapshotId, windowIndex) =>
    void handlePromoteSnapshot(snapshotId, windowIndex),
  onExportSnapshot: (snapshot) => handleExportSnapshot(snapshot),
  onDeleteSnapshot: (snapshotId) => void handleDeleteSnapshot(snapshotId),
  onExportTabs: (scope, format) => handleExportTabs(scope, format),
  onExportSessions: (format) => handleExportSessions(format),
  onImportSessions: () => handleImportSessions(),
  onSidePanelAction: () => void handleSidePanelAction(),
  onOpenOptions: () => void chrome.runtime.openOptionsPage(),
  onGroupByDomain: (windowId) => void handleGroupByDomain(windowId),
  onUngroupAll: (windowId) => void handleUngroupAll(windowId),
  onDiscardInactiveTabs: (windowId) => void handleDiscardInactiveTabs(windowId),
  onOpenStalePreset: (days) => handleOpenStalePreset(days),
  onSleepStaleTabs: (tabIds) => void handleSleepStaleTabs(tabIds),
  onSaveAndCloseStaleTabs: (tabIds, thresholdDays, customTitle) =>
    void handleSaveAndCloseStaleTabs(tabIds, thresholdDays, customTitle),
  onCloseStaleTabs: (tabIds) => void handleCloseStaleTabs(tabIds),
  onToggleWindowCollapse: (windowId) => {
    if (ui.collapsedWindowIds.has(windowId)) ui.collapsedWindowIds.delete(windowId);
    else ui.collapsedWindowIds.add(windowId);
    render();
  },
  onStartRenameWindow: (windowId) => startRenameWindow(windowId),
  onUpdateWindowRenameDraft: (draft) => {
    ui.editingWindowDraft = draft;
  },
  onCommitRenameWindow: (windowId, nextName, viaKeyboard = false) =>
    void handleSetWindowName(windowId, nextName, {
      restoreFocus: viaKeyboard,
      deferNoopRender: !viaKeyboard,
    }),
  onCancelRenameWindow: () => cancelRenameWindow(),
  onClearWindowName: (windowId) => void handleSetWindowName(windowId, '', { restoreFocus: false }),
  onSortWindowTabs: (windowId, sortBy, direction) =>
    void handleSortTabs({ windowId, sortBy, direction }),
  onOpenWindowSort: (windowId, label, triggerEl) => openSortPopover({ windowId, label }, triggerEl),
  onOpenGroupSort: (windowId, groupId, label, triggerEl) =>
    openSortPopover({ windowId, groupId, label }, triggerEl),
  onToggleGroupCollapse: (groupId) => {
    if (ui.collapsedTabGroupIds.has(groupId)) ui.collapsedTabGroupIds.delete(groupId);
    else ui.collapsedTabGroupIds.add(groupId);
    render();
  },
  onHighlightGroup: (group, currentWindowId) => void handleHighlightGroup(group, currentWindowId),
  onCloseGroup: (group) => void handleCloseGroup(group),
  onIgnoreGroup: (group) => void handleIgnoreGroup(group),
  onSwitchTab: (tab) => void handleSwitchTab(tab),
  onCloseTab: (tab) => void handleCloseTab(tab),
  onDiscardTab: (tab) => void handleDiscardTab(tab),
  onCopyTabUrl: (tab) => void handleCopyTabUrl(tab),
  onMakeKeeper: (targetGroup, tab) => {
    ui.keeperOverrides.set(targetGroup.key, tab.id);
    render();
  },
  onSetScope: (scope) => void handleSetScope(scope),
  onSetLanguage: (language) => void handleSetLanguage(language),
  onSetTheme: (theme) => void handleSetTheme(theme),
  onSetDensity: (density) => void handleSetDensity(density),
  onSwitchView: (view) => switchView(view),
  onApplySearchFilter: (filterQuery) => applySearchFilter(filterQuery),
  onToggleAutoDedup: (checked) => void handleToggleAutoDedup(checked),
  onToggleSkipAlreadyOpen: (checked) => void handleToggleSkipAlreadyOpen(checked),
  onToggleLazyRestore: (checked) => void handleToggleLazyRestore(checked),
  ...bulkActions,
  onExecuteCommand: (command) => handleExecuteCommand(command),
};

const shell = createPopupShell(
  root,
  isSidePanel,
  callbacks.onToggleAutoDedup,
  callbacks.onOpenOptions,
  bulkActions,
  handleRemoveFilter,
  {
    onToggleToken: handleToggleFilterToken,
    onClearFilters: handleClearAllFilters,
  }
);
shellRef = shell;

attachDragSelect(shell.contentPanel, {
  isEnabled: () =>
    Boolean(ui.data) &&
    !ui.busy &&
    !isCommandQuery(ui.query) &&
    (ui.view === 'duplicates' || ui.view === 'all'),
  getSelectedIds: () => ui.selectedTabIds,
  getAnchorId: () => ui.selectionAnchorId,
  getVisibleTabIds: () => {
    if (!ui.data) return [];
    return getVisibleTabIds(ui, getEffectiveGroups(ui.data, ui.keeperOverrides));
  },
  applySelection: (nextSelectedIds, anchorTabId) => {
    if (!ui.data) return;
    ui.selectedTabIds = nextSelectedIds;
    ui.selectionAnchorId = anchorTabId;
    const effectiveGroups = getEffectiveGroups(ui.data, ui.keeperOverrides);
    syncSelectionInDom(shell, ui, ui.data, effectiveGroups, getVisibleTabIds(ui, effectiveGroups));
  },
});

let renderCount = 0;

function render(): void {
  renderCount += 1;
  renderPopup(shell, ui, callbacks);
}

function syncFilterPopover(): void {
  if (!ui.data) return;
  const effectiveGroups = getEffectiveGroups(ui.data, ui.keeperOverrides);
  const parsed = parseSearchQuery(getTabSearchQuery(ui.query));
  renderFilterPopover(
    shell.filterPopover,
    buildFilterMenuModel(ui.data, effectiveGroups, parsed),
    shell.filterMenuCallbacks
  );
}

function syncMovePopover(): void {
  if (!ui.data) return;
  const effectiveGroups = getEffectiveGroups(ui.data, ui.keeperOverrides);
  const visibleIds = getVisibleTabIds(ui, effectiveGroups);
  const summary = getSelectionSummary(ui.selectedTabIds, visibleIds, ui.data.allTabs);
  const windowLabels = buildWindowLabelMap(
    ui.data.allTabs,
    ui.data.currentWindowId,
    undefined,
    ui.data.windowNames
  );
  renderMovePopover(
    shell.movePopover,
    buildMoveMenuModel(ui.data, summary.selectedTabs, windowLabels),
    {
      onMoveToNewWindow: bulkActions.onMoveSelectedToNewWindow,
      onMoveToWindow: bulkActions.onMoveSelectedToWindow,
      onCreateNewGroup: bulkActions.onGroupSelected,
      onMoveToGroup: bulkActions.onMoveSelectedToGroup,
    }
  );
}

async function animateRemoval(selector: string): Promise<void> {
  const target = shell.contentPanel.querySelector<HTMLElement>(selector);
  if (!target) return;

  target.classList.add('is-closing');
  const animations = typeof target.getAnimations === 'function' ? target.getAnimations() : [];
  if (animations.length === 0) return;

  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    target.addEventListener('transitionend', done, { once: true });
    window.setTimeout(done, 160);
  });
}

let refreshSeq = 0;

async function refreshState(): Promise<void> {
  const seq = ++refreshSeq;
  try {
    await ensureWindowContext();
    const nextData = await sendExtensionMessage<PopupStatePayload>({
      type: 'GET_POPUP_STATE',
      windowId: hostWindowId,
    });
    if (seq !== refreshSeq) return;
    if (hostWindowId === undefined && nextData.currentWindowId !== WINDOW_ID_NONE) {
      hostWindowId = nextData.currentWindowId;
    }
    hasLiveState = true;
    ui.data = nextData;
    applyLanguage(nextData.settings.language);
    syncDocumentTitle();
    applyTheme(nextData.settings.theme);
    applyDensity(nextData.settings.density);
    pruneKeeperOverrides(nextData, ui.keeperOverrides);
    const validTabIds = new Set(nextData.allTabs.map((tab) => tab.id));
    ui.selectionAnchorId = pruneSelection(ui.selectedTabIds, validTabIds, ui.selectionAnchorId);
    render();
    if (
      canUsePopupCache &&
      (!isSidePanel || !didCacheInSidePanel) &&
      nextData.currentWindowId !== WINDOW_ID_NONE
    ) {
      didCacheInSidePanel = true;
      void saveCachedPopupState(nextData.currentWindowId, nextData);
    }
  } catch (err) {
    if (seq !== refreshSeq) return;
    const message = err instanceof Error ? err.message : t('error.loadTabs');
    toast.show(message, 'error');
  }
}

async function runAction<T>(
  fn: () => Promise<T>,
  onSuccess: (res: T) => void,
  fallbackErrorMsg?: string
): Promise<void> {
  if (ui.busy) return;
  ui.busy = true;
  // Invalidate any in-flight refreshState() started before this action.
  refreshSeq += 1;
  if (ui.data) {
    const effectiveGroups = getEffectiveGroups(ui.data, ui.keeperOverrides);
    renderHeaderActions(shell, ui, ui.data, effectiveGroups, callbacks);
    renderBulkBar(shell, ui, ui.data, effectiveGroups);
  }
  try {
    const res = await fn();
    onSuccess(res);
  } catch (err) {
    const message =
      err instanceof Error && err.message
        ? err.message
        : (fallbackErrorMsg ?? t('error.genericAction'));
    toast.show(message, 'error');
  } finally {
    ui.busy = false;
    await refreshState();
    flushPendingLiveRefresh();
  }
}

async function handleRestoreBatch(batchId: string, recordIds?: string[]): Promise<void> {
  await runAction(
    () =>
      sendExtensionMessage<RestoreClosedTabsResult>({
        type: 'RESTORE_CLOSED_TABS',
        batchId,
        recordIds,
        windowId: hostWindowId,
      }),
    (res) => {
      if (res.restoredCount > 0) {
        toast.show(
          t('toast.restoredTabs', { count: tCount(res.restoredCount, 'tab') }),
          'success',
          2400
        );
      } else {
        toast.show(t('toast.restoreFailed'), 'info', 2200);
      }
    }
  );
}

async function handleDeleteUndoBatch(batchId: string): Promise<void> {
  await runAction(
    () =>
      sendExtensionMessage<null>({
        type: 'DELETE_UNDO_BATCH',
        batchId,
        windowId: hostWindowId,
      }),
    () => {
      toast.show(t('toast.deletedBatch'), 'info', 1800);
    }
  );
}

async function handleClearUndoHistory(): Promise<void> {
  resetClearHistoryConfirmTimer();
  ui.confirmClearHistory = false;
  await runAction(
    () =>
      sendExtensionMessage<null>({
        type: 'CLEAR_UNDO_HISTORY',
        windowId: hostWindowId,
      }),
    () => {
      toast.show(t('toast.clearedHistory'), 'success', 2000);
    }
  );
}

function cancelRenameSession(): void {
  const sessionId = ui.editingSessionId;
  if (sessionId === null) return;
  ui.editingSessionId = null;
  ui.editingSessionDraft = '';
  render();
  shell.contentPanel
    .querySelector<HTMLElement>(
      `[data-saved-action="rename"][data-session-id="${CSS.escape(sessionId)}"]`
    )
    ?.focus({ preventScroll: true });
  flushPendingLiveRefresh();
}

function startRenameWindow(windowId: number): void {
  if (ui.busy) return;
  ui.view = 'all';
  if (ui.query.length > 0) {
    ui.prePaletteQuery = null;
    ui.query = '';
    shell.searchInput.value = '';
    syncSearchDecorations(shell, '');
  }
  ui.collapsedWindowIds.delete(windowId);
  ui.editingSessionId = null;
  ui.editingSessionDraft = '';
  ui.editingWindowId = windowId;
  ui.editingWindowDraft = ui.data?.windowNames?.[windowId] ?? '';
  render();
  const input = shell.contentPanel.querySelector<HTMLInputElement>(
    `[data-rename-window-id="${CSS.escape(String(windowId))}"]`
  );
  if (input) {
    input.focus({ preventScroll: true });
    input.select();
  }
}

let activeSortTriggerSelector: string | null = null;

function setSortTriggersExpanded(activeSelector: string | null): void {
  const buttons = shell.contentPanel.querySelectorAll<HTMLElement>(
    '[data-all-window-sort], [data-all-group-sort]'
  );
  for (const btn of buttons) {
    btn.setAttribute('aria-expanded', 'false');
  }
  if (activeSelector) {
    shell.contentPanel
      .querySelector<HTMLElement>(activeSelector)
      ?.setAttribute('aria-expanded', 'true');
  }
}

function openSortPopover(target: SortTarget, triggerEl: HTMLButtonElement): void {
  if (ui.busy) return;
  activeSortTriggerSelector =
    target.groupId !== undefined
      ? `[data-all-group-sort="${CSS.escape(String(target.groupId))}"]`
      : `[data-all-window-sort="${CSS.escape(String(target.windowId))}"]`;
  setSortTriggersExpanded(activeSortTriggerSelector);
  renderSortPopover(shell.sortPopover, target, {
    onSort: (chosen, sortBy, direction) => {
      void handleSortTabs({
        windowId: chosen.windowId,
        groupId: chosen.groupId,
        sortBy,
        direction,
      });
    },
  });
  try {
    (shell.sortPopover as HTMLElement & { showPopover?: () => void }).showPopover?.();
  } catch {
    // Ignore if popover API is unsupported or already open
  }
  positionSortPopover(triggerEl, shell.sortPopover);
  shell.sortPopover
    .querySelector<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)')
    ?.focus({ preventScroll: true });
}

async function handleSortTabs(params: {
  windowId: number;
  groupId?: number;
  sortBy: TabSortBy;
  direction: TabSortDirection;
}): Promise<void> {
  await runAction(
    () =>
      sendExtensionMessage<SortTabsResult>({
        type: 'SORT_TABS',
        windowId: params.windowId,
        groupId: params.groupId,
        sortBy: params.sortBy,
        direction: params.direction,
      }),
    (res) => {
      if (res.alreadySorted) {
        toast.show(t('toast.alreadySorted'), 'info', 1800);
        return;
      }
      if (res.movedCount > 0) {
        toast.show(t('toast.sortedTabs', { count: tCount(res.movedCount, 'tab') }), 'success', {
          durationMs: 6000,
          action: res.undoId
            ? {
                label: t('common.undo'),
                icon: 'undo',
                onClick: () => {
                  void runAction(
                    () =>
                      sendExtensionMessage<UndoSortTabsResult>({
                        type: 'UNDO_SORT_TABS',
                        undoId: res.undoId!,
                        windowId: params.windowId,
                      }),
                    (undone) => {
                      if (undone.restoredCount > 0) {
                        toast.show(t('toast.undoneSort'), 'success', 2000);
                      } else {
                        toast.show(t('error.undoSort'), 'error', 2400);
                      }
                    },
                    t('error.undoSort')
                  );
                },
              }
            : undefined,
        });
      } else {
        toast.show(t('error.sortTabs'), 'error', 2200);
      }
    },
    t('error.sortTabs')
  );
}

function cancelRenameWindow(): void {
  const windowId = ui.editingWindowId;
  if (windowId === null) return;
  ui.editingWindowId = null;
  ui.editingWindowDraft = '';
  render();
  shell.contentPanel
    .querySelector<HTMLElement>(`[data-all-window-rename="${CSS.escape(String(windowId))}"]`)
    ?.focus({ preventScroll: true });
  flushPendingLiveRefresh();
}

async function handleSetWindowName(
  windowId: number,
  rawName: string,
  options?: { restoreFocus?: boolean; deferNoopRender?: boolean }
): Promise<void> {
  const next = normalizeWindowName(rawName);
  const prev = ui.data?.windowNames?.[windowId] ?? '';
  ui.editingWindowId = null;
  ui.editingWindowDraft = '';

  if (next === prev) {
    if (options?.deferNoopRender) {
      setTimeout(() => {
        if (ui.editingWindowId === null) {
          render();
          flushPendingLiveRefresh();
        }
      }, 0);
      return;
    }
    render();
    if (options?.restoreFocus && ui.view === 'all') {
      shell.contentPanel
        .querySelector<HTMLElement>(`[data-all-window-rename="${CSS.escape(String(windowId))}"]`)
        ?.focus({ preventScroll: true });
    }
    flushPendingLiveRefresh();
    return;
  }

  await runAction(
    () =>
      sendExtensionMessage<SetWindowNameResult>({
        type: 'SET_WINDOW_NAME',
        windowId,
        name: next,
      }),
    (res) => {
      if (res.name) {
        toast.show(t('toast.renamedWindow', { name: res.name }), 'success', 1800);
      } else if (!next) {
        toast.show(t('toast.clearedWindowName'), 'info', 1800);
      } else {
        toast.show(t('error.renameWindow'), 'error', 2200);
      }
    },
    t('error.renameWindow')
  );

  if (options?.restoreFocus && ui.view === 'all') {
    shell.contentPanel
      .querySelector<HTMLElement>(`[data-all-window-rename="${CSS.escape(String(windowId))}"]`)
      ?.focus({ preventScroll: true });
  }
}

async function handleSaveWindowSession(windowId?: number): Promise<void> {
  await runAction(
    () =>
      sendExtensionMessage<SaveSessionResult>({
        type: 'SAVE_WINDOW_SESSION',
        windowId: windowId ?? hostWindowId,
        closeTabs: false,
      }),
    (res) => {
      if (res.session) {
        let message = t('toast.savedSession', { count: tCount(res.session.tabs.length, 'tabNom') });
        if (res.skippedIncognitoCount > 0) {
          message = t('toast.savedSkippedIncognito', {
            base: message,
            count: tCount(res.skippedIncognitoCount, 'tab'),
          });
        }
        if (res.truncatedTabCount && res.truncatedTabCount > 0) {
          message = t('toast.savedTruncatedSuffix', {
            base: message,
            max: MAX_TABS_PER_SESSION,
          });
        }
        toast.show(message, 'success', {
          durationMs: 4500,
          action:
            ui.view !== 'saved'
              ? {
                  label: t('toast.viewSaved'),
                  icon: 'bookmark',
                  restoreFocus: false,
                  onClick: () => switchView('saved', true),
                }
              : undefined,
        });
      } else if (res.limitReachedPinned) {
        toast.show(t('toast.savedLimitPinned', { max: MAX_SAVED_SESSIONS }), 'error', 3600);
      } else if (res.skippedIncognitoCount > 0) {
        toast.show(t('toast.incognitoCannotSave'), 'info', 2800);
      } else {
        toast.show(t('toast.noTabsToSave'), 'info', 2200);
      }
    },
    t('error.saveSession')
  );
}

async function handleReplaceWindowWithSession(windowId?: number): Promise<void> {
  const targetWinId = windowId ?? hostWindowId;
  await runAction(
    () =>
      sendExtensionMessage<SaveSessionResult>({
        type: 'SAVE_WINDOW_SESSION',
        windowId: targetWinId,
        closeWindow: true,
      }),
    (res) => {
      if (res.session) {
        const savedSession = res.session;
        let message: string;
        if (res.closedWindow) {
          message = t('toast.replacedWindowClosed', {
            count: tCount(savedSession.tabs.length, 'tab'),
          });
        } else if (res.replacedWithNewTab) {
          message = t('toast.replacedWindowNewTab', {
            count: tCount(savedSession.tabs.length, 'tab'),
          });
        } else {
          message =
            res.closedCount > 0
              ? t('toast.savedAndClosed', { count: tCount(res.closedCount, 'tab') })
              : t('toast.savedSession', { count: tCount(savedSession.tabs.length, 'tabNom') });
        }
        if (res.truncatedTabCount && res.truncatedTabCount > 0) {
          message = t('toast.savedTruncatedSuffix', {
            base: message,
            max: MAX_TABS_PER_SESSION,
          });
        }
        toast.show(message, 'success', {
          durationMs: 6000,
          action: {
            label: t('common.undo'),
            icon: 'undo',
            onClick: () => {
              void runAction(
                () =>
                  sendExtensionMessage<UndoReplaceWindowSessionResult>({
                    type: 'UNDO_REPLACE_WINDOW_SESSION',
                    sessionId: savedSession.id,
                    closedWindow: Boolean(res.closedWindow),
                    replacedWithNewTab: Boolean(res.replacedWithNewTab),
                    previousWindowName: res.previousWindowName,
                    targetWindowId: targetWinId,
                  }),
                (undone) => {
                  if (undone.restoredCount > 0) {
                    toast.show(
                      t('toast.undoneReplaceWindow', {
                        count: tCount(undone.restoredCount, 'tab'),
                      }),
                      'success',
                      2200
                    );
                  } else {
                    toast.show(t('error.undoReplaceWindow'), 'error', 2600);
                  }
                },
                t('error.undoReplaceWindow')
              );
            },
          },
        });
      } else if (res.limitReachedPinned) {
        toast.show(t('toast.savedLimitPinned', { max: MAX_SAVED_SESSIONS }), 'error', 3600);
      } else if (res.skippedIncognitoCount > 0) {
        toast.show(t('toast.incognitoCannotSave'), 'info', 2800);
      } else {
        toast.show(t('toast.noTabsToSave'), 'info', 2200);
      }
    },
    t('error.replaceWindow')
  );
}

async function handleRestoreSavedSession(
  sessionId: string,
  options?: { tabIds?: string[]; openInNewWindow?: boolean }
): Promise<void> {
  await runAction(
    () =>
      sendExtensionMessage<RestoreSavedSessionResult>({
        type: 'RESTORE_SAVED_SESSION',
        sessionId,
        tabIds: options?.tabIds,
        openInNewWindow: options?.openInNewWindow,
        windowId: hostWindowId,
      }),
    (res) => {
      const skipped = res.skippedOpenCount ?? 0;
      const discarded = res.lazyRestored ? (res.discardedCount ?? 0) : 0;
      if (res.focusedExisting) {
        toast.show(t('toast.switchedToOpenTab'), 'info', 2200);
      } else if (res.restoredCount > 0 && discarded > 0 && skipped > 0) {
        toast.show(
          t('toast.openedSavedTabsLazySkipped', {
            count: tCount(res.restoredCount, 'tab'),
            sleeping: tCount(discarded, 'sleeping'),
            skipped: tCount(skipped, 'alreadyOpen'),
          }),
          'success',
          2800
        );
      } else if (res.restoredCount > 0 && discarded > 0) {
        toast.show(
          t('toast.openedSavedTabsLazy', {
            count: tCount(res.restoredCount, 'tab'),
            sleeping: tCount(discarded, 'sleeping'),
          }),
          'success',
          2600
        );
      } else if (res.restoredCount > 0 && skipped > 0) {
        toast.show(
          t('toast.openedSavedTabsSkipped', {
            count: tCount(res.restoredCount, 'tab'),
            skipped: tCount(skipped, 'alreadyOpen'),
          }),
          'success',
          2600
        );
      } else if (res.allAlreadyOpen && skipped > 0) {
        toast.show(t('toast.allSavedTabsAlreadyOpen', { count: skipped }), 'info', 2400);
      } else if (res.restoredCount > 0) {
        toast.show(
          t('toast.openedSavedTabs', { count: tCount(res.restoredCount, 'tab') }),
          'success',
          2200
        );
      } else {
        toast.show(t('error.openSession'), 'info', 2200);
      }
    },
    t('error.openSession')
  );
}

async function handleTogglePinSavedSession(sessionId: string, pinned: boolean): Promise<void> {
  const shouldRestoreFocus =
    ui.view === 'saved' &&
    ui.savedSubView === 'sessions' &&
    shell.contentPanel.contains(document.activeElement);
  await runAction(
    () =>
      sendExtensionMessage<SavedSession | null>({
        type: 'SET_SAVED_SESSION_PINNED',
        sessionId,
        pinned,
      }),
    (updated) => {
      if (updated) {
        toast.show(
          updated.pinned ? t('toast.pinnedSession') : t('toast.unpinnedSession'),
          'success',
          1800
        );
      } else {
        toast.show(t('error.pinSession'), 'error', 2200);
      }
    },
    t('error.pinSession')
  );
  if (shouldRestoreFocus && ui.view === 'saved' && ui.savedSubView === 'sessions') {
    shell.contentPanel
      .querySelector<HTMLElement>(
        `[data-saved-action="pin"][data-session-id="${CSS.escape(sessionId)}"]`
      )
      ?.focus({ preventScroll: true });
  }
}

async function handleRenameSavedSession(sessionId: string, nextTitle: string): Promise<void> {
  ui.editingSessionId = null;
  ui.editingSessionDraft = '';
  await runAction(
    () =>
      sendExtensionMessage<SavedSession | null>({
        type: 'RENAME_SAVED_SESSION',
        sessionId,
        title: nextTitle,
      }),
    (updated) => {
      if (updated) {
        toast.show(t('toast.renamedSession'), 'success', 1800);
      } else {
        toast.show(t('error.renameSession'), 'error', 2200);
      }
    },
    t('error.renameSession')
  );
  shell.contentPanel
    .querySelector<HTMLElement>(
      `[data-saved-action="rename"][data-session-id="${CSS.escape(sessionId)}"]`
    )
    ?.focus({ preventScroll: true });
}

async function handleDeleteSavedSession(sessionId: string): Promise<void> {
  if (ui.editingSessionId === sessionId) {
    ui.editingSessionId = null;
    ui.editingSessionDraft = '';
  }
  const sessionsBefore = ui.data?.savedSessions ?? [];
  const deletedIdx = sessionsBefore.findIndex((item) => item.id === sessionId);
  const neighborId =
    deletedIdx >= 0
      ? (sessionsBefore[deletedIdx + 1]?.id ?? sessionsBefore[deletedIdx - 1]?.id)
      : undefined;

  await animateRemoval(`[data-saved-session-id="${CSS.escape(sessionId)}"]`);
  await runAction(
    () =>
      sendExtensionMessage<DeleteSavedSessionResult>({
        type: 'DELETE_SAVED_SESSION',
        sessionId,
      }),
    (res) => {
      const deleted = res.deleted;
      toast.show(t('toast.deletedSession'), 'info', {
        durationMs: 6000,
        action: deleted
          ? {
              label: t('common.undo'),
              icon: 'undo',
              onClick: () => {
                void runAction(
                  () =>
                    sendExtensionMessage<SavedSession | null>({
                      type: 'REINSERT_SAVED_SESSION',
                      session: deleted,
                    }),
                  (reinserted) => {
                    toast.show(
                      reinserted ? t('toast.restoredDeletedSession') : t('error.saveSession'),
                      reinserted ? 'success' : 'error',
                      2000
                    );
                  },
                  t('error.saveSession')
                );
              },
            }
          : undefined,
      });
    },
    t('error.deleteSession')
  );

  const nextFocusTarget = neighborId
    ? shell.contentPanel.querySelector<HTMLElement>(
        `[data-saved-action="open"][data-session-id="${CSS.escape(neighborId)}"]`
      )
    : (shell.contentPanel.querySelector<HTMLElement>('.saved-empty__cta') ??
      shell.contentPanel.querySelector<HTMLElement>('[data-saved-action="save-window"]') ??
      shell.searchInput);
  nextFocusTarget?.focus({ preventScroll: true });
}

function formatSnapshotMeta(windows: number, tabs: number): string {
  return t('snapshots.meta', {
    windows: tCount(windows, 'window'),
    tabs: tCount(tabs, 'tabNom'),
  });
}

async function handleCaptureSnapshot(): Promise<void> {
  await runAction(
    () => sendExtensionMessage<CaptureAutoSnapshotResult>({ type: 'CAPTURE_AUTO_SNAPSHOT' }),
    (res) => {
      switch (res.status) {
        case 'saved': {
          const meta = res.snapshot
            ? formatSnapshotMeta(res.snapshot.windowCount, res.snapshot.tabCount)
            : '';
          toast.show(t('toast.snapshotSaved', { meta }), 'success', 2600);
          break;
        }
        case 'refreshed': {
          const meta = res.snapshot
            ? formatSnapshotMeta(res.snapshot.windowCount, res.snapshot.tabCount)
            : '';
          toast.show(t('toast.snapshotRefreshed', { meta }), 'success', 2400);
          break;
        }
        case 'unchanged':
          toast.show(t('toast.snapshotUnchanged'), 'info', 2200);
          break;
        case 'empty':
          toast.show(t('toast.snapshotEmpty'), 'info', 2200);
          break;
        case 'quota_error':
          toast.show(t('toast.snapshotQuotaError'), 'error', 3600);
          break;
        case 'skipped_startup_guard':
          toast.show(t('toast.snapshotStartupGuard'), 'info', 2800);
          break;
        case 'skipped_disabled':
          toast.show(t('toast.snapshotCaptureError'), 'info', 2400);
          break;
      }
    },
    t('toast.snapshotCaptureError')
  );
}

async function handleRestoreSnapshot(
  snapshotId: string,
  options?: {
    windowIndex?: number;
    tabId?: string;
    target?: 'new-window' | 'current-window';
  }
): Promise<void> {
  await runAction(
    () =>
      sendExtensionMessage<RestoreAutoSnapshotResult>({
        type: 'RESTORE_AUTO_SNAPSHOT',
        snapshotId,
        windowIndex: options?.windowIndex,
        tabId: options?.tabId,
        target: options?.target,
        windowId: hostWindowId,
      }),
    (res) => {
      if (res.error) {
        toast.show(t('toast.snapshotRestoreError'), 'error', 2800);
        return;
      }
      if (res.focusedExisting) {
        toast.show(t('toast.snapshotFocusedExisting'), 'info', 2200);
        return;
      }
      const skipped = res.skippedCount;
      const discarded = res.lazyRestored ? res.discardedCount : 0;
      if (res.allAlreadyOpen && skipped > 0) {
        toast.show(t('toast.snapshotAllAlreadyOpen', { count: skipped }), 'info', 2400);
      } else if (res.restoredCount > 0 && discarded > 0 && skipped > 0) {
        toast.show(
          t('toast.snapshotRestoredLazySkipped', {
            count: tCount(res.restoredCount, 'tab'),
            sleeping: tCount(discarded, 'sleeping'),
            skipped: tCount(skipped, 'alreadyOpen'),
          }),
          'success',
          2800
        );
      } else if (res.restoredCount > 0 && discarded > 0) {
        toast.show(
          t('toast.snapshotRestoredLazy', {
            count: tCount(res.restoredCount, 'tab'),
            sleeping: tCount(discarded, 'sleeping'),
          }),
          'success',
          2600
        );
      } else if (res.restoredCount > 0 && skipped > 0) {
        toast.show(
          t('toast.snapshotRestoredSkipped', {
            count: tCount(res.restoredCount, 'tab'),
            skipped: tCount(skipped, 'alreadyOpen'),
          }),
          'success',
          2600
        );
      } else if (res.restoredCount > 0 && res.windowsCreated > 1) {
        toast.show(
          t('toast.snapshotRestoredWindows', {
            count: tCount(res.restoredCount, 'tab'),
            windows: tCount(res.windowsCreated, 'window'),
          }),
          'success',
          2600
        );
      } else if (res.restoredCount > 0) {
        toast.show(
          t('toast.snapshotRestored', { count: tCount(res.restoredCount, 'tab') }),
          'success',
          2200
        );
      } else {
        toast.show(t('toast.snapshotRestoreError'), 'info', 2200);
      }
    },
    t('toast.snapshotRestoreError')
  );
}

async function handleRestoreLatestSnapshot(): Promise<void> {
  const latest = ui.data?.autoSnapshots?.[0];
  if (!latest) {
    toast.show(t('cmd.restoreLatestSnapshot.empty'), 'info', 2200);
    return;
  }
  await handleRestoreSnapshot(latest.id);
}

async function handlePromoteSnapshot(snapshotId: string, windowIndex?: number): Promise<void> {
  await runAction(
    () =>
      sendExtensionMessage<PromoteAutoSnapshotResult>({
        type: 'PROMOTE_AUTO_SNAPSHOT',
        snapshotId,
        windowIndex,
      }),
    (res) => {
      if (res.error) {
        toast.show(t('toast.snapshotPromoteError'), 'error', 2800);
        return;
      }
      if (res.skipped) {
        toast.show(t('toast.snapshotPromotedSkipped'), 'info', 2400);
        return;
      }
      if (res.createdCount > 0) {
        let message = t('toast.snapshotPromoted', {
          sessions: tCount(res.createdCount, 'sessionAcc'),
        });
        if (res.truncatedTabCount > 0) {
          message = t('toast.snapshotPromotedTruncated', {
            base: message,
            count: tCount(res.truncatedTabCount, 'tab'),
          });
        }
        toast.show(message, 'success', {
          durationMs: res.truncatedTabCount > 0 ? 5200 : 4200,
          action: {
            label: t('saved.subview.sessions'),
            icon: 'bookmark',
            restoreFocus: false,
            onClick: () => {
              if (ui.view === 'saved') {
                switchSavedSubView('sessions', true);
              } else {
                ui.savedSubView = 'sessions';
                switchView('saved', true);
              }
            },
          },
        });
      } else if (!res.skipped && res.truncatedTabCount > 0) {
        toast.show(t('toast.importLimitReached', { max: MAX_SAVED_SESSIONS }), 'info', 3000);
      } else {
        toast.show(t('toast.snapshotPromoteError'), 'info', 2200);
      }
    },
    t('toast.snapshotPromoteError')
  );
}

function handleExportSnapshot(snapshot: AutoSnapshot): void {
  const label = `Snapshot ${formatExactDateTime(snapshot.createdAt)}`;
  downloadAutoSnapshotExport({
    snapshot,
    format: 'json',
    label,
    toast,
  });
}

async function handleDeleteSnapshot(snapshotId: string): Promise<void> {
  if (ui.busy) return;
  const snapshotsBefore = ui.data?.autoSnapshots ?? [];
  const deletedIdx = snapshotsBefore.findIndex((item) => item.id === snapshotId);
  const neighborId =
    deletedIdx >= 0
      ? (snapshotsBefore[deletedIdx + 1]?.id ?? snapshotsBefore[deletedIdx - 1]?.id)
      : undefined;

  await animateRemoval(`[data-snapshot-card-id="${CSS.escape(snapshotId)}"]`);
  await runAction(
    () =>
      sendExtensionMessage<DeleteAutoSnapshotResult>({
        type: 'DELETE_AUTO_SNAPSHOT',
        snapshotId,
      }),
    (res) => {
      const deleted = res.deleted;
      toast.show(t('toast.snapshotDeleted'), 'info', {
        durationMs: 6000,
        action: deleted
          ? {
              label: t('common.undo'),
              icon: 'undo',
              onClick: () => {
                void runAction(
                  () =>
                    sendExtensionMessage<AutoSnapshot | null>({
                      type: 'REINSERT_AUTO_SNAPSHOT',
                      snapshot: deleted,
                    }),
                  (reinserted) => {
                    toast.show(
                      reinserted
                        ? t('toast.snapshotRestoredDeleted')
                        : t('toast.snapshotReinsertError'),
                      reinserted ? 'success' : 'error',
                      2000
                    );
                  },
                  t('toast.snapshotReinsertError')
                );
              },
            }
          : undefined,
      });
    },
    t('toast.snapshotDeleteError')
  );

  const neighborBtn = neighborId
    ? shell.contentPanel.querySelector<HTMLElement>(
        `[data-snapshot-action="restore"][data-snapshot-id="${CSS.escape(neighborId)}"]`
      )
    : null;
  const nextFocusTarget =
    neighborBtn ??
    shell.contentPanel.querySelector<HTMLElement>('[data-snapshot-action="enable-auto"]') ??
    shell.contentPanel.querySelector<HTMLElement>('[data-snapshot-action="capture-empty"]') ??
    shell.searchInput;
  nextFocusTarget.focus({ preventScroll: true });
}

async function handleClearAutoSnapshots(): Promise<void> {
  resetClearSnapshotsConfirmTimer();
  ui.confirmClearSnapshots = false;
  await runAction(
    () => sendExtensionMessage<null>({ type: 'CLEAR_AUTO_SNAPSHOTS' }),
    () => {
      ui.expandedSnapshotIds.clear();
      ui.snapshotsExpandInitialized = false;
      toast.show(t('toast.snapshotCleared'), 'success', 2000);
    },
    t('toast.snapshotClearError')
  );
}

async function handleToggleAutoSnapshots(enabled: boolean): Promise<void> {
  await runAction(
    () =>
      sendExtensionMessage<TabEchoSettings>({
        type: 'UPDATE_SETTINGS',
        patch: { autoSnapshot: { enabled } },
      }),
    (updated) => {
      if (ui.data) {
        ui.data.settings = updated;
      }
      toast.show(
        t('toast.autoSnapshotsToggled', {
          state: enabled ? t('common.on') : t('common.off'),
        }),
        enabled ? 'success' : 'info',
        2200
      );
    },
    t('error.saveSettingGeneric')
  );
}

function handleOpenAutoSnapshotSettings(): void {
  const url = chrome.runtime.getURL('options.html#auto-snapshots');
  void chrome.tabs.create({ url });
  if (!isSidePanel) {
    window.close();
  }
}

function handleViewSavedSessions(): void {
  ui.savedSubView = 'sessions';
  if (ui.view === 'saved') {
    resetClearSnapshotsConfirmTimer();
    ui.confirmClearSnapshots = false;
    render();
    flushPendingLiveRefresh();
    return;
  }
  switchView('saved', false);
}

function handleViewSnapshots(): void {
  ui.savedSubView = 'snapshots';
  if (ui.view === 'saved') {
    resetClearSnapshotsConfirmTimer();
    ui.confirmClearSnapshots = false;
    render();
    flushPendingLiveRefresh();
    return;
  }
  switchView('saved', false);
}

function switchSavedSubView(next: SavedSubView, focusTabButton = false): void {
  if (ui.savedSubView === next) {
    if (focusTabButton) {
      shell.contentPanel
        .querySelector<HTMLElement>(`[data-saved-subview="${CSS.escape(next)}"]`)
        ?.focus();
    }
    return;
  }
  ui.savedSubView = next;
  ui.focusedRowIndex = -1;
  ui.editingSessionId = null;
  ui.editingSessionDraft = '';
  ui.editingWindowId = null;
  ui.editingWindowDraft = '';
  resetClearSnapshotsConfirmTimer();
  ui.confirmClearSnapshots = false;
  render();
  if (focusTabButton) {
    shell.contentPanel
      .querySelector<HTMLElement>(`[data-saved-subview="${CSS.escape(next)}"]`)
      ?.focus();
  }
  flushPendingLiveRefresh();
}

function handleExportSessions(format: SessionExportFormat): void {
  void runSavedSessionsExport({
    format,
    mode: 'download',
    toast,
    sessions: ui.data?.savedSessions,
  });
}

function handleImportSessions(): void {
  if (isSidePanel && sessionsFileInput) {
    sessionsFileInput.click();
    return;
  }
  const url = chrome.runtime.getURL('options.html#import-sessions');
  void chrome.tabs.create({ url });
  window.close();
}

function handleExportTabs(scope: TabExportScope, format: TabExportFormat): void {
  if (!ui.data) return;
  const effectiveGroups = getEffectiveGroups(ui.data, ui.keeperOverrides);
  const visibleIds = getVisibleTabIds(ui, effectiveGroups);
  const allowIncognito = isHostWindowIncognito;
  const rawTabs =
    scope === 'selected'
      ? getOrderedSelectedTabs(ui.selectedTabIds, visibleIds, ui.data.allTabs)
      : ui.data.allTabs;
  const tabs = allowIncognito ? rawTabs : rawTabs.filter((tab) => tab.incognito !== true);
  const groups =
    scope === 'duplicates'
      ? allowIncognito
        ? effectiveGroups
        : effectiveGroups
            .map((group) => ({
              ...group,
              tabs: group.tabs.filter((tab) => tab.incognito !== true),
            }))
            .filter((group) => group.tabs.length > 1)
      : undefined;
  const exported = formatTabsExport({
    tabs,
    groups,
    format,
    scope,
  });

  if (exported.count === 0) {
    toast.show(t('toast.noTabsToExport'), 'info', 2000);
    return;
  }

  const prefix =
    scope === 'duplicates' ? 'duplicates' : scope === 'selected' ? 'selected-tabs' : 'tabs';
  const filename = buildExportFilename(prefix, exported.extension);
  const ok = downloadTextFile(filename, exported.content, exported.mimeType);
  toast.show(
    ok
      ? t('toast.exportedTabs', { count: tCount(exported.count, 'tab'), filename })
      : t('error.downloadExport'),
    ok ? 'success' : 'error',
    2600
  );
}

async function handleCloseAll(): Promise<void> {
  if (!ui.data) return;

  const keeperOverrides =
    ui.keeperOverrides.size > 0 ? Object.fromEntries(ui.keeperOverrides) : undefined;

  await runAction(
    () =>
      sendExtensionMessage<CloseDuplicatesResult>({
        type: 'CLOSE_DUPLICATES',
        keeperOverrides,
      }),
    (res) => {
      ui.keeperOverrides.clear();
      if (res.closedCount > 0) {
        toast.show(
          t('toast.closedDuplicates', { count: tCount(res.closedCount, 'duplicate') }),
          'success',
          {
            durationMs: 6000,
            action: res.undoBatchId
              ? {
                  label: t('common.undo'),
                  onClick: () => handleRestoreBatch(res.undoBatchId!),
                }
              : undefined,
          }
        );
      } else {
        toast.show(t('toast.noDuplicatesToClose'), 'info');
      }
    }
  );
}

async function handleCloseGroup(group: DuplicateGroup): Promise<void> {
  if (ui.busy) return;
  const keeperTabId = ui.keeperOverrides.get(group.key);
  await animateRemoval(`[data-group-key="${CSS.escape(group.key)}"]`);

  await runAction(
    () =>
      sendExtensionMessage<CloseDuplicatesResult>({
        type: 'CLOSE_DUPLICATES',
        groupKey: group.key,
        keeperTabId,
      }),
    (res) => {
      ui.keeperOverrides.delete(group.key);
      if (res.closedCount > 0) {
        toast.show(t('toast.closedCopies', { count: tCount(res.closedCount, 'copy') }), 'success', {
          durationMs: 6000,
          action: res.undoBatchId
            ? {
                label: t('common.undo'),
                onClick: () => handleRestoreBatch(res.undoBatchId!),
              }
            : undefined,
        });
      } else {
        toast.show(t('toast.allRemainingProtected'), 'info');
      }
    }
  );
}

async function handleIgnoreGroup(group: DuplicateGroup): Promise<void> {
  if (ui.busy) return;
  await animateRemoval(`[data-group-key="${CSS.escape(group.key)}"]`);

  await runAction(
    () =>
      sendExtensionMessage<IgnoredDuplicateGroupRecord | null>({
        type: 'IGNORE_DUPLICATE_GROUP',
        groupKey: group.key,
        displayUrl: group.displayUrl,
        hostname: group.hostname,
        windowId: hostWindowId,
      }),
    (res) => {
      ui.keeperOverrides.delete(group.key);
      if (!res) {
        toast.show(t('error.genericAction'), 'error');
        return;
      }
      toast.show(t('toast.ignoredGroup'), 'info', {
        durationMs: 6000,
        action: {
          label: t('common.undo'),
          icon: 'undo',
          onClick: () => void handleUnignoreGroup(group.key),
        },
      });
    }
  );
}

async function handleUnignoreGroup(groupKey: string): Promise<void> {
  await runAction(
    () =>
      sendExtensionMessage<boolean>({
        type: 'UNIGNORE_DUPLICATE_GROUP',
        groupKey,
        windowId: hostWindowId,
      }),
    (restored) => {
      toast.show(
        restored
          ? t('toast.ignoredGroupsRestored', { count: tCount(1, 'ignoredGroup') })
          : t('toast.ignoredGroupRestoreFailed'),
        restored ? 'success' : 'info',
        2200
      );
    }
  );
}

async function handleRestoreIgnoredGroups(): Promise<void> {
  const visibleIgnoredCount = ui.data?.ignoredGroups?.length ?? 0;
  await runAction(
    () =>
      sendExtensionMessage<number>({
        type: 'CLEAR_IGNORED_GROUPS',
        windowId: hostWindowId,
      }),
    (count) => {
      if (count > 0) {
        const displayCount = visibleIgnoredCount > 0 ? visibleIgnoredCount : count;
        toast.show(
          t('toast.ignoredGroupsRestored', { count: tCount(displayCount, 'ignoredGroup') }),
          'success',
          2400
        );
      }
    }
  );
}

async function handleCloseDomain(domain: string): Promise<void> {
  await runAction(
    () =>
      sendExtensionMessage<CloseDomainTabsResult>({
        type: 'CLOSE_DOMAIN_TABS',
        domain,
        windowId: hostWindowId,
      }),
    (res) => {
      const label = res.domain || domain;
      if (res.closedCount > 0) {
        const msg =
          res.protectedCount > 0
            ? t('toast.closedDomainProtected', {
                count: tCount(res.closedCount, 'tab'),
                domain: label,
                protected: res.protectedCount,
              })
            : t('toast.closedDomain', {
                count: tCount(res.closedCount, 'tab'),
                domain: label,
              });
        toast.show(msg, 'success', {
          durationMs: 6000,
          action: res.undoBatchId
            ? {
                label: t('common.undo'),
                onClick: () => handleRestoreBatch(res.undoBatchId!),
              }
            : undefined,
        });
      } else if (res.protectedCount > 0) {
        toast.show(
          t('toast.closedDomainNoneProtected', {
            domain: label,
            protected: res.protectedCount,
          }),
          'info'
        );
      } else {
        toast.show(t('toast.closedDomainNone', { domain: label }), 'info');
      }
    }
  );
}

async function handleHighlightGroup(group: DuplicateGroup, currentWindowId: number): Promise<void> {
  const byWindow = new Map<number, number[]>();
  for (const tab of group.tabs) {
    const list = byWindow.get(tab.windowId);
    if (list) list.push(tab.id);
    else byWindow.set(tab.windowId, [tab.id]);
  }

  const targets = Array.from(byWindow.entries()).map(([windowId, tabIds]) => ({
    windowId,
    tabIds,
  }));

  try {
    const res = await sendExtensionMessage<HighlightTabsResult>({
      type: 'HIGHLIGHT_GROUP_TABS',
      targets,
      focusWindowId: currentWindowId,
    });
    const highlighted = tCount(res.highlightedCount, 'tab');
    const message =
      res.windowCount && res.windowCount > 1
        ? t('toast.highlightedMulti', { count: highlighted, windows: res.windowCount })
        : t('toast.highlightedSingle', { count: highlighted });
    toast.show(message, 'info');
  } catch (err) {
    const message = err instanceof Error ? err.message : t('error.highlightTabs');
    toast.show(message, 'error');
  }
}

async function handleSwitchTab(tab: TabSnapshot): Promise<void> {
  try {
    await sendExtensionMessage({
      type: 'SWITCH_TO_TAB',
      tabId: tab.id,
      windowId: tab.windowId,
    });
    if (!isSidePanel) {
      window.close();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : t('error.switchTab');
    toast.show(message, 'error');
  }
}

async function handleSidePanelAction(): Promise<void> {
  if (!isSidePanel) {
    const targetWindowId = hostWindowId ?? ui.data?.currentWindowId;
    if (
      targetWindowId === undefined ||
      targetWindowId === WINDOW_ID_NONE ||
      !chrome.sidePanel?.open
    ) {
      toast.show(t('error.sidePanelUnavailable'), 'error');
      return;
    }
    try {
      // Must be invoked synchronously in the click gesture before any preceding await.
      await chrome.sidePanel.open({ windowId: targetWindowId });
      window.close();
    } catch (err) {
      const message = err instanceof Error ? err.message : t('error.sidePanelOpen');
      toast.show(message, 'error');
    }
    return;
  }

  if (!ui.data) return;
  const nextSurface: OpenSurface =
    ui.data.settings.openSurface === 'sidepanel' ? 'popup' : 'sidepanel';
  try {
    const updated = await sendExtensionMessage<TabEchoSettings>({
      type: 'UPDATE_SETTINGS',
      patch: { openSurface: nextSurface },
    });
    ui.data.settings = updated;
    renderHeaderActions(
      shell,
      ui,
      ui.data,
      getEffectiveGroups(ui.data, ui.keeperOverrides),
      callbacks
    );
    toast.show(
      t('toast.defaultViewChanged', { surface: getOpenSurfaceLabel(nextSurface) }),
      'info',
      2000
    );
  } catch (err) {
    toast.show(err instanceof Error ? err.message : t('error.surfaceChange'), 'error');
  }
}

async function handleCloseTab(tab: TabSnapshot): Promise<void> {
  if (ui.busy) return;
  await animateRemoval(`[data-tab-id="${tab.id}"]`);

  await runAction(
    () => sendExtensionMessage<CloseTabResult>({ type: 'CLOSE_TAB', tabId: tab.id }),
    (res) => {
      if (res.closedCount === 0) {
        toast.show(t('toast.tabAlreadyClosed'), 'info', 2000);
        return;
      }
      toast.show(t('toast.tabClosed'), 'info', {
        durationMs: 6000,
        action: res.undoBatchId
          ? {
              label: t('common.undo'),
              onClick: () => handleRestoreBatch(res.undoBatchId!),
            }
          : undefined,
      });
    }
  );
}

async function handleDiscardTab(tab: TabSnapshot): Promise<void> {
  await runAction(
    () => sendExtensionMessage<DiscardTabsResult>({ type: 'DISCARD_TABS', tabIds: [tab.id] }),
    (res) => {
      if (res.discardedCount > 0) {
        toast.show(t('toast.sleptTab'), 'success', 2000);
      } else if (res.skippedActiveCount > 0) {
        toast.show(t('toast.cannotDiscardActive'), 'info', 2000);
      } else if (res.skippedAlreadyDiscardedCount > 0) {
        toast.show(t('toast.alreadyDiscarded'), 'info', 2000);
      } else {
        toast.show(t('toast.couldNotDiscardTabs'), 'info', 2000);
      }
    }
  );
}

async function handleCopyTabUrl(tab: TabSnapshot): Promise<void> {
  const ok = await copyTextToClipboard(tab.url);
  toast.show(ok ? t('toast.copiedUrl') : t('error.copyClipboard'), ok ? 'success' : 'error', 1800);
}

async function handleGroupByDomain(windowId?: number): Promise<void> {
  await runAction(
    () => sendExtensionMessage<GroupByDomainResult>({ type: 'GROUP_BY_DOMAIN', windowId }),
    (res) => {
      if (res.groupCount > 0) {
        toast.show(
          t('toast.groupsCreated', {
            groups: tCount(res.groupCount, 'groupAcc'),
            tabs: tCount(res.tabCount, 'tabNom'),
          }),
          'success'
        );
      } else {
        toast.show(t('toast.noDomainsForThreshold'), 'info');
      }
    }
  );
}

async function handleUngroupAll(windowId?: number): Promise<void> {
  await runAction(
    () => sendExtensionMessage<UngroupAllResult>({ type: 'UNGROUP_ALL', windowId }),
    (res) => {
      toast.show(
        res.ungroupedCount > 0
          ? t('toast.ungroupedTabs', { count: tCount(res.ungroupedCount, 'tab') })
          : t('toast.noGroupedTabs'),
        res.ungroupedCount > 0 ? 'success' : 'info'
      );
    }
  );
}

async function handleDiscardInactiveTabs(windowId?: number): Promise<void> {
  await runAction(
    () =>
      sendExtensionMessage<DiscardTabsResult>({
        type: 'DISCARD_INACTIVE_TABS',
        windowId: windowId ?? hostWindowId,
      }),
    (res) => {
      if (res.discardedCount > 0) {
        toast.show(
          t('toast.discardedTabs', { count: tCount(res.discardedCount, 'tab') }),
          'success'
        );
      } else if (res.failedCount > 0) {
        toast.show(t('toast.couldNotDiscardTabs'), 'info');
      } else {
        toast.show(t('toast.noInactiveToDiscard'), 'info');
      }
    }
  );
}

function handleOpenStalePreset(days: StaleThresholdDays = DEFAULT_STALE_THRESHOLD_DAYS): void {
  const baseQuery = ui.prePaletteQuery ?? (isCommandQuery(ui.query) ? '' : ui.query);
  const nextQuery = replacePositiveOlderFilter(baseQuery, `older:${days}d`);
  ui.prePaletteQuery = null;
  ui.view = 'all';
  ui.query = nextQuery;
  shell.searchInput.value = nextQuery;
  ui.focusedRowIndex = -1;
  ui.editingSessionId = null;
  ui.editingSessionDraft = '';
  ui.editingWindowId = null;
  ui.editingWindowDraft = '';
  resetClearHistoryConfirmTimer();
  ui.confirmClearHistory = false;
  resetClearSnapshotsConfirmTimer();
  ui.confirmClearSnapshots = false;
  render();
  flushPendingLiveRefresh();
}

async function handleSleepStaleTabs(tabIds: number[]): Promise<void> {
  if (tabIds.length === 0) return;
  await runAction(
    () => sendExtensionMessage<DiscardTabsResult>({ type: 'DISCARD_TABS', tabIds }),
    (res) => {
      if (res.discardedCount > 0) {
        if (res.failedCount === 0) {
          for (const id of tabIds) ui.selectedTabIds.delete(id);
        }
        const base = t('toast.discardedTabs', { count: tCount(res.discardedCount, 'tab') });
        const message =
          res.skippedActiveCount > 0
            ? t('toast.skippedActiveSuffix', {
                base,
                count: tCount(res.skippedActiveCount, 'activeSkipped'),
              })
            : base;
        toast.show(message, 'success');
      } else if (res.skippedAlreadyDiscardedCount > 0 && res.failedCount === 0) {
        toast.show(t('toast.alreadyDiscarded'), 'info');
      } else {
        toast.show(t('toast.couldNotDiscardTabs'), 'info');
      }
    }
  );
}

async function handleSaveAndCloseStaleTabs(
  tabIds: number[],
  thresholdDays: StaleThresholdDays,
  customTitle?: string
): Promise<void> {
  if (tabIds.length === 0) return;
  const title = customTitle ?? t('stale.sessionTitle', { days: thresholdDays });
  await runAction(
    () =>
      sendExtensionMessage<SaveSessionResult>({
        type: 'SAVE_AND_CLOSE_TABS',
        tabIds,
        title,
        closeTabs: true,
      }),
    (res) => {
      if (res.session) {
        for (const id of tabIds) ui.selectedTabIds.delete(id);
        let message =
          res.closedCount > 0
            ? t('toast.savedAndClosed', { count: tCount(res.closedCount, 'tab') })
            : t('toast.savedSession', { count: tCount(res.session.tabs.length, 'tabNom') });
        if (res.skippedIncognitoCount > 0) {
          message = t('toast.savedSkippedIncognito', {
            base: message,
            count: tCount(res.skippedIncognitoCount, 'tab'),
          });
        }
        if (res.truncatedTabCount && res.truncatedTabCount > 0) {
          message = t('toast.savedTruncatedSuffix', {
            base: message,
            max: MAX_TABS_PER_SESSION,
          });
        }
        toast.show(message, 'success', {
          durationMs: 5000,
          action: {
            label: t('toast.viewSaved'),
            icon: 'bookmark',
            restoreFocus: false,
            onClick: () => switchView('saved', true),
          },
        });
      } else if (res.limitReachedPinned) {
        toast.show(t('toast.savedLimitPinned', { max: MAX_SAVED_SESSIONS }), 'error', 3600);
      } else if (res.skippedIncognitoCount > 0) {
        toast.show(t('toast.incognitoCannotSave'), 'info', 2800);
      } else {
        toast.show(t('toast.noTabsToSave'), 'info', 2200);
      }
    },
    t('error.saveSession')
  );
}

async function handleCloseStaleTabs(tabIds: number[]): Promise<void> {
  if (tabIds.length === 0) return;
  await runAction(
    () => sendExtensionMessage<CloseTabsResult>({ type: 'CLOSE_TABS', tabIds }),
    (res) => {
      for (const id of tabIds) ui.selectedTabIds.delete(id);
      if (res.closedCount > 0) {
        toast.show(t('stale.closedToast', { count: tCount(res.closedCount, 'tab') }), 'success', {
          durationMs: 6000,
          action: res.undoBatchId
            ? {
                label: t('common.undo'),
                onClick: () => handleRestoreBatch(res.undoBatchId!),
              }
            : undefined,
        });
      } else {
        toast.show(t('toast.noSelectedToClose'), 'info');
      }
    }
  );
}

async function handleToggleAutoDedup(enabled: boolean): Promise<void> {
  shell.autoDedupToggle.setChecked(enabled);
  try {
    const updated = await sendExtensionMessage<TabEchoSettings>({
      type: 'UPDATE_SETTINGS',
      patch: { autoDedup: { enabled } },
    });
    if (ui.data) {
      ui.data.settings = updated;
    }
    toast.show(
      enabled ? t('toast.autoDedupEnabled') : t('toast.autoDedupDisabled'),
      enabled ? 'success' : 'info',
      2000
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : t('error.saveSettingGeneric');
    toast.show(message, 'error');
    shell.autoDedupToggle.setChecked(!enabled);
  }
}

let skipOpenToggleSeq = 0;

async function handleToggleSkipAlreadyOpen(enabled: boolean): Promise<void> {
  const seq = ++skipOpenToggleSeq;
  refreshSeq += 1;
  if (ui.data) {
    ui.data.settings.skipAlreadyOpenOnRestore = enabled;
  }
  const syncDomToggle = (checked: boolean) => {
    const input = shell.contentPanel.querySelector<HTMLInputElement>('#saved-skip-open-toggle');
    if (input) {
      input.checked = checked;
    }
  };
  syncDomToggle(enabled);
  try {
    const updated = await sendExtensionMessage<TabEchoSettings>({
      type: 'UPDATE_SETTINGS',
      patch: { skipAlreadyOpenOnRestore: enabled },
    });
    if (seq !== skipOpenToggleSeq) return;
    if (ui.data) {
      ui.data.settings = updated;
    }
    syncDomToggle(updated.skipAlreadyOpenOnRestore);
    toast.show(
      enabled ? t('toast.skipOpenEnabled') : t('toast.skipOpenDisabled'),
      enabled ? 'success' : 'info',
      2000
    );
  } catch (err) {
    if (seq !== skipOpenToggleSeq) return;
    if (ui.data) {
      ui.data.settings.skipAlreadyOpenOnRestore = !enabled;
    }
    syncDomToggle(!enabled);
    const message = err instanceof Error ? err.message : t('error.saveSettingGeneric');
    toast.show(message, 'error');
  }
}

let lazyRestoreToggleSeq = 0;

async function handleToggleLazyRestore(enabled: boolean): Promise<void> {
  const seq = ++lazyRestoreToggleSeq;
  refreshSeq += 1;
  if (ui.data) {
    ui.data.settings.lazyRestoreOnLargeSessions = enabled;
  }
  const syncDomToggle = (checked: boolean) => {
    const input = shell.contentPanel.querySelector<HTMLInputElement>('#saved-lazy-restore-toggle');
    if (input) {
      input.checked = checked;
    }
  };
  syncDomToggle(enabled);
  try {
    const updated = await sendExtensionMessage<TabEchoSettings>({
      type: 'UPDATE_SETTINGS',
      patch: { lazyRestoreOnLargeSessions: enabled },
    });
    if (seq !== lazyRestoreToggleSeq) return;
    if (ui.data) {
      ui.data.settings = updated;
    }
    syncDomToggle(updated.lazyRestoreOnLargeSessions);
    toast.show(
      enabled
        ? t('saved.lazy.enabled', { threshold: DEFAULT_LAZY_RESTORE_THRESHOLD })
        : t('saved.lazy.disabled'),
      enabled ? 'success' : 'info',
      2000
    );
  } catch (err) {
    if (seq !== lazyRestoreToggleSeq) return;
    if (ui.data) {
      ui.data.settings.lazyRestoreOnLargeSessions = !enabled;
    }
    syncDomToggle(!enabled);
    const message = err instanceof Error ? err.message : t('error.saveSettingGeneric');
    toast.show(message, 'error');
  }
}

function clearSearch(focusInput = true, shouldRender = true, preservePrePalette = false): void {
  if (!preservePrePalette && isCommandQuery(ui.query) && ui.prePaletteQuery !== null) {
    const restored = ui.prePaletteQuery;
    ui.prePaletteQuery = null;
    ui.query = restored;
    shell.searchInput.value = restored;
    ui.focusedRowIndex = -1;
    ui.renderedCommands = [];
    const parsed = parseSearchQuery(restored);
    syncSearchDecorations(shell, restored, parsed);
    if (shouldRender && ui.data) {
      renderContent(
        shell,
        ui,
        ui.data,
        getEffectiveGroups(ui.data, ui.keeperOverrides),
        callbacks,
        parsed
      );
    }
    if (focusInput) {
      shell.searchInput.focus();
      const len = shell.searchInput.value.length;
      shell.searchInput.setSelectionRange(len, len);
    }
    return;
  }

  if (!preservePrePalette) {
    ui.prePaletteQuery = null;
  }
  shell.searchInput.value = '';
  ui.query = '';
  ui.focusedRowIndex = -1;
  ui.renderedCommands = [];
  syncSearchDecorations(shell, '');
  if (shouldRender && ui.data) {
    renderContent(shell, ui, ui.data, getEffectiveGroups(ui.data, ui.keeperOverrides), callbacks);
  }
  if (focusInput) {
    shell.searchInput.focus();
  }
}

async function handleHighlightActiveDuplicates(): Promise<void> {
  if (!ui.data || ui.data.activeTabId === null) {
    toast.show(t('toast.activeNoDuplicates'), 'info');
    return;
  }
  const effectiveGroups = getEffectiveGroups(ui.data, ui.keeperOverrides);
  const group = effectiveGroups.find((item) =>
    item.tabs.some((tab) => tab.id === ui.data!.activeTabId)
  );
  if (!group) {
    toast.show(t('toast.activeNoDuplicates'), 'info');
    return;
  }
  await handleHighlightGroup(group, ui.data.currentWindowId);
}

async function handleSetLanguage(language: LanguageMode): Promise<void> {
  const previous = ui.data?.settings.language;
  if (previous === language) return;
  applyLanguage(language);
  syncDocumentTitle();
  if (ui.data) ui.data.settings.language = language;
  render();
  try {
    const updated = await sendExtensionMessage<TabEchoSettings>({
      type: 'UPDATE_SETTINGS',
      patch: { language },
    });
    if (ui.data) {
      ui.data.settings = updated;
    }
    toast.show(
      t('toast.languageChanged', { language: getLanguageModeLabel(language) }),
      'info',
      1800
    );
  } catch (err) {
    if (previous) {
      applyLanguage(previous);
      syncDocumentTitle();
      if (ui.data) ui.data.settings.language = previous;
      render();
    }
    toast.show(err instanceof Error ? err.message : t('error.languageChange'), 'error');
  }
}

async function handleSetTheme(theme: ThemeMode): Promise<void> {
  const previous = ui.data?.settings.theme;
  if (previous === theme) return;
  applyTheme(theme);
  if (ui.data) ui.data.settings.theme = theme;
  try {
    const updated = await sendExtensionMessage<TabEchoSettings>({
      type: 'UPDATE_SETTINGS',
      patch: { theme },
    });
    if (ui.data) {
      ui.data.settings = updated;
    }
    toast.show(t('toast.themeChanged', { theme: getThemeModeLabel(theme) }), 'info', 1800);
  } catch (err) {
    if (previous) {
      applyTheme(previous);
      if (ui.data) ui.data.settings.theme = previous;
    }
    toast.show(err instanceof Error ? err.message : t('error.themeChange'), 'error');
  }
}

async function handleSetDensity(density: DensityMode): Promise<void> {
  const previous = ui.data?.settings.density;
  if (previous === density) return;
  applyDensity(density);
  if (ui.data) ui.data.settings.density = density;
  try {
    const updated = await sendExtensionMessage<TabEchoSettings>({
      type: 'UPDATE_SETTINGS',
      patch: { density },
    });
    if (ui.data) {
      ui.data.settings = updated;
    }
    toast.show(t('toast.densityChanged', { density: getDensityModeLabel(density) }), 'info', 1800);
  } catch (err) {
    if (previous) {
      applyDensity(previous);
      if (ui.data) ui.data.settings.density = previous;
    }
    toast.show(err instanceof Error ? err.message : t('error.densityChange'), 'error');
  }
}

function applySearchFilter(filterToken: string): void {
  const baseQuery = ui.prePaletteQuery ?? (isCommandQuery(ui.query) ? '' : ui.query);
  const nextQuery = appendFilterToken(baseQuery, filterToken);
  ui.prePaletteQuery = null;
  ui.query = nextQuery;
  shell.searchInput.value = nextQuery;
  ui.focusedRowIndex = -1;
  ui.editingSessionId = null;
  ui.editingSessionDraft = '';
  ui.editingWindowId = null;
  ui.editingWindowDraft = '';
  resetClearHistoryConfirmTimer();
  ui.confirmClearHistory = false;
  resetClearSnapshotsConfirmTimer();
  ui.confirmClearSnapshots = false;
  render();
  flushPendingLiveRefresh();
}

function handleToggleFilterToken(token: string): void {
  const parsedBefore = parseSearchQuery(ui.query);
  const existingExact = findMatchingFilter(parsedBefore.filters, token);
  const nextQuery =
    !existingExact && /^older:\d+d$/i.test(token)
      ? replacePositiveOlderFilter(ui.query, token)
      : toggleFilterToken(ui.query, token).query;
  ui.prePaletteQuery = null;
  ui.query = nextQuery;
  shell.searchInput.value = nextQuery;
  ui.focusedRowIndex = -1;
  if (ui.confirmClearSnapshots) {
    resetClearSnapshotsConfirmTimer();
    ui.confirmClearSnapshots = false;
  }
  const parsed = parseSearchQuery(nextQuery);
  syncSearchDecorations(shell, nextQuery, parsed);
  if (ui.data) {
    renderContent(
      shell,
      ui,
      ui.data,
      getEffectiveGroups(ui.data, ui.keeperOverrides),
      callbacks,
      parsed
    );
  }
}

function handleClearAllFilters(): void {
  const nextQuery = removeAllFilterTokens(ui.query);
  ui.prePaletteQuery = null;
  ui.query = nextQuery;
  shell.searchInput.value = nextQuery;
  ui.focusedRowIndex = -1;
  const parsed = parseSearchQuery(nextQuery);
  syncSearchDecorations(shell, nextQuery, parsed);
  if (ui.data) {
    renderContent(
      shell,
      ui,
      ui.data,
      getEffectiveGroups(ui.data, ui.keeperOverrides),
      callbacks,
      parsed
    );
  }
}

function handleRemoveFilter(filter: SearchFilterToken, index: number, viaKeyboard: boolean): void {
  const nextQuery = removeFilterToken(ui.query, filter);
  ui.prePaletteQuery = null;
  ui.query = nextQuery;
  shell.searchInput.value = nextQuery;
  ui.focusedRowIndex = -1;
  const parsed = parseSearchQuery(nextQuery);
  syncSearchDecorations(shell, ui.query, parsed);
  if (ui.data) {
    renderContent(
      shell,
      ui,
      ui.data,
      getEffectiveGroups(ui.data, ui.keeperOverrides),
      callbacks,
      parsed
    );
  }
  if (viaKeyboard) {
    const remaining =
      shell.searchFilterChips.querySelectorAll<HTMLButtonElement>('.search-filter-chip');
    if (remaining.length > 0) {
      remaining[Math.min(index, remaining.length - 1)]?.focus({ preventScroll: true });
      return;
    }
  }
  shell.searchInput.focus();
  const len = shell.searchInput.value.length;
  shell.searchInput.setSelectionRange(len, len);
}

function handleExecuteCommand(command: CommandItem): void {
  if (command.disabled) {
    toast.show(command.disabledReason ?? t('toast.commandUnavailable'), 'info', 2200);
    shell.searchInput.focus();
    return;
  }

  const closesPopup =
    (command.id === 'side-panel-action' || command.id === 'import-sessions') && !isSidePanel;
  const prevRenderCount = renderCount;

  // Clear command mode synchronously BEFORE invoking command.run() so view switches
  // render once and user gestures such as chrome.sidePanel.open() remain valid.
  clearSearch(false, false, true);

  try {
    command.run();
  } finally {
    ui.prePaletteQuery = null;
  }

  if (!closesPopup) {
    if (renderCount === prevRenderCount && ui.data) {
      renderContent(shell, ui, ui.data, getEffectiveGroups(ui.data, ui.keeperOverrides), callbacks);
    }
    if (ui.editingWindowId === null && ui.editingSessionId === null) {
      shell.searchInput.focus();
      const len = shell.searchInput.value.length;
      if (len > 0) {
        shell.searchInput.setSelectionRange(len, len);
      }
    }
  }
}

function openCommandPalette(): void {
  ui.editingWindowId = null;
  ui.editingWindowDraft = '';
  ui.editingSessionId = null;
  ui.editingSessionDraft = '';
  if (!isCommandQuery(ui.query)) {
    ui.prePaletteQuery = ui.query.length > 0 ? ui.query : null;
    shell.searchInput.value = '>';
    ui.query = '>';
    ui.focusedRowIndex = -1;
    syncSearchDecorations(shell, ui.query);
    if (ui.data) {
      renderContent(shell, ui, ui.data, getEffectiveGroups(ui.data, ui.keeperOverrides), callbacks);
    }
  }
  shell.searchInput.focus();
  const len = shell.searchInput.value.length;
  shell.searchInput.setSelectionRange(len, len);
}

async function handleSetScope(next: DedupScope): Promise<void> {
  if (!ui.data || ui.busy) return;
  const previous = ui.data.settings.scope;
  if (next === previous) return;
  try {
    await sendExtensionMessage<TabEchoSettings>({
      type: 'UPDATE_SETTINGS',
      patch: { scope: next },
    });
    await refreshState();
    toast.show(t('toast.scopeChanged', { scope: getScopeLabel(next) }), 'info', 1800);
  } catch (err) {
    shell.scopeSelect.value = previous;
    toast.show(err instanceof Error ? err.message : t('error.scopeChange'), 'error');
  }
}

function switchView(next: ActiveView, focusTabButton = false): void {
  const focusTarget =
    next === 'duplicates'
      ? shell.dupTabBtn
      : next === 'all'
        ? shell.allTabBtn
        : next === 'saved'
          ? shell.savedTabBtn
          : shell.historyTabBtn;
  if (ui.view === next) {
    if (focusTabButton) {
      focusTarget.focus();
    }
    return;
  }
  ui.view = next;
  ui.focusedRowIndex = -1;
  ui.editingSessionId = null;
  ui.editingSessionDraft = '';
  ui.editingWindowId = null;
  ui.editingWindowDraft = '';
  resetClearHistoryConfirmTimer();
  ui.confirmClearHistory = false;
  resetClearSnapshotsConfirmTimer();
  ui.confirmClearSnapshots = false;
  runViewTransition(() => {
    render();
    if (focusTabButton) {
      focusTarget.focus();
    }
  });
  flushPendingLiveRefresh();
}

shell.dupTabBtn.addEventListener('click', () => switchView('duplicates'));
shell.allTabBtn.addEventListener('click', () => switchView('all'));
shell.savedTabBtn.addEventListener('click', () => switchView('saved'));
shell.historyTabBtn.addEventListener('click', () => switchView('history'));
shell.scopeSelect.addEventListener('change', () => {
  void handleSetScope(shell.scopeSelect.value as DedupScope);
});

shell.searchInput.addEventListener('input', () => {
  ui.query = shell.searchInput.value;
  if (!isCommandQuery(ui.query)) {
    ui.prePaletteQuery = null;
  }
  ui.focusedRowIndex = -1;
  ui.editingSessionId = null;
  ui.editingSessionDraft = '';
  ui.editingWindowId = null;
  ui.editingWindowDraft = '';
  if (ui.confirmClearHistory) {
    resetClearHistoryConfirmTimer();
    ui.confirmClearHistory = false;
  }
  if (ui.confirmClearSnapshots) {
    resetClearSnapshotsConfirmTimer();
    ui.confirmClearSnapshots = false;
  }
  const parsed = isCommandQuery(ui.query) ? undefined : parseSearchQuery(ui.query);
  syncSearchDecorations(shell, ui.query, parsed);
  if (ui.data) {
    renderContent(
      shell,
      ui,
      ui.data,
      getEffectiveGroups(ui.data, ui.keeperOverrides),
      callbacks,
      parsed
    );
  }
});

shell.searchClearBtn.addEventListener('click', () => {
  clearSearch(true, true);
});

shell.filterPopover.addEventListener('toggle', (event) => {
  const isOpen = (event as ToggleEvent).newState === 'open';
  shell.filterBtn.setAttribute('aria-expanded', String(isOpen));
  if (isOpen) {
    syncFilterPopover();
    positionFilterPopoverFallback(shell.filterBtn, shell.filterPopover);
  }
});

shell.movePopover.addEventListener('toggle', (event) => {
  const isOpen = (event as ToggleEvent).newState === 'open';
  if (isOpen && (ui.busy || ui.selectedTabIds.size === 0)) {
    try {
      (shell.movePopover as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
    } catch {
      // Ignore if popover API is unsupported
    }
    shell.bulkBar.moveBtn.setAttribute('aria-expanded', 'false');
    return;
  }
  shell.bulkBar.moveBtn.setAttribute('aria-expanded', String(isOpen));
  if (isOpen) {
    syncMovePopover();
    positionMovePopoverFallback(shell.bulkBar.moveBtn, shell.movePopover);
    shell.movePopover
      .querySelector<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)')
      ?.focus({ preventScroll: true });
  }
});

shell.sortPopover.addEventListener('toggle', (event) => {
  const isOpen = (event as ToggleEvent).newState === 'open';
  if (isOpen) {
    setSortTriggersExpanded(activeSortTriggerSelector);
    return;
  }
  const selector = activeSortTriggerSelector;
  setSortTriggersExpanded(null);
  activeSortTriggerSelector = null;
  if (!selector || ui.busy) return;
  const active = document.activeElement;
  const focusLost =
    active === null || active === document.body || shell.sortPopover.contains(active);
  if (focusLost && ui.view === 'all') {
    shell.contentPanel.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }
});

bindKeyboardShortcuts({
  shell,
  ui,
  onSwitchView: switchView,
  onSwitchTab: (tab) => void handleSwitchTab(tab),
  onCloseTab: (tab) => void handleCloseTab(tab),
  onToggleSelect: bulkActions.onToggleSelect,
  onToggleSelectAllVisible: bulkActions.onToggleSelectAllVisible,
  onClearSelection: bulkActions.onClearSelection,
  onCloseSelected: bulkActions.onCloseSelected,
  onExecuteCommand: (command) => handleExecuteCommand(command),
  onOpenCommandPalette: openCommandPalette,
  onClearSearch: (focusInput) => clearSearch(focusInput ?? true, true),
  onCancelClearHistory: () => cancelClearHistoryConfirm(true),
  onCancelClearSnapshots: () => cancelClearSnapshotsConfirm(true),
  onCancelRenameSession: () => cancelRenameSession(),
  onCancelRenameWindow: () => cancelRenameWindow(),
});

subscribeExternalLanguageChanges((language) => {
  applyLanguage(language, false);
  syncDocumentTitle();
  if (ui.data) {
    ui.data.settings.language = language;
    render();
  }
});

subscribeExternalThemeChanges((theme) => {
  applyTheme(theme, false);
  if (ui.data) {
    ui.data.settings.theme = theme;
  }
});

subscribeExternalDensityChanges((density) => {
  applyDensity(density, false);
  if (ui.data) {
    ui.data.settings.density = density;
  }
});

let liveRefreshTimer: number | undefined;
let pendingLiveRefresh = false;

function flushPendingLiveRefresh(): void {
  if (!pendingLiveRefresh || ui.busy || ui.editingSessionId !== null || ui.editingWindowId !== null)
    return;
  pendingLiveRefresh = false;
  void refreshState();
}

function scheduleLiveRefresh(): void {
  if (liveRefreshTimer !== undefined) {
    window.clearTimeout(liveRefreshTimer);
  }
  liveRefreshTimer = window.setTimeout(() => {
    liveRefreshTimer = undefined;
    if (ui.busy || ui.editingSessionId !== null || ui.editingWindowId !== null) {
      pendingLiveRefresh = true;
      return;
    }
    void refreshState();
  }, 80);
}

if (chrome.tabs) {
  chrome.tabs.onCreated.addListener(scheduleLiveRefresh);
  chrome.tabs.onRemoved.addListener(scheduleLiveRefresh);
  chrome.tabs.onReplaced?.addListener((addedTabId, removedTabId) => {
    remapKeeperOverrides(ui.keeperOverrides, removedTabId, addedTabId);
    scheduleLiveRefresh();
  });
  chrome.tabs.onActivated.addListener(scheduleLiveRefresh);
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
    if (
      changeInfo.url !== undefined ||
      changeInfo.title !== undefined ||
      changeInfo.favIconUrl !== undefined ||
      changeInfo.pinned !== undefined ||
      changeInfo.audible !== undefined ||
      changeInfo.discarded !== undefined ||
      changeInfo.frozen !== undefined ||
      changeInfo.groupId !== undefined ||
      changeInfo.splitViewId !== undefined ||
      changeInfo.status === 'complete'
    ) {
      scheduleLiveRefresh();
    }
  });
  chrome.tabs.onMoved.addListener(scheduleLiveRefresh);
  chrome.tabs.onAttached.addListener(scheduleLiveRefresh);
  chrome.tabs.onDetached.addListener(scheduleLiveRefresh);
}

if (chrome.tabGroups) {
  chrome.tabGroups.onCreated?.addListener(scheduleLiveRefresh);
  chrome.tabGroups.onUpdated?.addListener(scheduleLiveRefresh);
  chrome.tabGroups.onRemoved?.addListener(scheduleLiveRefresh);
}

if (chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (
      areaName === 'sync' ||
      (areaName === 'session' &&
        (changes[SESSION_UNDO_KEY] ||
          changes[SESSION_IGNORED_GROUPS_KEY] ||
          changes[SESSION_WINDOW_NAMES_KEY])) ||
      (areaName === 'local' &&
        (changes[LOCAL_SAVED_SESSIONS_KEY] || changes[LOCAL_AUTO_SNAPSHOTS_KEY]))
    ) {
      scheduleLiveRefresh();
    }
  });
}

window.addEventListener('pagehide', () => {
  resetClearHistoryConfirmTimer();
  resetClearSnapshotsConfirmTimer();
});

async function bootstrap(): Promise<void> {
  await ensureWindowContext();
  const refreshPromise = refreshState();
  if (canUsePopupCache && hostWindowId !== undefined) {
    const cached = await loadCachedPopupState(hostWindowId);
    if (cached && !hasLiveState && ui.data === null) {
      try {
        ui.data = cached;
        // Keep theme/density initialized synchronously by theme-init.js/localStorage
        // so stale cache never flashes or overwrites settings changed in Options.
        render();
      } catch {
        ui.data = null;
      }
    }
  }
  await refreshPromise;
}

void bootstrap();
