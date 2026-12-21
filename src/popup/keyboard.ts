import type { TabSnapshot } from '../shared/types';
import {
  getDefaultCommandIndex,
  getNextCommandIndex,
  isCommandQuery,
  type CommandItem,
} from './commands';
import { findTabById, type ActiveView, type UiState } from './state';
import {
  getRenderedRows,
  updateKeyboardFocusVisual,
  type PopupShell,
} from './views';

export interface KeyboardBindingOptions {
  shell: PopupShell;
  ui: UiState;
  onSwitchView: (next: ActiveView, focusTabButton?: boolean) => void;
  onSwitchTab: (tab: TabSnapshot) => void;
  onCloseTab: (tab: TabSnapshot) => void;
  onExecuteCommand: (command: CommandItem) => void;
  onOpenCommandPalette: () => void;
  onClearSearch: (focusInput?: boolean) => void;
}

export function bindKeyboardShortcuts(options: KeyboardBindingOptions): void {
  const {
    shell,
    ui,
    onSwitchView,
    onSwitchTab,
    onCloseTab,
    onExecuteCommand,
    onOpenCommandPalette,
    onClearSearch,
  } = options;

  shell.tabsBar.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      onSwitchView(ui.view === 'duplicates' ? 'all' : 'duplicates', true);
    } else if (event.key === 'Home') {
      event.preventDefault();
      onSwitchView('duplicates', true);
    } else if (event.key === 'End') {
      event.preventDefault();
      onSwitchView('all', true);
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
    const row = target?.closest<HTMLElement>('.tab-row[data-tab-id]');
    if (!row) return;
    const idx = getRenderedRows(shell).indexOf(row);
    if (idx >= 0) {
      ui.focusedRowIndex = idx;
      updateKeyboardFocusVisual(shell, ui, false);
    }
  });

  document.addEventListener('keydown', (event) => {
    const activeEl = document.activeElement;
    const isTyping =
      activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement;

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

    if (event.key === 'Escape' && ui.query.length > 0) {
      event.preventDefault();
      onClearSearch(true);
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (activeEl instanceof HTMLElement && activeEl.getAttribute('role') === 'tab') return;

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
      ui.focusedRowIndex >= 0
    ) {
      const targetRow = getRenderedRows(shell)[ui.focusedRowIndex];
      if (!targetRow?.dataset.tabId) return;
      const tabId = Number(targetRow.dataset.tabId);
      const targetTab = Number.isFinite(tabId) ? findTabById(ui, tabId) : undefined;
      if (targetTab) {
        event.preventDefault();
        onCloseTab(targetTab);
      }
    }
  });
}
