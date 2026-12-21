import { buildWindowLabelMap, countTotalClosable, getKeeperReasonLabel } from '../shared/dedup';
import { planDomainGroups } from '../shared/domain-grouping';
import { hasFuzzyTokens } from '../shared/fuzzy';
import { countLabelPl } from '../shared/pluralize';
import {
  SCOPE_LABELS,
  WINDOW_ID_NONE,
  type DedupScope,
  type DuplicateGroup,
  type PopupStatePayload,
  type TabSnapshot,
} from '../shared/types';
import { createButton } from '../ui/components/button';
import { createBrandAppIcon, createIcon, el } from '../ui/components/dom';
import { createDuplicateCard } from '../ui/components/duplicate-card';
import { createTabRow } from '../ui/components/tab-row';
import { createToggleRow, type ToggleRowController } from '../ui/components/toggle-switch';
import { renderCommandPalette, setComboboxAria } from './command-palette';
import { isCommandQuery, type CommandActions, type CommandItem } from './commands';
import {
  buildDuplicateCountByTabId,
  getEffectiveGroups,
  getFilteredGroupResults,
  getFilteredTabResults,
  type UiState,
} from './state';

export interface PopupShell {
  isSidePanel: boolean;
  headerRight: HTMLElement;
  searchWrap: HTMLElement;
  searchIconWrap: HTMLElement;
  searchInput: HTMLInputElement;
  searchKbd: HTMLElement;
  searchClearBtn: HTMLButtonElement;
  tabsBar: HTMLElement;
  dupTabBtn: HTMLButtonElement;
  allTabBtn: HTMLButtonElement;
  dupTabCount: HTMLElement;
  allTabCount: HTMLElement;
  contentPanel: HTMLElement;
  scopeSelect: HTMLSelectElement;
  scopeSelectWrap: HTMLElement;
  autoDedupToggle: ToggleRowController;
}

export interface PopupRenderCallbacks extends CommandActions {
  onHighlightGroup: (group: DuplicateGroup, currentWindowId: number) => void;
  onCloseGroup: (group: DuplicateGroup) => void;
  onSwitchTab: (tab: TabSnapshot) => void;
  onCloseTab: (tab: TabSnapshot) => void;
  onMakeKeeper: (group: DuplicateGroup, tab: TabSnapshot) => void;
  onExecuteCommand: (command: CommandItem) => void;
}

export function createPopupShell(
  root: HTMLElement,
  isSidePanel: boolean,
  onToggleAutoDedup: (checked: boolean) => void,
  onOpenOptions: () => void
): PopupShell {
  const headerRight = el('div', { className: 'popup-header__right' });

  const searchInput = el('input', {
    id: 'tab-search',
    className: 'popup-search__input',
    attrs: {
      type: 'search',
      placeholder: 'Szukaj kart lub wpisz > komendę...',
      autocomplete: 'off',
      spellcheck: 'false',
    },
  });

  const searchIconWrap = el(
    'span',
    { className: 'popup-search__icon', attrs: { 'data-mode': 'search' } },
    [createIcon('search', 13)]
  );

  const isMac = /mac/i.test(navigator.userAgent);
  const searchKbd = el('kbd', {
    className: 'popup-search__kbd',
    text: isMac ? '⌘K' : 'Ctrl+K',
    attrs: { 'aria-hidden': 'true' },
  });

  const searchClearBtn = el(
    'button',
    {
      className: 'popup-search__clear',
      title: 'Wyczyść wyszukiwanie (Esc)',
      attrs: {
        type: 'button',
        'aria-label': 'Wyczyść wyszukiwanie',
        hidden: true,
      },
    },
    [createIcon('x', 13)]
  );

  const dupTabCount = el('span', { className: 'view-tab__count', text: '0' });
  const allTabCount = el('span', { className: 'view-tab__count', text: '0' });

  const dupTabBtn = el(
    'button',
    {
      id: 'tab-btn-duplicates',
      className: 'segmented-control__item view-tab',
      attrs: {
        type: 'button',
        role: 'tab',
        'aria-selected': 'true',
        'aria-controls': 'popup-panel',
        tabindex: '0',
      },
    },
    [el('span', { text: 'Duplikaty' }), dupTabCount]
  );

  const allTabBtn = el(
    'button',
    {
      id: 'tab-btn-all',
      className: 'segmented-control__item view-tab',
      attrs: {
        type: 'button',
        role: 'tab',
        'aria-selected': 'false',
        'aria-controls': 'popup-panel',
        tabindex: '-1',
      },
    },
    [el('span', { text: 'Wszystkie karty' }), allTabCount]
  );

  const contentPanel = el('main', {
    id: 'popup-panel',
    className: 'popup-content scroller',
    attrs: { role: 'tabpanel', 'aria-labelledby': 'tab-btn-duplicates' },
  });

  const scopeSelect = el(
    'select',
    {
      id: 'footer-scope-select',
      className: 'footer-select',
      title: 'Zakres wykrywania duplikatów',
      attrs: { name: 'scope' },
    },
    (Object.entries(SCOPE_LABELS) as Array<[DedupScope, string]>).map(([value, label]) =>
      el('option', { text: label, attrs: { value } })
    )
  );

  const scopeSelectWrap = el('div', { className: 'footer-select-wrap' }, [
    el('label', {
      className: 'visually-hidden',
      text: 'Zakres wykrywania duplikatów',
      attrs: { for: 'footer-scope-select' },
    }),
    scopeSelect,
    el('span', { className: 'footer-select-wrap__icon', attrs: { 'aria-hidden': 'true' } }, [
      createIcon('chevron-down', 13),
    ]),
  ]);

  const autoDedupToggle = createToggleRow({
    id: 'quick-auto-dedup',
    label: 'Auto-zamykanie',
    checked: false,
    compact: true,
    onChange: onToggleAutoDedup,
  });
  autoDedupToggle.element.title =
    'Automatycznie zamyka nowo otwarte duplikaty i przełącza na istniejącą kartę';

  const header = el('header', { className: 'popup-header' }, [
    el('div', { className: 'popup-brand' }, [
      createBrandAppIcon(24, 'popup-brand__icon'),
      el('h1', { className: 'popup-brand__title', text: 'TabEcho' }),
    ]),
    headerRight,
  ]);

  const searchWrap = el('div', { className: 'popup-search' }, [
    el('label', {
      className: 'visually-hidden',
      text: 'Szukaj w otwartych kartach lub wpisz > komendę',
      attrs: { for: 'tab-search' },
    }),
    searchIconWrap,
    searchInput,
    searchKbd,
    searchClearBtn,
  ]);

  const tabsBar = el(
    'div',
    {
      className: 'segmented-control view-tabs',
      attrs: { role: 'tablist', 'aria-label': 'Widoki kart' },
    },
    [dupTabBtn, allTabBtn]
  );

  const controlsStrip = el('div', { className: 'popup-controls' }, [searchWrap, tabsBar]);

  const settingsBtn = createButton({
    icon: 'settings',
    iconSize: 16,
    variant: 'icon',
    size: 'sm',
    title: 'Otwórz ustawienia',
    ariaLabel: 'Otwórz ustawienia',
    onClick: onOpenOptions,
  });

  const footer = el('footer', { className: 'popup-footer' }, [
    scopeSelectWrap,
    el('div', { className: 'popup-footer__right' }, [autoDedupToggle.element, settingsBtn]),
  ]);

  root.append(header, controlsStrip, contentPanel, footer);

  return {
    isSidePanel,
    headerRight,
    searchWrap,
    searchIconWrap,
    searchInput,
    searchKbd,
    searchClearBtn,
    tabsBar,
    dupTabBtn,
    allTabBtn,
    dupTabCount,
    allTabCount,
    contentPanel,
    scopeSelect,
    scopeSelectWrap,
    autoDedupToggle,
  };
}

export function syncSearchDecorations(shell: PopupShell, query: string): void {
  const hasQuery = query.length > 0;
  shell.searchKbd.hidden = hasQuery;
  shell.searchClearBtn.hidden = !hasQuery;

  const commandMode = isCommandQuery(query);
  const nextMode = commandMode ? 'command' : 'search';
  shell.searchWrap.classList.toggle('popup-search--command', commandMode);
  if (!commandMode) {
    setComboboxAria(shell.searchInput, false);
  }
  if (shell.searchIconWrap.dataset.mode !== nextMode) {
    shell.searchIconWrap.dataset.mode = nextMode;
    shell.searchIconWrap.replaceChildren(createIcon(commandMode ? 'terminal' : 'search', 13));
  }
}

export function getRenderedRows(shell: PopupShell): HTMLElement[] {
  return Array.from(
    shell.contentPanel.querySelectorAll<HTMLElement>(
      '.tab-row[data-tab-id], .command-row[data-command-id]'
    )
  );
}

export function updateKeyboardFocusVisual(
  shell: PopupShell,
  ui: UiState,
  scroll = false
): void {
  const rows = getRenderedRows(shell);
  if (rows.length === 0) {
    ui.focusedRowIndex = -1;
    shell.searchInput.removeAttribute('aria-activedescendant');
    return;
  }
  if (ui.focusedRowIndex >= rows.length) {
    ui.focusedRowIndex = rows.length - 1;
  }

  const commandMode = isCommandQuery(ui.query);
  let activeOptionId: string | null = null;

  rows.forEach((row, index) => {
    const active = index === ui.focusedRowIndex;
    if (row.classList.contains('tab-row')) {
      row.classList.toggle('tab-row--kbd-focused', active);
    }
    if (row.classList.contains('command-row')) {
      row.classList.toggle('command-row--kbd-focused', active);
      row.setAttribute('aria-selected', String(active));
      if (active && row.id) {
        activeOptionId = row.id;
      }
    }
    if (active && scroll) {
      row.scrollIntoView({ block: 'nearest' });
    }
  });

  if (commandMode && activeOptionId) {
    shell.searchInput.setAttribute('aria-activedescendant', activeOptionId);
  } else {
    shell.searchInput.removeAttribute('aria-activedescendant');
  }
}

function renderEmptyState(
  title: string,
  desc: string,
  tone: 'success' | 'neutral' = 'success'
): HTMLElement {
  return el('div', { className: 'empty-state' }, [
    el(
      'div',
      {
        className:
          tone === 'success'
            ? 'empty-state__icon'
            : 'empty-state__icon empty-state__icon--neutral',
      },
      [createIcon(tone === 'success' ? 'sparkles' : 'search', 18)]
    ),
    el('p', { className: 'empty-state__title', text: title }),
    el('p', { className: 'empty-state__desc', text: desc }),
  ]);
}

export function renderHeaderActions(
  shell: PopupShell,
  ui: UiState,
  data: PopupStatePayload,
  groups: DuplicateGroup[],
  callbacks: PopupRenderCallbacks
): void {
  const closableTotal = countTotalClosable(groups);
  const children: HTMLElement[] = [];

  if (closableTotal > 0) {
    children.push(
      createButton({
        label: `Zamknij wszystkie (${closableTotal})`,
        icon: 'trash',
        variant: 'danger-solid',
        size: 'sm',
        disabled: ui.busy,
        ariaLabel: `Zamknij wszystkie duplikaty (${closableTotal})`,
        onClick: callbacks.onCloseAll,
      })
    );
  } else {
    children.push(
      el('span', { className: 'pill pill--success' }, [
        createIcon('check', 11),
        el('span', { text: 'Czysto' }),
      ])
    );
  }

  const isPinnedSidePanel = shell.isSidePanel && data.settings.openSurface === 'sidepanel';
  const sidePanelTitle = shell.isSidePanel
    ? isPinnedSidePanel
      ? 'Domyślnie: Panel boczny — kliknij, aby przywrócić domyślny Popup'
      : 'Ustaw panel boczny jako domyślny widok po kliknięciu ikony'
    : 'Otwórz w panelu bocznym';

  const sidePanelBtn = createButton({
    icon: 'side-panel',
    iconSize: 15,
    variant: isPinnedSidePanel ? 'bezeled' : 'icon',
    size: 'sm',
    className: isPinnedSidePanel ? 'btn--icon' : undefined,
    title: sidePanelTitle,
    ariaLabel: sidePanelTitle,
    onClick: callbacks.onSidePanelAction,
  });
  if (shell.isSidePanel) {
    sidePanelBtn.setAttribute('aria-pressed', String(isPinnedSidePanel));
  }

  children.push(sidePanelBtn);

  shell.headerRight.replaceChildren(...children);
}

function buildWindowSectionHeader(
  heading: string,
  actions?: HTMLElement | null
): HTMLElement {
  return el('div', { className: 'section-header' }, [
    el('h2', { className: 'section-header__title', text: heading }),
    actions ?? null,
  ]);
}

function buildGroupingActions(
  ui: UiState,
  data: PopupStatePayload,
  callbacks: PopupRenderCallbacks
): HTMLElement | null {
  if (!data.settings.domainGrouping.enabled) return null;
  if (data.currentWindowId === WINDOW_ID_NONE) return null;

  const windowId = data.currentWindowId;
  const windowTabs = data.allTabs.filter((tab) => tab.windowId === windowId);
  const domainCount = planDomainGroups(windowTabs, data.settings.domainGrouping).length;
  const groupedTabCount = windowTabs.filter((tab) => tab.groupId > -1).length;

  const buttons: HTMLElement[] = [];
  if (groupedTabCount > 0) {
    buttons.push(
      createButton({
        label: 'Rozgrupuj',
        icon: 'ungroup',
        variant: 'ghost',
        size: 'xs',
        disabled: ui.busy,
        title: `Rozgrupuj ${countLabelPl(groupedTabCount, ['kartę', 'karty', 'kart'])} w tym oknie`,
        onClick: () => callbacks.onUngroupAll(windowId),
      })
    );
  }
  buttons.push(
    createButton({
      label: domainCount > 0 ? `Grupuj wg domeny (${domainCount})` : 'Grupuj wg domeny',
      icon: 'folder',
      variant: 'bezeled',
      size: 'xs',
      disabled: ui.busy || domainCount === 0,
      title:
        domainCount > 0
          ? `Pogrupuj karty tego okna wg domeny (${countLabelPl(domainCount, ['grupa', 'grupy', 'grup'])})`
          : `Brak domen z min. ${data.settings.domainGrouping.minTabsPerDomain} kartami w tym oknie`,
      onClick: () => callbacks.onGroupByDomain(windowId),
    })
  );

  return el('div', { className: 'section-header__actions' }, buttons);
}

interface SavedRowFocus {
  tabId: string;
  selector: string;
}

function captureRowFocus(contentPanel: HTMLElement): SavedRowFocus | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !contentPanel.contains(active)) {
    return null;
  }
  const row = active.closest<HTMLElement>('.tab-row[data-tab-id]');
  const tabId = row?.dataset.tabId;
  if (!tabId) return null;

  if (active.matches('.tab-row__action-close')) {
    return { tabId, selector: '.tab-row__action-close' };
  }
  const actionAttr = active.getAttribute('data-action');
  if (actionAttr) {
    return { tabId, selector: `[data-action="${CSS.escape(actionAttr)}"]` };
  }
  return { tabId, selector: '.tab-row__main' };
}

function restoreRowFocus(contentPanel: HTMLElement, saved: SavedRowFocus | null): void {
  if (!saved) return;
  const row = contentPanel.querySelector<HTMLElement>(
    `.tab-row[data-tab-id="${CSS.escape(saved.tabId)}"]`
  );
  if (!row) return;
  const target =
    row.querySelector<HTMLElement>(saved.selector) ??
    row.querySelector<HTMLElement>('.tab-row__main');
  target?.focus({ preventScroll: true });
}

function replaceContentNodes(shell: PopupShell, ui: UiState, nodes: Node[]): void {
  const savedFocus = captureRowFocus(shell.contentPanel);
  shell.contentPanel.replaceChildren(...nodes);
  updateKeyboardFocusVisual(shell, ui, false);
  restoreRowFocus(shell.contentPanel, savedFocus);
}

export function renderContent(
  shell: PopupShell,
  ui: UiState,
  data: PopupStatePayload,
  effectiveGroups: DuplicateGroup[],
  callbacks: PopupRenderCallbacks
): void {
  if (isCommandQuery(ui.query)) {
    renderCommandPalette({
      contentPanel: shell.contentPanel,
      searchInput: shell.searchInput,
      isSidePanel: shell.isSidePanel,
      ui,
      data,
      effectiveGroups,
      actions: callbacks,
      onExecuteCommand: callbacks.onExecuteCommand,
      renderEmptyState,
      syncActiveVisual: () => updateKeyboardFocusVisual(shell, ui, false),
    });
    return;
  }

  ui.renderedCommands = [];

  const showWindowBadge = data.settings.scope === 'all-windows';
  const windowLabels = buildWindowLabelMap(data.allTabs, data.currentWindowId);
  const hasQuery = hasFuzzyTokens(ui.query);
  const dupCountMap = buildDuplicateCountByTabId(effectiveGroups);

  if (ui.view === 'duplicates') {
    const groupResults = getFilteredGroupResults(effectiveGroups, ui.query);
    const groups = groupResults.map((res) => res.group);
    const nodes: Node[] = [];

    if (groupResults.length > 0) {
      const closableInView = countTotalClosable(groups);
      nodes.push(
        el('div', { className: 'summary-line' }, [
          el('span', {
            text: `${countLabelPl(groupResults.length, ['grupa', 'grupy', 'grup'])} · ${closableInView} do zamknięcia`,
          }),
          el('span', { className: 'summary-line__hint', text: '↑↓ Enter · Del' }),
        ])
      );

      for (const result of groupResults) {
        const { group } = result;
        const isManualOverride = ui.keeperOverrides.has(group.key);
        nodes.push(
          createDuplicateCard({
            group,
            keeperReason: getKeeperReasonLabel(group, data.settings, isManualOverride),
            showWindowBadge,
            windowLabels,
            cardTitle: result.cardTitle,
            cardDisplayUrl: result.cardDisplayUrl,
            cardTitleMatchIndices: hasQuery ? result.cardTitleIndices : undefined,
            cardUrlMatchIndices: hasQuery ? result.cardUrlIndices : undefined,
            tabMatches: hasQuery ? result.tabMatches : undefined,
            onHighlight: (target) => callbacks.onHighlightGroup(target, data.currentWindowId),
            onCloseGroup: callbacks.onCloseGroup,
            onSwitchTab: callbacks.onSwitchTab,
            onCloseTab: callbacks.onCloseTab,
            onMakeKeeper: callbacks.onMakeKeeper,
          })
        );
      }
    } else if (!hasQuery) {
      nodes.push(
        renderEmptyState(
          'Brak duplikatów',
          'Pasek zakładek jest czysty. Wszystkie otwarte adresy w wybranym zakresie są unikalne.',
          'success'
        )
      );
    } else {
      nodes.push(
        renderEmptyState(
          'Brak pasujących duplikatów',
          `Żadna grupa duplikatów nie pasuje do frazy „${ui.query.trim()}”.`,
          'neutral'
        )
      );
    }

    if (hasQuery) {
      const matchingTabs = getFilteredTabResults(ui);
      if (matchingTabs.length > 0) {
        nodes.push(
          el('h2', {
            className: 'section-hint',
            text: `Pasujące otwarte karty (${matchingTabs.length})`,
          })
        );
        nodes.push(
          el(
            'ul',
            { className: 'tabs-list-card', attrs: { role: 'list' } },
            matchingTabs.map((match) =>
              createTabRow({
                tab: match.tab,
                duplicateCount: dupCountMap.get(match.tab.id),
                windowLabel: showWindowBadge ? windowLabels.get(match.tab.windowId) : undefined,
                titleMatchIndices: match.titleIndices,
                urlMatchIndices: match.urlIndices,
                onSwitch: callbacks.onSwitchTab,
                onClose: callbacks.onCloseTab,
              })
            )
          )
        );
      }
    }

    const extraInOtherWindows = data.allWindowsDuplicateCount - data.totalDuplicateCount;
    if (!hasQuery && data.settings.scope !== 'all-windows' && extraInOtherWindows > 0) {
      nodes.push(
        el('div', { className: 'other-windows-banner' }, [
          el('p', {
            className: 'other-windows-banner__text',
            text: `W innych oknach wykryto jeszcze ${countLabelPl(extraInOtherWindows, [
              'duplikat',
              'duplikaty',
              'duplikatów',
            ])}.`,
          }),
          createButton({
            label: 'Wszystkie okna',
            variant: 'bezeled',
            size: 'sm',
            onClick: () => callbacks.onSetScope('all-windows'),
          }),
        ])
      );
    }

    replaceContentNodes(shell, ui, nodes);
    return;
  }

  const filteredMatches = getFilteredTabResults(ui);
  if (filteredMatches.length === 0) {
    shell.contentPanel.replaceChildren(
      renderEmptyState(
        'Brak wyników',
        `Nie znaleziono otwartych kart pasujących do frazy „${ui.query.trim()}”.`,
        'neutral'
      )
    );
    ui.focusedRowIndex = -1;
    return;
  }

  const distinctWindowIds = Array.from(new Set(filteredMatches.map((m) => m.tab.windowId)));
  if (data.settings.scope === 'all-windows' && distinctWindowIds.length > 1) {
    const groupedByWindow = new Map<number, typeof filteredMatches>();
    for (const match of filteredMatches) {
      const list = groupedByWindow.get(match.tab.windowId);
      if (list) list.push(match);
      else groupedByWindow.set(match.tab.windowId, [match]);
    }

    const orderedWindowIds = Array.from(groupedByWindow.keys()).sort((a, b) => {
      if (a === data.currentWindowId) return -1;
      if (b === data.currentWindowId) return 1;
      return a - b;
    });

    const sectionNodes: Node[] = [];
    for (const winId of orderedWindowIds) {
      const winMatches = groupedByWindow.get(winId) ?? [];
      const baseLabel = windowLabels.get(winId) ?? 'Okno';
      const heading =
        baseLabel === 'Bieżące'
          ? `Bieżące okno (${winMatches.length})`
          : `${baseLabel} (${winMatches.length})`;
      const isCurrentWindow = winId === data.currentWindowId;
      sectionNodes.push(
        buildWindowSectionHeader(
          heading,
          isCurrentWindow ? buildGroupingActions(ui, data, callbacks) : null
        )
      );
      sectionNodes.push(
        el(
          'ul',
          { className: 'tabs-list-card', attrs: { role: 'list' } },
          winMatches.map((match) =>
            createTabRow({
              tab: match.tab,
              duplicateCount: dupCountMap.get(match.tab.id),
              titleMatchIndices: hasQuery ? match.titleIndices : undefined,
              urlMatchIndices: hasQuery ? match.urlIndices : undefined,
              onSwitch: callbacks.onSwitchTab,
              onClose: callbacks.onCloseTab,
            })
          )
        )
      );
    }

    replaceContentNodes(shell, ui, sectionNodes);
    return;
  }

  const currentWindowActions = buildGroupingActions(ui, data, callbacks);
  const listNodes: Node[] = [];
  if (currentWindowActions) {
    const currentCount = filteredMatches.filter(
      (match) => match.tab.windowId === data.currentWindowId
    ).length;
    listNodes.push(buildWindowSectionHeader(`Bieżące okno (${currentCount})`, currentWindowActions));
  }
  listNodes.push(
    el(
      'ul',
      { className: 'tabs-list-card', attrs: { role: 'list' } },
      filteredMatches.map((match) =>
        createTabRow({
          tab: match.tab,
          duplicateCount: dupCountMap.get(match.tab.id),
          windowLabel: showWindowBadge ? windowLabels.get(match.tab.windowId) : undefined,
          titleMatchIndices: hasQuery ? match.titleIndices : undefined,
          urlMatchIndices: hasQuery ? match.urlIndices : undefined,
          onSwitch: callbacks.onSwitchTab,
          onClose: callbacks.onCloseTab,
        })
      )
    )
  );
  replaceContentNodes(shell, ui, listNodes);
}

export function renderPopup(
  shell: PopupShell,
  ui: UiState,
  callbacks: PopupRenderCallbacks
): void {
  const data = ui.data;
  if (!data) {
    shell.contentPanel.replaceChildren(
      el('div', { className: 'empty-state' }, [
        el('p', { className: 'empty-state__desc', text: 'Wczytywanie zakładek…' }),
      ])
    );
    return;
  }

  const effectiveGroups = getEffectiveGroups(data, ui.keeperOverrides);
  const groupCount = effectiveGroups.length;
  const totalExtras = data.totalDuplicateCount;

  shell.dupTabCount.textContent = String(groupCount);
  shell.dupTabCount.className =
    groupCount > 0 ? 'view-tab__count view-tab__count--alert' : 'view-tab__count';
  shell.dupTabBtn.title =
    totalExtras > 0
      ? `${countLabelPl(groupCount, ['grupa', 'grupy', 'grup'])} (${countLabelPl(totalExtras, [
          'nadmiarowa kopia',
          'nadmiarowe kopie',
          'nadmiarowych kopii',
        ])})`
      : 'Brak duplikatów';
  shell.allTabCount.textContent = String(data.allTabs.length);

  const isDupView = ui.view === 'duplicates';
  shell.dupTabBtn.setAttribute('aria-selected', String(isDupView));
  shell.dupTabBtn.setAttribute('tabindex', isDupView ? '0' : '-1');
  shell.allTabBtn.setAttribute('aria-selected', String(!isDupView));
  shell.allTabBtn.setAttribute('tabindex', !isDupView ? '0' : '-1');
  shell.contentPanel.setAttribute(
    'aria-labelledby',
    isDupView ? 'tab-btn-duplicates' : 'tab-btn-all'
  );

  shell.scopeSelect.value = data.settings.scope;
  shell.scopeSelectWrap.classList.toggle(
    'footer-select-wrap--active',
    data.settings.scope === 'all-windows'
  );
  shell.autoDedupToggle.setChecked(data.settings.autoDedup.enabled);

  syncSearchDecorations(shell, ui.query);
  renderHeaderActions(shell, ui, data, effectiveGroups, callbacks);
  renderContent(shell, ui, data, effectiveGroups, callbacks);
}
