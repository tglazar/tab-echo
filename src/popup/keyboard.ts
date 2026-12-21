import type { TabSnapshot } from '../shared/types';
import { findTabById, getEffectiveGroups, type ActiveView, type UiState } from './state';
import {
  getRenderedRows,
  renderContent,
  syncSearchDecorations,
  updateKeyboardFocusVisual,
  type PopupRenderCallbacks,
  type PopupShell,
} from './views';

export interface KeyboardBindingOptions {
  shell: PopupShell;
  ui: UiState;
  callbacks: PopupRenderCallbacks;
  onSwitchView: (next: ActiveView, focusTabButton?: boolean) => void;
  onSwitchTab: (tab: TabSnapshot) => void;
  onCloseTab: (tab: TabSnapshot) => void;
}

export function bindKeyboardShortcuts(options: KeyboardBindingOptions): void {
  const { shell, ui, callbacks, onSwitchView, onSwitchTab, onCloseTab } = options;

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

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      shell.searchInput.focus();
      shell.searchInput.select();
      return;
    }

    if (event.key === 'Escape' && ui.query.length > 0) {
      event.preventDefault();
      shell.searchInput.value = '';
      ui.query = '';
      ui.focusedRowIndex = -1;
      syncSearchDecorations(shell, ui.query);
      if (ui.data) {
        renderContent(shell, ui, ui.data, getEffectiveGroups(ui.data, ui.keeperOverrides), callbacks);
      }
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (activeEl instanceof HTMLElement && activeEl.getAttribute('role') === 'tab') return;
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
      ui.focusedRowIndex >= 0
    ) {
      const targetRow = getRenderedRows(shell)[ui.focusedRowIndex];
      const tabId = Number(targetRow?.dataset.tabId);
      const targetTab = Number.isFinite(tabId) ? findTabById(ui, tabId) : undefined;
      if (targetTab) {
        event.preventDefault();
        onCloseTab(targetTab);
      }
    }
  });
}
