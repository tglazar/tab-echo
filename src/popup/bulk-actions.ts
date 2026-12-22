import { t, tCount } from '../shared/i18n';
import {
  formatSelectedTabs,
  getOrderedSelectedTabs,
  getSelectionSummary,
  toggleSelectAllVisible,
  toggleTabSelection,
} from '../shared/selection';
import type {
  CloseTabsResult,
  GroupTabsResult,
  SetTabsPinnedResult,
  TabSnapshot,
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
  onGroupSelected: () => void;
  onTogglePinSelected: () => void;
  onCopySelectedUrls: () => void;
  onCopySelectedMarkdown: () => void;
}

export interface BulkActionDeps {
  ui: UiState;
  getShell: () => PopupShell;
  toast: ToastController;
  runAction: <T>(fn: () => Promise<T>, onSuccess: (res: T) => void) => Promise<void>;
  onRestoreBatch: (batchId: string) => Promise<void>;
}

export function createBulkActionHandlers(deps: BulkActionDeps): BulkActionHandlers {
  const { ui, getShell, toast, runAction, onRestoreBatch } = deps;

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
    onGroupSelected: () => void groupSelected(),
    onTogglePinSelected: () => void togglePinSelected(),
    onCopySelectedUrls: () => void copySelectedTabs('urls'),
    onCopySelectedMarkdown: () => void copySelectedTabs('markdown'),
  };
}
