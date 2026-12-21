import { countLabelPl } from '../shared/pluralize';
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
            `Zamknięto ${countLabelPl(res.closedCount, ['kartę', 'karty', 'kart'])}`,
            'success',
            {
              durationMs: 6000,
              action: res.undoBatchId
                ? {
                    label: 'Cofnij',
                    onClick: () => onRestoreBatch(res.undoBatchId!),
                  }
                : undefined,
            }
          );
        } else {
          toast.show('Brak zaznaczonych kart do zamknięcia', 'info');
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
              ? `Utworzono ${countLabelPl(res.groupCount, ['grupę', 'grupy', 'grup'])} (${countLabelPl(
                  res.tabCount,
                  ['karta', 'karty', 'kart']
                )})`
              : `Zgrupowano ${countLabelPl(res.tabCount, ['kartę', 'karty', 'kart'])}`;
          const message =
            res.skippedPinnedCount > 0
              ? `${base} (pominięto ${countLabelPl(res.skippedPinnedCount, [
                  'przypiętą',
                  'przypięte',
                  'przypiętych',
                ])})`
              : base;
          toast.show(message, 'success');
        } else {
          toast.show(
            res.skippedPinnedCount > 0
              ? 'Przypiętych kart nie można grupować w Chrome'
              : 'Nie udało się zgrupować zaznaczonych kart w tym oknie',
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
              ? `Przypięto ${countLabelPl(res.updatedCount, ['kartę', 'karty', 'kart'])}`
              : `Odpięto ${countLabelPl(res.updatedCount, ['kartę', 'karty', 'kart'])}`,
            'success'
          );
        } else {
          toast.show(
            targetPinned
              ? 'Zaznaczone karty są już przypięte'
              : 'Zaznaczone karty nie są przypięte',
            'info'
          );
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
      toast.show(
        format === 'urls' ? 'Brak adresów URL do skopiowania' : 'Brak kart do skopiowania',
        'info'
      );
      return;
    }

    const ok = await copyTextToClipboard(text);
    const label =
      format === 'urls'
        ? countLabelPl(count, ['adres URL', 'adresy URL', 'adresów URL'])
        : countLabelPl(count, ['link Markdown', 'linki Markdown', 'linków Markdown']);
    toast.show(
      ok ? `Skopiowano ${label}` : 'Nie udało się skopiować do schowka',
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
