import { t } from '../shared/i18n';
import {
  getActivePositiveOlderFilter,
  getMatchedStaleThresholdDays,
  parseSearchQuery,
} from '../shared/search-query';
import type { DuplicateGroup, PopupStatePayload } from '../shared/types';
import { createHighlightedText, createIcon, el } from '../ui/components/dom';
import {
  buildCommands,
  extractCommandQuery,
  filterCommands,
  getDefaultCommandIndex,
  isCommandQuery,
  type CommandActions,
  type CommandItem,
} from './commands';
import { getVisibleTabIds, type UiState } from './state';

export const COMMAND_LISTBOX_ID = 'command-listbox';

export function getCommandOptionId(commandId: string): string {
  return `command-opt-${commandId}`;
}

export function setComboboxAria(input: HTMLInputElement, active: boolean): void {
  if (active) {
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-controls', COMMAND_LISTBOX_ID);
    input.setAttribute('aria-autocomplete', 'list');
    return;
  }
  input.removeAttribute('role');
  input.removeAttribute('aria-expanded');
  input.removeAttribute('aria-controls');
  input.removeAttribute('aria-autocomplete');
  input.removeAttribute('aria-activedescendant');
}

function createCommandRow(
  command: CommandItem,
  labelIndices: number[],
  descIndices: number[],
  onExecute: (command: CommandItem) => void
): HTMLElement {
  const rowClasses = ['command-row'];
  if (command.tone === 'danger') rowClasses.push('command-row--danger');
  if (command.disabled) rowClasses.push('command-row--disabled');

  const titleEl = el('span', { className: 'command-row__title' });
  if (labelIndices.length > 0) {
    titleEl.append(createHighlightedText(command.label, labelIndices));
  } else {
    titleEl.textContent = command.label;
  }

  const descEl = el('span', { className: 'command-row__desc' });
  if (descIndices.length > 0) {
    descEl.append(createHighlightedText(command.description, descIndices));
  } else {
    descEl.textContent = command.description;
  }

  const metaChildren: HTMLElement[] = [];
  if (command.badge) {
    metaChildren.push(
      el('span', {
        className:
          command.badgeTone === 'brand'
            ? 'pill pill--brand'
            : command.badgeTone === 'danger' && !command.disabled
              ? 'pill pill--danger'
              : 'pill pill--neutral',
        text: command.badge,
      })
    );
  }
  if (command.shortcutHint) {
    metaChildren.push(
      el('kbd', {
        className: 'command-row__kbd',
        text: command.shortcutHint,
        attrs: { 'aria-hidden': 'true' },
      })
    );
  }

  const mainBtn = el(
    'button',
    {
      className: 'command-row__main',
      title: command.disabled && command.disabledReason ? command.disabledReason : command.label,
      attrs: {
        type: 'button',
        tabindex: '-1',
        'aria-disabled': command.disabled ? 'true' : undefined,
      },
    },
    [
      el('span', { className: 'command-row__icon', attrs: { 'aria-hidden': 'true' } }, [
        createIcon(command.icon, 14),
      ]),
      el('span', { className: 'command-row__content' }, [titleEl, descEl]),
      metaChildren.length > 0 ? el('span', { className: 'command-row__meta' }, metaChildren) : null,
    ]
  );

  mainBtn.addEventListener('click', () => onExecute(command));

  return el(
    'li',
    {
      id: getCommandOptionId(command.id),
      className: rowClasses.join(' '),
      attrs: {
        role: 'option',
        'aria-selected': 'false',
        'aria-disabled': command.disabled ? 'true' : undefined,
        'data-command-id': command.id,
      },
    },
    [mainBtn]
  );
}

export interface RenderCommandPaletteParams {
  contentPanel: HTMLElement;
  searchInput: HTMLInputElement;
  isSidePanel: boolean;
  ui: UiState;
  data: PopupStatePayload;
  effectiveGroups: DuplicateGroup[];
  actions: CommandActions;
  onExecuteCommand: (command: CommandItem) => void;
  renderEmptyState: (title: string, desc: string, tone?: 'success' | 'neutral') => HTMLElement;
  syncActiveVisual: () => void;
}

export function renderCommandPalette(params: RenderCommandPaletteParams): void {
  const {
    contentPanel,
    searchInput,
    isSidePanel,
    ui,
    data,
    effectiveGroups,
    actions,
    onExecuteCommand,
    renderEmptyState,
    syncActiveVisual,
  } = params;

  const baseSearchQuery = ui.prePaletteQuery ?? (isCommandQuery(ui.query) ? '' : ui.query);
  const activeOlder = getActivePositiveOlderFilter(parseSearchQuery(baseSearchQuery).filters);
  const matchedDays = activeOlder ? getMatchedStaleThresholdDays(activeOlder) : null;
  const commands = buildCommands({
    data,
    effectiveGroups,
    selectedTabIds: ui.selectedTabIds,
    visibleTabIds: getVisibleTabIds(ui, effectiveGroups),
    isSidePanel,
    view: ui.view,
    savedSubView: ui.savedSubView,
    staleThresholdDays: matchedDays ?? undefined,
    hasActiveStalePreset: ui.view === 'all' && Boolean(activeOlder),
    busy: ui.busy,
    ...actions,
  });

  const filtered = filterCommands(commands, ui.query);
  ui.renderedCommands = filtered.map((item) => item.command);
  setComboboxAria(searchInput, true);

  if (filtered.length === 0) {
    const cmdQuery = extractCommandQuery(ui.query);
    searchInput.removeAttribute('aria-activedescendant');
    contentPanel.replaceChildren(
      renderEmptyState(
        t('palette.emptyTitle'),
        t('palette.emptyDesc', { query: cmdQuery }),
        'neutral'
      )
    );
    contentPanel.classList.add('popup-content--empty');
    ui.focusedRowIndex = -1;
    return;
  }

  if (ui.focusedRowIndex < 0 || ui.focusedRowIndex >= ui.renderedCommands.length) {
    ui.focusedRowIndex = getDefaultCommandIndex(ui.renderedCommands);
  }

  contentPanel.classList.remove('popup-content--empty');
  contentPanel.replaceChildren(
    el('div', { className: 'summary-line' }, [
      el('span', { text: t('palette.summary', { count: filtered.length }) }),
      el('span', { className: 'summary-line__hint', text: '↑↓ Enter · Esc' }),
    ]),
    el(
      'ul',
      {
        id: COMMAND_LISTBOX_ID,
        className: 'tabs-list-card command-list',
        attrs: { role: 'listbox', 'aria-label': t('palette.listboxAria') },
      },
      filtered.map((item) =>
        createCommandRow(item.command, item.labelIndices, item.descIndices, onExecuteCommand)
      )
    )
  );

  syncActiveVisual();
}
