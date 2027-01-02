import type { TabSnapshot } from '../shared/types';
import {
  getDefaultCommandIndex,
  getNextCommandIndex,
  isCommandQuery,
  type CommandItem,
} from './commands';
import { findTabById, type ActiveView, type UiState } from './state';
import { getRenderedRows, updateKeyboardFocusVisual, type PopupShell } from './views';

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'email', 'password', 'tel', 'number']);
const TAB_ORDER: ActiveView[] = ['duplicates', 'all', 'saved', 'history'];

export function isTextEntryElement(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) {
    return TEXT_INPUT_TYPES.has((el.type || 'text').toLowerCase());
  }
  return el instanceof HTMLElement && el.isContentEditable;
}

export function shouldHandleArrowRowNavigation(
  event: { defaultPrevented: boolean },
  activeEl: Element | null,
  searchInput: Element
): boolean {
  if (event.defaultPrevented) return false;
  if (isTextEntryElement(activeEl) && activeEl !== searchInput) return false;
  if (activeEl instanceof HTMLElement) {
    const role = activeEl.getAttribute('role');
    if (role === 'tab' || role === 'radio') return false;
  }
  return true;
}

export interface KeyboardBindingOptions {
  shell: PopupShell;
  ui: UiState;
  onSwitchView: (next: ActiveView, focusTabButton?: boolean) => void;
  onSwitchTab: (tab: TabSnapshot) => void;
  onCloseTab: (tab: TabSnapshot) => void;
  onToggleSelect: (tab: TabSnapshot, rangeSelect: boolean) => void;
  onToggleSelectAllVisible: () => void;
  onClearSelection: () => void;
  onCloseSelected: () => void;
  onExecuteCommand: (command: CommandItem) => void;
  onOpenCommandPalette: () => void;
  onClearSearch: (focusInput?: boolean) => void;
  onCancelClearHistory: () => void;
  onCancelClearSnapshots: () => void;
  onCancelRenameSession: () => void;
  onCancelRenameWindow: () => void;
}

export function bindKeyboardShortcuts(options: KeyboardBindingOptions): void {
  const {
    shell,
    ui,
    onSwitchView,
    onSwitchTab,
    onCloseTab,
    onToggleSelect,
    onToggleSelectAllVisible,
    onClearSelection,
    onCloseSelected,
    onExecuteCommand,
    onOpenCommandPalette,
    onClearSearch,
    onCancelClearHistory,
    onCancelClearSnapshots,
    onCancelRenameSession,
    onCancelRenameWindow,
  } = options;

  shell.tabsBar.addEventListener('keydown', (event) => {
    const idx = TAB_ORDER.indexOf(ui.view);
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      onSwitchView(TAB_ORDER[(idx + 1) % TAB_ORDER.length]!, true);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onSwitchView(TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length]!, true);
    } else if (event.key === 'Home') {
      event.preventDefault();
      onSwitchView(TAB_ORDER[0]!, true);
    } else if (event.key === 'End') {
      event.preventDefault();
      onSwitchView(TAB_ORDER[TAB_ORDER.length - 1]!, true);
    }
  });

  shell.searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      // IME-safe guard (including keyCode 229 fallback)
      if (event.isComposing || event.keyCode === 229) return;

      if (isCommandQuery(ui.query)) {
        const idx =
          ui.focusedRowIndex >= 0
            ? ui.focusedRowIndex
            : getDefaultCommandIndex(ui.renderedCommands);
        const command = idx >= 0 ? ui.renderedCommands[idx] : undefined;
        if (command) {
          onExecuteCommand(command);
        }
        return;
      }

      const rows = getRenderedRows(shell);
      const targetRow = rows[ui.focusedRowIndex >= 0 ? ui.focusedRowIndex : 0];
      if (ui.view === 'history' || ui.view === 'saved') {
        targetRow?.querySelector<HTMLButtonElement>('.tab-row__main')?.click();
        return;
      }
      const tabId = Number(targetRow?.dataset.tabId);
      const targetTab = Number.isFinite(tabId) ? findTabById(ui, tabId) : undefined;
      if (targetTab) {
        onSwitchTab(targetTab);
      }
    }
  });

  shell.contentPanel.addEventListener('focusin', (event) => {
    if (isCommandQuery(ui.query)) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const row = target?.closest<HTMLElement>(
      '.tab-row[data-tab-id], .saved-row[data-session-id][data-saved-tab-id], .snapshot-row[data-snapshot-id][data-snapshot-tab-id], .history-row[data-batch-id][data-record-id]'
    );
    if (!row) return;
    const idx = getRenderedRows(shell).indexOf(row);
    if (idx >= 0) {
      ui.focusedRowIndex = idx;
      updateKeyboardFocusVisual(shell, ui, false);
    }
  });

  document.addEventListener('keydown', (event) => {
    const activeEl = document.activeElement;
    const isTyping = isTextEntryElement(activeEl);

    if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'p') {
      event.preventDefault();
      onOpenCommandPalette();
      return;
    }

    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      shell.searchInput.focus();
      shell.searchInput.select();
      return;
    }

    if (event.key === 'Escape') {
      try {
        if (
          shell.filterPopover.matches(':popover-open') ||
          shell.movePopover.matches(':popover-open') ||
          shell.sortPopover.matches(':popover-open')
        ) {
          return;
        }
      } catch {
        // Ignore if popover API is unsupported
      }
      if (!isCommandQuery(ui.query) && ui.view === 'saved' && ui.editingSessionId !== null) {
        event.preventDefault();
        onCancelRenameSession();
        return;
      }
      if (!isCommandQuery(ui.query) && ui.view === 'all' && ui.editingWindowId !== null) {
        event.preventDefault();
        onCancelRenameWindow();
        return;
      }
      if (ui.query.length > 0) {
        event.preventDefault();
        onClearSearch(true);
        return;
      }
      if (ui.view === 'history' && ui.confirmClearHistory) {
        event.preventDefault();
        onCancelClearHistory();
        return;
      }
      if (ui.view === 'saved' && ui.savedSubView === 'snapshots' && ui.confirmClearSnapshots) {
        event.preventDefault();
        onCancelClearSnapshots();
        return;
      }
      if (ui.selectedTabIds.size > 0) {
        event.preventDefault();
        onClearSelection();
        return;
      }
    }

    if (
      (event.metaKey || event.ctrlKey) &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'a' &&
      !isTyping &&
      !isCommandQuery(ui.query) &&
      ui.view !== 'history' &&
      ui.view !== 'saved'
    ) {
      event.preventDefault();
      onToggleSelectAllVisible();
      return;
    }

    if (
      event.key === ' ' &&
      !isTyping &&
      !isCommandQuery(ui.query) &&
      ui.view !== 'history' &&
      ui.view !== 'saved' &&
      activeEl instanceof HTMLElement &&
      activeEl.classList.contains('tab-row__main') &&
      ui.focusedRowIndex >= 0
    ) {
      const targetRow = getRenderedRows(shell)[ui.focusedRowIndex];
      const tabId = Number(targetRow?.dataset.tabId);
      const targetTab = Number.isFinite(tabId) ? findTabById(ui, tabId) : undefined;
      if (targetTab) {
        event.preventDefault();
        onToggleSelect(targetTab, event.shiftKey);
        return;
      }
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      try {
        if (
          shell.filterPopover.matches(':popover-open') ||
          shell.movePopover.matches(':popover-open') ||
          shell.sortPopover.matches(':popover-open')
        ) {
          return;
        }
      } catch {
        // Ignore if popover API is unsupported
      }
      if (!shouldHandleArrowRowNavigation(event, activeEl, shell.searchInput)) return;

      if (isCommandQuery(ui.query)) {
        if (ui.renderedCommands.length === 0) return;
        event.preventDefault();
        ui.focusedRowIndex = getNextCommandIndex(
          ui.renderedCommands,
          ui.focusedRowIndex,
          event.key === 'ArrowDown' ? 'down' : 'up'
        );
        updateKeyboardFocusVisual(shell, ui, true);
        if (document.activeElement !== shell.searchInput) {
          shell.searchInput.focus();
        }
        return;
      }

      const rows = getRenderedRows(shell);
      if (rows.length === 0) return;
      event.preventDefault();
      if (event.key === 'ArrowDown') {
        ui.focusedRowIndex =
          ui.focusedRowIndex < 0 ? 0 : Math.min(rows.length - 1, ui.focusedRowIndex + 1);
      } else {
        if (ui.focusedRowIndex <= 0) {
          ui.focusedRowIndex = -1;
          updateKeyboardFocusVisual(shell, ui, false);
          shell.searchInput.focus();
          return;
        }
        ui.focusedRowIndex -= 1;
      }
      const targetRow = rows[ui.focusedRowIndex];
      targetRow?.querySelector<HTMLButtonElement>('.tab-row__main')?.focus();
      updateKeyboardFocusVisual(shell, ui, true);
      return;
    }

    if (
      (event.key === 'Delete' || event.key === 'Backspace') &&
      !isTyping &&
      !isCommandQuery(ui.query) &&
      ui.view !== 'history' &&
      ui.view !== 'saved'
    ) {
      if (ui.selectedTabIds.size > 0) {
        event.preventDefault();
        onCloseSelected();
        return;
      }
      if (ui.focusedRowIndex >= 0) {
        const targetRow = getRenderedRows(shell)[ui.focusedRowIndex];
        if (!targetRow?.dataset.tabId) return;
        const tabId = Number(targetRow.dataset.tabId);
        const targetTab = Number.isFinite(tabId) ? findTabById(ui, tabId) : undefined;
        if (targetTab) {
          event.preventDefault();
          onCloseTab(targetTab);
        }
      }
    }
  });
}
