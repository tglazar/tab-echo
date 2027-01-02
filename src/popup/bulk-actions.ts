import { t, tCount } from '../shared/i18n';
import {
  formatSelectedTabs,
  getOrderedSelectedTabs,
  getSelectionSummary,
  toggleSelectAllVisible,
  toggleTabSelection,
} from '../shared/selection';
import {
  MAX_SAVED_SESSIONS,
  MAX_TABS_PER_SESSION,
  type CloseTabsResult,
  type DiscardTabsResult,
  type GroupTabsResult,
  type MoveTabsToGroupResult,
  type MoveTabsToWindowResult,
  type SaveSessionResult,
  type SetTabsPinnedResult,
  type TabSnapshot,
} from '../shared/types';
import { copyTextToClipboard } from '../ui/clipboard';
import type { ToastController } from '../ui/components/toast';
import { sendExtensionMessage } from '../ui/messaging';
import { getEffectiveGroups, getVisibleTabIds, type UiState } from './state';
import { syncSelectionInDom, type PopupShell } from './views';

export interface BulkActionHandlers {
  onToggleSelect: (tab: TabSnapshot, rangeSelect: boolean) => void;
  onToggleSelectAllVisible: () => void;
  onClearSelection: () => void;
  onCloseSelected: () => void;
  onSaveAndCloseSelected: () => void;
  onDiscardSelected: () => void;
  onGroupSelected: () => void;
  onMoveSelectedToNewWindow: () => void;
  onMoveSelectedToWindow: (targetWindowId: number, windowLabel: string) => void;
  onMoveSelectedToGroup: (groupId: number, groupTitle: string) => void;
  onTogglePinSelected: () => void;
  onCopySelectedUrls: () => void;
  onCopySelectedMarkdown: () => void;
}

export interface BulkActionDeps {
  ui: UiState;
  getShell: () => PopupShell;
  toast: ToastController;
  runAction: <T>(
    fn: () => Promise<T>,
    onSuccess: (res: T) => void,
    fallbackErrorMsg?: string
  ) => Promise<void>;
  onRestoreBatch: (batchId: string) => Promise<void>;
  onViewSaved: () => void;
}

export function createBulkActionHandlers(deps: BulkActionDeps): BulkActionHandlers {
  const { ui, getShell, toast, runAction, onRestoreBatch, onViewSaved } = deps;

  const toggleSelect = (tab: TabSnapshot, rangeSelect: boolean): void => {
    if (!ui.data || ui.busy) return;
    const effectiveGroups = getEffectiveGroups(ui.data, ui.keeperOverrides);
    const visibleIds = getVisibleTabIds(ui, effectiveGroups);
    const next = toggleTabSelection(
      ui.selectedTabIds,
      visibleIds,
      tab.id,
      ui.selectionAnchorId,
      rangeSelect
    );
    ui.selectedTabIds = next.selectedIds;
    ui.selectionAnchorId = next.anchorTabId;
    syncSelectionInDom(getShell(), ui, ui.data, effectiveGroups, visibleIds);
  };

  const handleToggleSelectAllVisible = (): void => {
    if (!ui.data || ui.busy) return;
    const effectiveGroups = getEffectiveGroups(ui.data, ui.keeperOverrides);
    const visibleIds = getVisibleTabIds(ui, effectiveGroups);
    ui.selectedTabIds = toggleSelectAllVisible(ui.selectedTabIds, visibleIds);
    syncSelectionInDom(getShell(), ui, ui.data, effectiveGroups, visibleIds);
  };

  const clearSelection = (): void => {
    if (!ui.data || ui.busy) return;
    ui.selectedTabIds.clear();
    ui.selectionAnchorId = null;
    const effectiveGroups = getEffectiveGroups(ui.data, ui.keeperOverrides);
    syncSelectionInDom(getShell(), ui, ui.data, effectiveGroups);
  };

  const closeSelected = async (): Promise<void> => {
    if (!ui.data || ui.selectedTabIds.size === 0) return;
    const tabIds = Array.from(ui.selectedTabIds);

    await runAction(
      () => sendExtensionMessage<CloseTabsResult>({ type: 'CLOSE_TABS', tabIds }),
      (res) => {
        ui.selectedTabIds.clear();
        ui.selectionAnchorId = null;
        if (res.closedCount > 0) {
          toast.show(
            t('toast.closedSelected', { count: tCount(res.closedCount, 'tab') }),
            'success',
            {
              durationMs: 6000,
              action: res.undoBatchId
                ? {
                    label: t('common.undo'),
                    onClick: () => onRestoreBatch(res.undoBatchId!),
                  }
                : undefined,
            }
          );
        } else {
          toast.show(t('toast.noSelectedToClose'), 'info');
        }
      }
    );
  };

  const saveAndCloseSelected = async (): Promise<void> => {
    if (!ui.data || ui.selectedTabIds.size === 0) return;
    const tabIds = Array.from(ui.selectedTabIds);

    await runAction(
      () =>
        sendExtensionMessage<SaveSessionResult>({
          type: 'SAVE_AND_CLOSE_TABS',
          tabIds,
          closeTabs: true,
        }),
      (res) => {
        if (res.session) {
          ui.selectedTabIds.clear();
          ui.selectionAnchorId = null;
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
              onClick: onViewSaved,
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
  };

  const discardSelected = async (): Promise<void> => {
    if (!ui.data || ui.selectedTabIds.size === 0) return;
    const tabIds = Array.from(ui.selectedTabIds);

    await runAction(
      () => sendExtensionMessage<DiscardTabsResult>({ type: 'DISCARD_TABS', tabIds }),
      (res) => {
        if (res.discardedCount > 0) {
          // Chrome replaces discarded tab IDs; clear fully on clean success, or let
          // refreshState()'s pruneSelection keep tabs that failed to discard selected.
          if (res.failedCount === 0) {
            ui.selectedTabIds.clear();
            ui.selectionAnchorId = null;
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
        } else if (
          res.skippedAlreadyDiscardedCount > 0 &&
          res.skippedActiveCount === 0 &&
          res.failedCount === 0
        ) {
          toast.show(t('toast.alreadyDiscarded'), 'info');
        } else if (res.skippedActiveCount > 0 && res.failedCount === 0) {
          toast.show(t('toast.cannotDiscardActive'), 'info');
        } else {
          toast.show(t('toast.couldNotDiscardTabs'), 'info');
        }
      }
    );
  };

  const groupSelected = async (): Promise<void> => {
    if (!ui.data || ui.selectedTabIds.size === 0) return;
    const tabIds = Array.from(ui.selectedTabIds);

    await runAction(
      () => sendExtensionMessage<GroupTabsResult>({ type: 'GROUP_TABS', tabIds }),
      (res) => {
        if (res.groupCount > 0) {
          ui.selectedTabIds.clear();
          ui.selectionAnchorId = null;
          const base =
            res.groupCount > 1
              ? t('toast.groupsCreated', {
                  groups: tCount(res.groupCount, 'groupAcc'),
                  tabs: tCount(res.tabCount, 'tabNom'),
                })
              : t('toast.groupedSelected', { count: tCount(res.tabCount, 'tab') });
          const message =
            res.skippedPinnedCount > 0
              ? t('toast.skippedPinnedSuffix', {
                  base,
                  count: tCount(res.skippedPinnedCount, 'pinnedSkipped'),
                })
              : base;
          toast.show(message, 'success');
        } else {
          toast.show(
            res.skippedPinnedCount > 0
              ? t('toast.cannotGroupPinned')
              : t('toast.couldNotGroupSelected'),
            'info'
          );
        }
      }
    );
  };

  const moveSelectedToNewWindow = async (): Promise<void> => {
    if (!ui.data || ui.selectedTabIds.size === 0) return;
    const tabIds = Array.from(ui.selectedTabIds);

    await runAction(
      () =>
        sendExtensionMessage<MoveTabsToWindowResult>({ type: 'MOVE_TABS_TO_NEW_WINDOW', tabIds }),
      (res) => {
        if (res.movedCount > 0) {
          ui.selectedTabIds.clear();
          ui.selectionAnchorId = null;
          toast.show(
            t('toast.movedToNewWindow', { count: tCount(res.movedCount, 'tab') }),
            'success'
          );
        } else {
          toast.show(t('toast.couldNotMoveTabs'), 'info');
        }
      }
    );
  };

  const moveSelectedToWindow = async (
    targetWindowId: number,
    windowLabel: string
  ): Promise<void> => {
    if (!ui.data || ui.selectedTabIds.size === 0) return;
    const tabIds = Array.from(ui.selectedTabIds);

    await runAction(
      () =>
        sendExtensionMessage<MoveTabsToWindowResult>({
          type: 'MOVE_TABS_TO_WINDOW',
          tabIds,
          targetWindowId,
        }),
      (res) => {
        if (res.movedCount > 0) {
          ui.selectedTabIds.clear();
          ui.selectionAnchorId = null;
          toast.show(
            t('toast.movedToWindow', {
              count: tCount(res.movedCount, 'tab'),
              window: windowLabel,
            }),
            'success'
          );
        } else if (!res.windowId || res.skippedIncognitoMismatchCount > 0) {
          toast.show(t('toast.couldNotMoveTabs'), 'error');
        } else {
          toast.show(t('toast.alreadyInTargetWindow'), 'info');
        }
      }
    );
  };

  const moveSelectedToGroup = async (groupId: number, groupTitle: string): Promise<void> => {
    if (!ui.data || ui.selectedTabIds.size === 0) return;
    const tabIds = Array.from(ui.selectedTabIds);

    await runAction(
      () =>
        sendExtensionMessage<MoveTabsToGroupResult>({
          type: 'MOVE_TABS_TO_GROUP',
          tabIds,
          groupId,
        }),
      (res) => {
        if (res.movedCount > 0) {
          ui.selectedTabIds.clear();
          ui.selectionAnchorId = null;
          const base = t('toast.movedToGroup', {
            count: tCount(res.movedCount, 'tab'),
            group: groupTitle,
          });
          const message =
            res.skippedPinnedCount > 0
              ? t('toast.skippedPinnedSuffix', {
                  base,
                  count: tCount(res.skippedPinnedCount, 'pinnedSkipped'),
                })
              : base;
          toast.show(message, 'success');
        } else if (res.skippedPinnedCount > 0) {
          toast.show(t('toast.cannotGroupPinned'), 'info');
        } else if (!res.groupId || res.skippedIncognitoMismatchCount > 0) {
          toast.show(t('toast.couldNotMoveTabs'), 'error');
        } else {
          toast.show(t('toast.alreadyInTargetGroup'), 'info');
        }
      }
    );
  };

  const togglePinSelected = async (): Promise<void> => {
    if (!ui.data || ui.selectedTabIds.size === 0) return;
    const effectiveGroups = getEffectiveGroups(ui.data, ui.keeperOverrides);
    const visibleIds = getVisibleTabIds(ui, effectiveGroups);
    const summary = getSelectionSummary(ui.selectedTabIds, visibleIds, ui.data.allTabs);
    const targetPinned = !summary.allSelectedPinned;
    const tabIds = summary.selectedTabs.map((tab) => tab.id);
    if (tabIds.length === 0) return;

    await runAction(
      () =>
        sendExtensionMessage<SetTabsPinnedResult>({
          type: 'SET_TABS_PINNED',
          tabIds,
          pinned: targetPinned,
        }),
      (res) => {
        if (res.updatedCount > 0) {
          toast.show(
            res.pinned
              ? t('toast.pinnedSelected', { count: tCount(res.updatedCount, 'tab') })
              : t('toast.unpinnedSelected', { count: tCount(res.updatedCount, 'tab') }),
            'success'
          );
        } else {
          toast.show(targetPinned ? t('toast.alreadyPinned') : t('toast.alreadyUnpinned'), 'info');
        }
      }
    );
  };

  const copySelectedTabs = async (format: 'urls' | 'markdown'): Promise<void> => {
    if (!ui.data || ui.busy || ui.selectedTabIds.size === 0) return;
    const effectiveGroups = getEffectiveGroups(ui.data, ui.keeperOverrides);
    const visibleIds = getVisibleTabIds(ui, effectiveGroups);
    const orderedTabs = getOrderedSelectedTabs(ui.selectedTabIds, visibleIds, ui.data.allTabs);
    const { text, count } = formatSelectedTabs(orderedTabs, format);

    if (count === 0) {
      toast.show(format === 'urls' ? t('toast.noUrlsToCopy') : t('toast.noTabsToCopy'), 'info');
      return;
    }

    const ok = await copyTextToClipboard(text);
    const label = format === 'urls' ? tCount(count, 'url') : tCount(count, 'markdownLink');
    toast.show(
      ok ? t('toast.copiedItems', { count: label }) : t('error.copyClipboard'),
      ok ? 'success' : 'error',
      2200
    );
  };

  return {
    onToggleSelect: toggleSelect,
    onToggleSelectAllVisible: handleToggleSelectAllVisible,
    onClearSelection: clearSelection,
    onCloseSelected: () => void closeSelected(),
    onSaveAndCloseSelected: () => void saveAndCloseSelected(),
    onDiscardSelected: () => void discardSelected(),
    onGroupSelected: () => void groupSelected(),
    onMoveSelectedToNewWindow: () => void moveSelectedToNewWindow(),
    onMoveSelectedToWindow: (targetWindowId, windowLabel) =>
      void moveSelectedToWindow(targetWindowId, windowLabel),
    onMoveSelectedToGroup: (groupId, groupTitle) => void moveSelectedToGroup(groupId, groupTitle),
    onTogglePinSelected: () => void togglePinSelected(),
    onCopySelectedUrls: () => void copySelectedTabs('urls'),
    onCopySelectedMarkdown: () => void copySelectedTabs('markdown'),
  };
}
