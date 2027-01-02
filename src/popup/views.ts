import {
  buildWindowLabelMap,
  countTotalClosable,
  getDomainCloseSummary,
  getKeeperReasonLabel,
  isProtectedTab,
} from '../shared/dedup';
import { planDomainGroups } from '../shared/domain-grouping';
import { getLocale, getScopeLabel, t, tCount, type ResolvedLocale } from '../shared/i18n';
import {
  getActivePositiveOlderFilter,
  getMatchedStaleThresholdDays,
  parseSearchQuery,
  type ParsedSearchQuery,
  type SearchFilterToken,
} from '../shared/search-query';
import { getSelectionSummary } from '../shared/selection';
import {
  WINDOW_ID_NONE,
  type AutoSnapshot,
  type DedupScope,
  type DuplicateGroup,
  type PopupStatePayload,
  type TabSnapshot,
} from '../shared/types';
import { isOptionsPageUrl, isSavableTabUrl } from '../shared/url-normalizer';
import {
  createBulkBar,
  type BulkBarCallbacks,
  type BulkBarController,
} from '../ui/components/bulk-bar';
import { createButton } from '../ui/components/button';
import { createBrandAppIcon, createIcon, el } from '../ui/components/dom';
import { createDuplicateCard } from '../ui/components/duplicate-card';
import {
  attachSegmentedIndicator,
  type SegmentedIndicatorController,
} from '../ui/components/tab-indicator';
import { createTabRow } from '../ui/components/tab-row';
import { createToggleRow, type ToggleRowController } from '../ui/components/toggle-switch';
import {
  buildAllViewSections,
  createCollapsibleGroupHeader,
  createCollapsibleWindowHeader,
  getVisibleAllTabIds,
} from './all-groups';
import { renderCommandPalette, setComboboxAria } from './command-palette';
import { isCommandQuery, type CommandActions, type CommandItem } from './commands';
import { buildFilterMenuModel, renderFilterPopover, type FilterMenuCallbacks } from './filter-menu';
import { buildMoveMenuModel, renderMovePopover } from './move-menu';
import { renderHistoryView } from './history-view';
import { renderSavedView } from './saved-view';
import type { EmptyStateIcon } from './snapshots-view';
import { createStaleAgePill } from './stale-view';
import {
  buildDuplicateCountByTabId,
  getEffectiveGroups,
  getFilteredGroupResults,
  getFilteredTabResults,
  getRemainingMatchingTabs,
  getTabSearchQuery,
  getVisibleTabIds,
  pruneExpandedSnapshots,
  type SavedSubView,
  type UiState,
} from './state';

const SCOPE_ORDER: readonly DedupScope[] = ['window', 'tab-group', 'all-windows'];

export interface PopupShell {
  isSidePanel: boolean;
  renderedLocale: ResolvedLocale;
  headerRight: HTMLElement;
  searchWrap: HTMLElement;
  searchLabel: HTMLLabelElement;
  searchIconWrap: HTMLElement;
  searchInput: HTMLInputElement;
  searchKbd: HTMLElement;
  searchClearBtn: HTMLButtonElement;
  filterBtn: HTMLButtonElement;
  filterBtnBadge: HTMLElement;
  filterPopover: HTMLElement;
  filterMenuCallbacks: FilterMenuCallbacks;
  searchFilterChips: HTMLElement;
  onRemoveFilter: (filter: SearchFilterToken, index: number, viaKeyboard: boolean) => void;
  tabsBar: HTMLElement;
  tabsIndicator: SegmentedIndicatorController;
  dupTabBtn: HTMLButtonElement;
  allTabBtn: HTMLButtonElement;
  savedTabBtn: HTMLButtonElement;
  historyTabBtn: HTMLButtonElement;
  dupTabLabel: HTMLElement;
  allTabLabel: HTMLElement;
  savedTabLabel: HTMLElement;
  historyTabLabel: HTMLElement;
  allTabLabelText: Text;
  allTabSr: HTMLElement;
  savedTabLabelText: Text;
  savedTabSr: HTMLElement;
  historyTabLabelText: Text;
  historyTabSr: HTMLElement;
  dupTabCount: HTMLElement;
  allTabCount: HTMLElement;
  savedTabCount: HTMLElement;
  historyTabCount: HTMLElement;
  contentPanel: HTMLElement;
  bulkBar: BulkBarController;
  movePopover: HTMLElement;
  sortPopover: HTMLElement;
  kbdHintsBar: HTMLElement | null;
  scopeSelect: HTMLSelectElement;
  scopeSelectLabel: HTMLLabelElement;
  scopeSelectWrap: HTMLElement;
  autoDedupToggle: ToggleRowController;
  settingsBtn: HTMLButtonElement;
  syncBottomChromeOffset: () => void;
}

export interface PopupRenderCallbacks extends CommandActions {
  onMoveSelectedToWindow: (targetWindowId: number, windowLabel: string) => void;
  onMoveSelectedToGroup: (groupId: number, groupTitle: string) => void;
  onOpenWindowSort: (windowId: number, label: string, triggerEl: HTMLButtonElement) => void;
  onOpenGroupSort: (
    windowId: number,
    groupId: number,
    label: string,
    triggerEl: HTMLButtonElement
  ) => void;
  onHighlightGroup: (group: DuplicateGroup, currentWindowId: number) => void;
  onCloseGroup: (group: DuplicateGroup) => void;
  onIgnoreGroup: (group: DuplicateGroup) => void;
  onSwitchTab: (tab: TabSnapshot) => void;
  onCloseTab: (tab: TabSnapshot) => void;
  onDiscardTab: (tab: TabSnapshot) => void;
  onCopyTabUrl: (tab: TabSnapshot) => void;
  onMakeKeeper: (group: DuplicateGroup, tab: TabSnapshot) => void;
  onToggleSelect: (tab: TabSnapshot, rangeSelect: boolean) => void;
  onExecuteCommand: (command: CommandItem) => void;
  onDeleteUndoBatch: (batchId: string) => void;
  onRequestClearHistory: () => void;
  onCancelClearHistory: () => void;
  onRestoreSavedSession: (
    sessionId: string,
    options?: { tabIds?: string[]; openInNewWindow?: boolean }
  ) => void;
  onStartRenameSession: (sessionId: string) => void;
  onCommitRenameSession: (sessionId: string, nextTitle: string) => void;
  onCancelRenameSession: () => void;
  onDeleteSavedSession: (sessionId: string) => void;
  onSwitchSavedSubView: (subView: SavedSubView, focusTabButton?: boolean) => void;
  onEnableAutoSnapshots: () => void;
  onOpenAutoSnapshotSettings: () => void;
  onRequestClearSnapshots: () => void;
  onCancelClearSnapshots: () => void;
  onClearAutoSnapshots: () => void;
  onToggleSnapshotExpand: (snapshotId: string) => void;
  onRestoreSnapshot: (
    snapshotId: string,
    options?: {
      windowIndex?: number;
      tabId?: string;
      target?: 'new-window' | 'current-window';
    }
  ) => void;
  onPromoteSnapshot: (snapshotId: string, windowIndex?: number) => void;
  onExportSnapshot: (snapshot: AutoSnapshot) => void;
  onDeleteSnapshot: (snapshotId: string) => void;
  onToggleSkipAlreadyOpen: (enabled: boolean) => void;
  onToggleLazyRestore: (enabled: boolean) => void;
  onToggleWindowCollapse: (windowId: number) => void;
  onToggleGroupCollapse: (groupId: number) => void;
  onUpdateWindowRenameDraft: (draft: string) => void;
  onCommitRenameWindow: (windowId: number, nextName: string, viaKeyboard?: boolean) => void;
  onCancelRenameWindow: () => void;
}

function buildKbdHintsContent(): HTMLElement[] {
  const isMac = /mac/i.test(navigator.userAgent);
  const item = (key: string, label: string) =>
    el('span', { className: 'kbd-hints-bar__item' }, [
      el('kbd', { className: 'kbd-hints-bar__key', text: key }),
      el('span', { text: label }),
    ]);
  return [
    item('↵', t('popup.kbdHints.switch')),
    item('Space', t('popup.kbdHints.select')),
    item(isMac ? '⌘K' : 'Ctrl+K', t('popup.kbdHints.search')),
    item('>', t('popup.kbdHints.commands')),
  ];
}

export function createPopupShell(
  root: HTMLElement,
  isSidePanel: boolean,
  onToggleAutoDedup: (checked: boolean) => void,
  onOpenOptions: () => void,
  bulkBarCallbacks: BulkBarCallbacks,
  onRemoveFilter: (filter: SearchFilterToken, index: number, viaKeyboard: boolean) => void,
  filterMenuCallbacks: FilterMenuCallbacks
): PopupShell {
  const headerRight = el('div', { className: 'popup-header__right' });

  const searchInput = el('input', {
    id: 'tab-search',
    className: 'popup-search__input',
    title: t('popup.searchTitle'),
    attrs: {
      type: 'search',
      placeholder: t('popup.searchPlaceholder'),
      autocomplete: 'off',
      spellcheck: 'false',
    },
  });

  const searchLabel = el('label', {
    className: 'visually-hidden',
    text: t('popup.searchLabel'),
    attrs: { for: 'tab-search' },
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
      title: t('popup.searchClearTitle'),
      attrs: {
        type: 'button',
        'aria-label': t('popup.searchClearAria'),
        hidden: true,
      },
    },
    [createIcon('x', 13)]
  );

  const filterBtnBadge = el('span', {
    className: 'popup-search__filter-badge',
    attrs: { 'aria-hidden': 'true', hidden: true },
  });

  const filterBtn = el(
    'button',
    {
      id: 'search-filter-trigger',
      className: 'popup-search__filter',
      title: t('popup.filterBtnTitle'),
      attrs: {
        type: 'button',
        popovertarget: 'search-filter-popover',
        'aria-expanded': 'false',
        'aria-label': t('popup.filterBtnAria'),
      },
    },
    [createIcon('filter', 13), filterBtnBadge]
  );

  const filterPopover = el('div', {
    id: 'search-filter-popover',
    className: 'filter-popover',
    attrs: {
      popover: 'auto',
      role: 'region',
      'aria-label': t('popup.filterMenuAria'),
    },
  });

  const dupTabCount = el('span', { className: 'view-tab__count', text: '0' });
  const allTabCount = el('span', { className: 'view-tab__count', text: '0' });
  const savedTabCount = el('span', { className: 'view-tab__count', text: '0' });
  const historyTabCount = el('span', { className: 'view-tab__count', text: '0' });

  const dupTabLabel = el('span', {
    className: 'view-tab__label',
    text: t('popup.tabDuplicates'),
    attrs: { 'data-text': t('popup.tabDuplicates') },
  });
  const allTabLabelText = document.createTextNode(t('popup.tabAll'));
  const allTabSr = el('span', { className: 'visually-hidden', text: t('popup.tabAllSr') });
  const allTabLabel = el(
    'span',
    { className: 'view-tab__label', attrs: { 'data-text': t('popup.tabAll') } },
    [allTabLabelText, allTabSr]
  );
  const savedTabLabelText = document.createTextNode(t('popup.tabSaved'));
  const savedTabSr = el('span', { className: 'visually-hidden', text: t('popup.tabSavedSr') });
  const savedTabLabel = el(
    'span',
    { className: 'view-tab__label', attrs: { 'data-text': t('popup.tabSaved') } },
    [savedTabLabelText, savedTabSr]
  );
  const historyTabLabelText = document.createTextNode(t('popup.tabHistory'));
  const historyTabSr = el('span', {
    className: 'visually-hidden',
    text: t('popup.tabHistorySr'),
  });
  const historyTabLabel = el(
    'span',
    { className: 'view-tab__label', attrs: { 'data-text': t('popup.tabHistory') } },
    [historyTabLabelText, historyTabSr]
  );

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
    [dupTabLabel, dupTabCount]
  );

  const allTabBtn = el(
    'button',
    {
      id: 'tab-btn-all',
      className: 'segmented-control__item view-tab',
      title: t('popup.tabAllTitle'),
      attrs: {
        type: 'button',
        role: 'tab',
        'aria-selected': 'false',
        'aria-controls': 'popup-panel',
        tabindex: '-1',
      },
    },
    [allTabLabel, allTabCount]
  );

  const savedTabBtn = el(
    'button',
    {
      id: 'tab-btn-saved',
      className: 'segmented-control__item view-tab',
      title: t('popup.tabSavedTitle'),
      attrs: {
        type: 'button',
        role: 'tab',
        'aria-selected': 'false',
        'aria-controls': 'popup-panel',
        tabindex: '-1',
      },
    },
    [savedTabLabel, savedTabCount]
  );

  const historyTabBtn = el(
    'button',
    {
      id: 'tab-btn-history',
      className: 'segmented-control__item view-tab',
      title: t('popup.tabHistoryTitle'),
      attrs: {
        type: 'button',
        role: 'tab',
        'aria-selected': 'false',
        'aria-controls': 'popup-panel',
        tabindex: '-1',
      },
    },
    [historyTabLabel, historyTabCount]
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
      title: t('popup.scopeTitle'),
      attrs: { name: 'scope' },
    },
    SCOPE_ORDER.map((value) => el('option', { text: getScopeLabel(value), attrs: { value } }))
  );

  const scopeSelectLabel = el('label', {
    className: 'visually-hidden',
    text: t('popup.scopeTitle'),
    attrs: { for: 'footer-scope-select' },
  });

  const scopeSelectWrap = el('div', { className: 'footer-select-wrap' }, [
    scopeSelectLabel,
    scopeSelect,
    el('span', { className: 'footer-select-wrap__icon', attrs: { 'aria-hidden': 'true' } }, [
      createIcon('chevron-down', 13),
    ]),
  ]);

  const autoDedupToggle = createToggleRow({
    id: 'quick-auto-dedup',
    label: t('popup.autoDedupLabel'),
    checked: false,
    compact: true,
    onChange: onToggleAutoDedup,
  });
  autoDedupToggle.element.title = t('popup.autoDedupTitle');
  autoDedupToggle.input.title = t('popup.autoDedupTitle');

  const header = el('header', { className: 'popup-header' }, [
    el('div', { className: 'popup-brand' }, [
      createBrandAppIcon(24, 'popup-brand__icon'),
      el('h1', { className: 'popup-brand__title', text: 'TabEcho' }),
    ]),
    headerRight,
  ]);

  const searchWrap = el('div', { className: 'popup-search' }, [
    searchLabel,
    searchIconWrap,
    searchInput,
    searchKbd,
    searchClearBtn,
    filterBtn,
    filterPopover,
  ]);

  const searchFilterChips = el('ul', {
    className: 'search-filter-chips',
    attrs: {
      role: 'list',
      'aria-label': t('popup.filterChipsAria'),
      hidden: true,
    },
  });

  const tabsBar = el(
    'div',
    {
      className: 'segmented-control view-tabs',
      attrs: { role: 'tablist', 'aria-label': t('popup.tabListAria') },
    },
    [dupTabBtn, allTabBtn, savedTabBtn, historyTabBtn]
  );
  const tabsIndicator = attachSegmentedIndicator(tabsBar);

  const controlsStrip = el('div', { className: 'popup-controls' }, [
    searchWrap,
    searchFilterChips,
    tabsBar,
  ]);

  const settingsBtn = createButton({
    icon: 'settings',
    iconSize: 16,
    variant: 'icon',
    size: 'sm',
    title: t('popup.openOptions'),
    ariaLabel: t('popup.openOptions'),
    onClick: onOpenOptions,
  });

  const bulkBar = createBulkBar(bulkBarCallbacks);
  const movePopover = el('div', {
    id: 'move-menu-popover',
    className: 'move-popover',
    attrs: {
      popover: 'auto',
      role: 'menu',
      'aria-label': t('bulk.moveMenuAria'),
    },
  });
  const sortPopover = el('div', {
    id: 'sort-menu-popover',
    className: 'move-popover sort-popover',
    attrs: {
      popover: 'auto',
      role: 'menu',
      'aria-label': t('sort.menuAria'),
    },
  });
  const kbdHintsBar = isSidePanel
    ? el(
        'div',
        { className: 'kbd-hints-bar', attrs: { 'aria-hidden': 'true' } },
        buildKbdHintsContent()
      )
    : null;

  const footer = el('footer', { className: 'popup-footer' }, [
    scopeSelectWrap,
    el('div', { className: 'popup-footer__right' }, [autoDedupToggle.element, settingsBtn]),
  ]);

  if (kbdHintsBar) {
    root.append(
      header,
      controlsStrip,
      contentPanel,
      bulkBar.element,
      movePopover,
      sortPopover,
      kbdHintsBar,
      footer
    );
  } else {
    root.append(
      header,
      controlsStrip,
      contentPanel,
      bulkBar.element,
      movePopover,
      sortPopover,
      footer
    );
  }

  const syncBottomChromeOffset = () => {
    const bulkHeight = bulkBar.element.hidden ? 0 : bulkBar.element.offsetHeight;
    const hintsHeight = kbdHintsBar ? kbdHintsBar.offsetHeight : 0;
    const footerHeight = footer.offsetHeight || 46;
    const offset = Math.ceil(footerHeight + hintsHeight + bulkHeight + 10);
    document.documentElement.style.setProperty('--toast-bottom-offset', `${offset}px`);
  };

  if (typeof ResizeObserver !== 'undefined') {
    const resizeObserver = new ResizeObserver(syncBottomChromeOffset);
    resizeObserver.observe(footer);
    resizeObserver.observe(bulkBar.element);
    if (kbdHintsBar) {
      resizeObserver.observe(kbdHintsBar);
    }
  }
  syncBottomChromeOffset();

  return {
    isSidePanel,
    renderedLocale: getLocale(),
    headerRight,
    searchWrap,
    searchLabel,
    searchIconWrap,
    searchInput,
    searchKbd,
    searchClearBtn,
    filterBtn,
    filterBtnBadge,
    filterPopover,
    filterMenuCallbacks,
    searchFilterChips,
    onRemoveFilter,
    tabsBar,
    tabsIndicator,
    dupTabBtn,
    allTabBtn,
    savedTabBtn,
    historyTabBtn,
    dupTabLabel,
    allTabLabel,
    savedTabLabel,
    historyTabLabel,
    allTabLabelText,
    allTabSr,
    savedTabLabelText,
    savedTabSr,
    historyTabLabelText,
    historyTabSr,
    dupTabCount,
    allTabCount,
    savedTabCount,
    historyTabCount,
    contentPanel,
    bulkBar,
    movePopover,
    sortPopover,
    kbdHintsBar,
    scopeSelect,
    scopeSelectLabel,
    scopeSelectWrap,
    autoDedupToggle,
    settingsBtn,
    syncBottomChromeOffset,
  };
}

export function syncPopupShellLocale(shell: PopupShell): void {
  const current = getLocale();
  if (shell.renderedLocale === current) return;
  shell.renderedLocale = current;

  shell.searchLabel.textContent = t('popup.searchLabel');
  shell.searchInput.placeholder = t('popup.searchPlaceholder');
  shell.searchInput.title = t('popup.searchTitle');
  shell.searchClearBtn.title = t('popup.searchClearTitle');
  shell.searchClearBtn.setAttribute('aria-label', t('popup.searchClearAria'));
  shell.filterBtn.title = t('popup.filterBtnTitle');
  shell.filterPopover.setAttribute('aria-label', t('popup.filterMenuAria'));
  shell.searchFilterChips.setAttribute('aria-label', t('popup.filterChipsAria'));
  delete shell.searchFilterChips.dataset.filtersSig;
  shell.tabsBar.setAttribute('aria-label', t('popup.tabListAria'));
  shell.dupTabLabel.textContent = t('popup.tabDuplicates');
  shell.dupTabLabel.dataset.text = t('popup.tabDuplicates');
  shell.allTabBtn.title = t('popup.tabAllTitle');
  shell.allTabLabelText.nodeValue = t('popup.tabAll');
  shell.allTabLabel.dataset.text = t('popup.tabAll');
  shell.allTabSr.textContent = t('popup.tabAllSr');
  shell.savedTabBtn.title = t('popup.tabSavedTitle');
  shell.savedTabLabelText.nodeValue = t('popup.tabSaved');
  shell.savedTabLabel.dataset.text = t('popup.tabSaved');
  shell.savedTabSr.textContent = t('popup.tabSavedSr');
  shell.historyTabBtn.title = t('popup.tabHistoryTitle');
  shell.historyTabLabelText.nodeValue = t('popup.tabHistory');
  shell.historyTabLabel.dataset.text = t('popup.tabHistory');
  shell.historyTabSr.textContent = t('popup.tabHistorySr');
  shell.scopeSelectLabel.textContent = t('popup.scopeTitle');
  shell.scopeSelect.title = t('popup.scopeTitle');
  for (const option of Array.from(shell.scopeSelect.options)) {
    const scope = option.value as DedupScope;
    if (SCOPE_ORDER.includes(scope)) {
      option.textContent = getScopeLabel(scope);
    }
  }
  shell.autoDedupToggle.element.title = t('popup.autoDedupTitle');
  shell.autoDedupToggle.input.title = t('popup.autoDedupTitle');
  const toggleLabel = shell.autoDedupToggle.element.querySelector('.toggle-row__label');
  if (toggleLabel) {
    toggleLabel.textContent = t('popup.autoDedupLabel');
  }
  shell.settingsBtn.title = t('popup.openOptions');
  shell.settingsBtn.setAttribute('aria-label', t('popup.openOptions'));
  if (shell.kbdHintsBar) {
    shell.kbdHintsBar.replaceChildren(...buildKbdHintsContent());
  }
  shell.bulkBar.refreshLocale();
  shell.movePopover.setAttribute('aria-label', t('bulk.moveMenuAria'));
  shell.sortPopover.setAttribute('aria-label', t('sort.menuAria'));
  shell.tabsIndicator.sync({ instant: true });
}

function isPopoverOpen(el: HTMLElement): boolean {
  try {
    return el.matches(':popover-open');
  } catch {
    return false;
  }
}

export function syncSearchDecorations(
  shell: PopupShell,
  query: string,
  precomputedParsed?: ParsedSearchQuery
): void {
  const hasQuery = query.length > 0;
  shell.searchKbd.hidden = hasQuery;
  shell.searchClearBtn.hidden = !hasQuery;

  const commandMode = isCommandQuery(query);
  const nextMode = commandMode ? 'command' : 'search';
  shell.searchWrap.classList.toggle('popup-search--command', commandMode);
  shell.filterBtn.hidden = commandMode;
  if (!commandMode) {
    setComboboxAria(shell.searchInput, false);
  }
  if (shell.searchIconWrap.dataset.mode !== nextMode) {
    shell.searchIconWrap.dataset.mode = nextMode;
    shell.searchIconWrap.replaceChildren(createIcon(commandMode ? 'terminal' : 'search', 13));
  }

  if (commandMode) {
    shell.searchWrap.classList.remove('popup-search--filtered');
    shell.filterBtn.classList.remove('popup-search__filter--active');
    shell.filterBtnBadge.hidden = true;
    shell.filterBtn.setAttribute('aria-label', t('popup.filterBtnAria'));
    if (isPopoverOpen(shell.filterPopover)) {
      try {
        (shell.filterPopover as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
      } catch {
        // Ignore if popover API is unsupported
      }
    }
    delete shell.searchFilterChips.dataset.filtersSig;
    shell.searchFilterChips.replaceChildren();
    shell.searchFilterChips.hidden = true;
    return;
  }

  const parsed = precomputedParsed ?? parseSearchQuery(query);
  const filterCount = parsed.filters.length;
  const hasFilters = filterCount > 0;
  shell.searchWrap.classList.toggle('popup-search--filtered', hasFilters);
  shell.filterBtn.classList.toggle('popup-search__filter--active', hasFilters);
  shell.filterBtnBadge.hidden = !hasFilters;
  shell.filterBtnBadge.textContent = hasFilters ? String(filterCount) : '';
  shell.filterBtn.setAttribute(
    'aria-label',
    hasFilters ? t('popup.filterBtnActiveAria', { count: filterCount }) : t('popup.filterBtnAria')
  );

  if (!hasFilters) {
    delete shell.searchFilterChips.dataset.filtersSig;
    shell.searchFilterChips.replaceChildren();
    shell.searchFilterChips.hidden = true;
    return;
  }

  const nextSig = `${getLocale()}|${parsed.filters.map((f) => `${f.start}:${f.end}:${f.raw}`).join('|')}`;
  if (shell.searchFilterChips.dataset.filtersSig === nextSig) {
    shell.searchFilterChips.hidden = false;
    return;
  }
  shell.searchFilterChips.dataset.filtersSig = nextSig;

  const chips = parsed.filters.map((filter, index) => {
    const removeLabel = t('popup.removeFilterAria', { filter: filter.raw });
    const chip = el(
      'button',
      {
        className: filter.negated
          ? 'search-filter-chip search-filter-chip--negated'
          : 'search-filter-chip',
        title: removeLabel,
        attrs: {
          type: 'button',
          'aria-label': removeLabel,
          'data-filter-raw': filter.raw,
        },
      },
      [el('span', { text: filter.raw }), createIcon('x', 11)]
    );
    chip.addEventListener('click', (event) =>
      shell.onRemoveFilter(filter, index, event.detail === 0)
    );
    return el('li', {}, [chip]);
  });

  shell.searchFilterChips.replaceChildren(...chips);
  shell.searchFilterChips.hidden = false;
}

export function getRenderedRows(shell: PopupShell): HTMLElement[] {
  return Array.from(
    shell.contentPanel.querySelectorAll<HTMLElement>(
      '.tab-row[data-tab-id], .saved-row[data-session-id][data-saved-tab-id], .snapshot-row[data-snapshot-id][data-snapshot-tab-id], .history-row[data-batch-id][data-record-id], .command-row[data-command-id]'
    )
  );
}

export function updateKeyboardFocusVisual(shell: PopupShell, ui: UiState, scroll = false): void {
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
  tone: 'success' | 'neutral' = 'success',
  icon?: EmptyStateIcon
): HTMLElement {
  const iconName = icon ?? (tone === 'success' ? 'sparkles' : 'search');
  return el('div', { className: 'empty-state' }, [
    el(
      'div',
      {
        className:
          tone === 'success' ? 'empty-state__icon' : 'empty-state__icon empty-state__icon--neutral',
      },
      [createIcon(iconName, 18)]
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
        label: t('popup.closeAllLabel', { count: closableTotal }),
        icon: 'trash',
        variant: 'danger-solid',
        size: 'sm',
        disabled: ui.busy,
        ariaLabel: t('popup.closeAllAria', { count: closableTotal }),
        onClick: callbacks.onCloseAll,
      })
    );
  } else {
    children.push(
      el('span', { className: 'pill pill--success' }, [
        createIcon('check', 11),
        el('span', { text: t('popup.cleanPill') }),
      ])
    );
  }

  const isPinnedSidePanel = shell.isSidePanel && data.settings.openSurface === 'sidepanel';
  const sidePanelTitle = shell.isSidePanel
    ? isPinnedSidePanel
      ? t('popup.sidePanelPinnedTitle')
      : t('popup.sidePanelSetDefaultTitle')
    : t('popup.sidePanelOpenTitle');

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
        label: t('popup.ungroupLabel'),
        icon: 'ungroup',
        variant: 'ghost',
        size: 'xs',
        disabled: ui.busy,
        title: t('popup.ungroupTitle', { count: tCount(groupedTabCount, 'tab') }),
        onClick: () => callbacks.onUngroupAll(windowId),
      })
    );
  }
  buttons.push(
    createButton({
      label:
        domainCount > 0
          ? t('popup.groupByDomainCountLabel', { count: domainCount })
          : t('popup.groupByDomainLabel'),
      icon: 'folder',
      variant: 'bezeled',
      size: 'xs',
      disabled: ui.busy || domainCount === 0,
      title:
        domainCount > 0
          ? t('popup.groupByDomainTitle', { count: tCount(domainCount, 'group') })
          : t('popup.groupByDomainDisabledTitle', {
              min: data.settings.domainGrouping.minTabsPerDomain,
            }),
      onClick: () => callbacks.onGroupByDomain(windowId),
    })
  );

  return el('div', { className: 'section-header__actions' }, buttons);
}

interface SavedRowFocus {
  rowId?: string;
  tabId?: string;
  sessionId?: string;
  savedTabId?: string;
  snapshotId?: string;
  snapshotTabId?: string;
  snapshotAction?: string;
  savedSubview?: string;
  batchId?: string;
  recordId?: string;
  historyAction?: string;
  savedAction?: string;
  allAction?: string;
  allWindowToggle?: string;
  allWindowRename?: string;
  allWindowReplace?: string;
  allWindowSort?: string;
  allGroupToggle?: string;
  allGroupSort?: string;
  allGroupSleep?: string;
  dupAction?: string;
  selector: string;
}

function captureRowFocus(contentPanel: HTMLElement): SavedRowFocus | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !contentPanel.contains(active)) {
    return null;
  }
  const savedSubview = active.dataset.savedSubview;
  if (savedSubview) {
    return { savedSubview, selector: `[data-saved-subview="${CSS.escape(savedSubview)}"]` };
  }
  const snapshotAction = active.dataset.snapshotAction;
  if (snapshotAction) {
    const snapshotId = active.dataset.snapshotId;
    const selector = snapshotId
      ? `[data-snapshot-action="${CSS.escape(snapshotAction)}"][data-snapshot-id="${CSS.escape(snapshotId)}"]`
      : `[data-snapshot-action="${CSS.escape(snapshotAction)}"]`;
    return { snapshotAction, snapshotId, selector };
  }
  const allWindowToggle = active.dataset.allWindowToggle;
  if (allWindowToggle) {
    return {
      allWindowToggle,
      selector: `[data-all-window-toggle="${CSS.escape(allWindowToggle)}"]`,
    };
  }
  const allWindowRename = active.dataset.allWindowRename;
  if (allWindowRename) {
    return {
      allWindowRename,
      selector: `[data-all-window-rename="${CSS.escape(allWindowRename)}"]`,
    };
  }
  const allWindowReplace = active.dataset.allWindowReplace;
  if (allWindowReplace) {
    return {
      allWindowReplace,
      selector: `[data-all-window-replace="${CSS.escape(allWindowReplace)}"]`,
    };
  }
  const allWindowSort = active.dataset.allWindowSort;
  if (allWindowSort) {
    return {
      allWindowSort,
      selector: `[data-all-window-sort="${CSS.escape(allWindowSort)}"]`,
    };
  }
  const allGroupSort = active.dataset.allGroupSort;
  if (allGroupSort) {
    return {
      allGroupSort,
      selector: `[data-all-group-sort="${CSS.escape(allGroupSort)}"]`,
    };
  }
  const allGroupToggle = active.dataset.allGroupToggle;
  if (allGroupToggle) {
    return {
      allGroupToggle,
      selector: `[data-all-group-toggle="${CSS.escape(allGroupToggle)}"]`,
    };
  }
  const allGroupSleep = active.dataset.allGroupSleep;
  if (allGroupSleep) {
    return {
      allGroupSleep,
      selector: `[data-all-group-sleep="${CSS.escape(allGroupSleep)}"]`,
    };
  }
  const allAction = active.dataset.allAction;
  if (allAction) {
    return { allAction, selector: `[data-all-action="${CSS.escape(allAction)}"]` };
  }
  const dupAction = active.dataset.dupAction;
  if (dupAction) {
    return { dupAction, selector: `[data-dup-action="${CSS.escape(dupAction)}"]` };
  }
  const historyAction = active.dataset.historyAction;
  if (historyAction) {
    return { historyAction, selector: `[data-history-action="${CSS.escape(historyAction)}"]` };
  }
  const savedAction = active.dataset.savedAction;
  if (savedAction) {
    const sessionId = active.dataset.sessionId;
    const selector = sessionId
      ? `[data-saved-action="${CSS.escape(savedAction)}"][data-session-id="${CSS.escape(sessionId)}"]`
      : `[data-saved-action="${CSS.escape(savedAction)}"]`;
    return { savedAction, sessionId, selector };
  }
  const row = active.closest<HTMLElement>(
    '.tab-row[data-tab-id], .saved-row[data-session-id][data-saved-tab-id], .snapshot-row[data-snapshot-id][data-snapshot-tab-id], .history-row[data-batch-id][data-record-id]'
  );
  if (!row) return null;

  const rowId = row.id || undefined;
  const tabId = row.dataset.tabId;
  const sessionId = row.dataset.sessionId;
  const savedTabId = row.dataset.savedTabId;
  const snapshotId = row.dataset.snapshotId;
  const snapshotTabId = row.dataset.snapshotTabId;
  const batchId = row.dataset.batchId;
  const recordId = row.dataset.recordId;
  if (
    !tabId &&
    (!sessionId || !savedTabId) &&
    (!snapshotId || !snapshotTabId) &&
    (!batchId || !recordId)
  ) {
    return null;
  }

  if (active.matches('.tab-row__checkbox')) {
    return {
      rowId,
      tabId,
      sessionId,
      savedTabId,
      batchId,
      recordId,
      selector: '.tab-row__checkbox',
    };
  }
  if (active.matches('.tab-row__action-sleep')) {
    return {
      rowId,
      tabId,
      sessionId,
      savedTabId,
      batchId,
      recordId,
      selector: '.tab-row__action-sleep',
    };
  }
  if (active.matches('.tab-row__action-copy')) {
    return {
      rowId,
      tabId,
      sessionId,
      savedTabId,
      batchId,
      recordId,
      selector: '.tab-row__action-copy',
    };
  }
  if (active.matches('.tab-row__action-keep')) {
    return {
      rowId,
      tabId,
      sessionId,
      savedTabId,
      batchId,
      recordId,
      selector: '.tab-row__action-keep',
    };
  }
  if (active.matches('.tab-row__action-close')) {
    return {
      rowId,
      tabId,
      sessionId,
      savedTabId,
      batchId,
      recordId,
      selector: '.tab-row__action-close',
    };
  }
  return {
    rowId,
    tabId,
    sessionId,
    savedTabId,
    snapshotId,
    snapshotTabId,
    batchId,
    recordId,
    selector: '.tab-row__main',
  };
}

function restoreRowFocus(contentPanel: HTMLElement, saved: SavedRowFocus | null): boolean {
  if (!saved) return false;
  if (saved.allGroupSleep) {
    const sleepBtn = contentPanel.querySelector<HTMLElement>(saved.selector);
    if (sleepBtn && !sleepBtn.hasAttribute('disabled')) {
      sleepBtn.focus({ preventScroll: true });
      return true;
    }
    const fallbackToggle = contentPanel.querySelector<HTMLElement>(
      `[data-all-group-toggle="${CSS.escape(saved.allGroupSleep)}"]`
    );
    if (fallbackToggle && !fallbackToggle.hasAttribute('disabled')) {
      fallbackToggle.focus({ preventScroll: true });
      return true;
    }
    return false;
  }
  if (
    saved.allWindowToggle ||
    saved.allWindowRename ||
    saved.allWindowReplace ||
    saved.allWindowSort ||
    saved.allGroupSort ||
    saved.allGroupToggle ||
    saved.allAction ||
    saved.dupAction ||
    saved.historyAction ||
    saved.savedAction ||
    saved.savedSubview ||
    saved.snapshotAction
  ) {
    const actionBtn = contentPanel.querySelector<HTMLElement>(saved.selector);
    if (!actionBtn || actionBtn.hasAttribute('disabled')) return false;
    actionBtn.focus({ preventScroll: true });
    return true;
  }
  let row: HTMLElement | null = null;
  if (saved.rowId) {
    row = contentPanel.querySelector<HTMLElement>(`#${CSS.escape(saved.rowId)}`);
  }
  if (!row && saved.tabId) {
    row = contentPanel.querySelector<HTMLElement>(
      `.tab-row[data-tab-id="${CSS.escape(saved.tabId)}"]`
    );
  }
  if (!row && saved.sessionId && saved.savedTabId) {
    row = contentPanel.querySelector<HTMLElement>(
      `.saved-row[data-session-id="${CSS.escape(saved.sessionId)}"][data-saved-tab-id="${CSS.escape(saved.savedTabId)}"]`
    );
  }
  if (!row && saved.snapshotId && saved.snapshotTabId) {
    row = contentPanel.querySelector<HTMLElement>(
      `.snapshot-row[data-snapshot-id="${CSS.escape(saved.snapshotId)}"][data-snapshot-tab-id="${CSS.escape(saved.snapshotTabId)}"]`
    );
  }
  if (!row && saved.batchId && saved.recordId) {
    row = contentPanel.querySelector<HTMLElement>(
      `.history-row[data-batch-id="${CSS.escape(saved.batchId)}"][data-record-id="${CSS.escape(saved.recordId)}"]`
    );
  }
  if (!row) return false;
  const target =
    row.querySelector<HTMLElement>(saved.selector) ??
    row.querySelector<HTMLElement>('.tab-row__main');
  if (!target) return false;
  target.focus({ preventScroll: true });
  return true;
}

function replaceContentNodes(shell: PopupShell, ui: UiState, nodes: Node[]): void {
  const activeEl = document.activeElement;
  const hadRenameFocus =
    activeEl instanceof HTMLElement &&
    activeEl.matches('.saved-card__title-input, .window-header__title-input') &&
    shell.contentPanel.contains(activeEl);
  const hadContentFocus =
    !hadRenameFocus && activeEl instanceof HTMLElement && shell.contentPanel.contains(activeEl);
  const savedFocus = hadContentFocus ? captureRowFocus(shell.contentPanel) : null;

  shell.contentPanel.replaceChildren(...nodes);
  shell.contentPanel.classList.toggle(
    'popup-content--empty',
    shell.contentPanel.querySelector(
      ':scope > .empty-state, :scope > .saved-subview__panel > .empty-state'
    ) !== null
  );
  updateKeyboardFocusVisual(shell, ui, false);

  if (hadContentFocus && !restoreRowFocus(shell.contentPanel, savedFocus)) {
    if (savedFocus?.historyAction) {
      return;
    }
    if (savedFocus?.snapshotAction) {
      const fallbackSnapshot =
        shell.contentPanel.querySelector<HTMLElement>('[data-snapshot-action="enable-auto"]') ??
        shell.contentPanel.querySelector<HTMLElement>('[data-snapshot-action="capture-empty"]') ??
        shell.contentPanel.querySelector<HTMLElement>('[data-snapshot-action="capture"]') ??
        shell.searchInput;
      fallbackSnapshot.focus({ preventScroll: true });
      return;
    }
    if (savedFocus?.savedAction) {
      const fallbackSaved =
        shell.contentPanel.querySelector<HTMLElement>('.saved-empty__cta') ??
        shell.contentPanel.querySelector<HTMLElement>('[data-saved-action="save-window"]') ??
        shell.searchInput;
      fallbackSaved.focus({ preventScroll: true });
      return;
    }
    const rows = getRenderedRows(shell);
    if (rows.length > 0) {
      const nextIdx = ui.focusedRowIndex >= 0 ? Math.min(ui.focusedRowIndex, rows.length - 1) : 0;
      ui.focusedRowIndex = nextIdx;
      const fallbackBtn = rows[nextIdx]?.querySelector<HTMLElement>('.tab-row__main');
      fallbackBtn?.focus({ preventScroll: true });
      updateKeyboardFocusVisual(shell, ui, false);
    } else {
      ui.focusedRowIndex = -1;
      shell.searchInput.focus({ preventScroll: true });
    }
  }
}

export function renderBulkBar(
  shell: PopupShell,
  ui: UiState,
  data: PopupStatePayload,
  effectiveGroups: DuplicateGroup[],
  precomputedVisibleIds?: readonly number[]
): void {
  const hadBulkFocus =
    document.activeElement instanceof HTMLElement &&
    shell.bulkBar.element.contains(document.activeElement);

  if (isCommandQuery(ui.query) || ui.view === 'history' || ui.view === 'saved') {
    shell.bulkBar.update({
      visible: false,
      summary: {
        selectedTabs: [],
        selectedCount: 0,
        visibleSelectedCount: 0,
        allVisibleSelected: false,
        someVisibleSelected: false,
        allSelectedPinned: false,
        groupableCount: 0,
        saveableCount: 0,
        discardableCount: 0,
      },
      visibleTabCount: 0,
      busy: ui.busy,
    });
    document.body.classList.remove('has-bulk-selection');
    shell.syncBottomChromeOffset();
    return;
  }

  const visibleIds = precomputedVisibleIds ?? getVisibleTabIds(ui, effectiveGroups);
  const summary = getSelectionSummary(ui.selectedTabIds, visibleIds, data.allTabs);
  const visible = summary.selectedCount > 0;
  shell.bulkBar.update({
    visible,
    summary,
    visibleTabCount: visibleIds.length,
    busy: ui.busy,
  });
  const selectAllToggle = shell.contentPanel.querySelector<HTMLButtonElement>(
    '.filtered-summary__select-all'
  );
  if (selectAllToggle) {
    const allSelected = summary.allVisibleSelected;
    selectAllToggle.disabled = ui.busy || visibleIds.length === 0;
    selectAllToggle.setAttribute('aria-pressed', String(allSelected));
    const label = allSelected ? t('popup.allDeselectAll') : t('popup.allSelectAll');
    const labelEl = selectAllToggle.querySelector('span') ?? selectAllToggle;
    labelEl.textContent = label;
    selectAllToggle.setAttribute(
      'aria-label',
      allSelected
        ? t('popup.allDeselectAllAria')
        : t('popup.allSelectAllAria', { count: tCount(visibleIds.length, 'tab') })
    );
  }
  if (!visible || ui.busy) {
    if (isPopoverOpen(shell.movePopover)) {
      try {
        (shell.movePopover as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
      } catch {
        // Ignore if popover API is unsupported
      }
    }
  }
  document.body.classList.toggle('has-bulk-selection', visible);
  shell.syncBottomChromeOffset();

  if (!visible && hadBulkFocus) {
    const rows = getRenderedRows(shell);
    const targetRow =
      rows.length > 0
        ? rows[Math.min(Math.max(0, ui.focusedRowIndex), rows.length - 1)]
        : undefined;
    const focusTarget =
      targetRow?.querySelector<HTMLElement>('.tab-row__main') ?? shell.searchInput;
    focusTarget.focus({ preventScroll: true });
  }
}

export function syncSelectionInDom(
  shell: PopupShell,
  ui: UiState,
  data: PopupStatePayload,
  effectiveGroups: DuplicateGroup[],
  precomputedVisibleIds?: readonly number[]
): void {
  const rows = shell.contentPanel.querySelectorAll<HTMLElement>('.tab-row[data-tab-id]');
  for (const row of rows) {
    const tabId = Number(row.dataset.tabId);
    if (!Number.isFinite(tabId)) continue;
    const selected = ui.selectedTabIds.has(tabId);
    row.classList.toggle('tab-row--selected', selected);
    const checkbox = row.querySelector<HTMLInputElement>('.tab-row__checkbox');
    if (checkbox && checkbox.checked !== selected) {
      checkbox.checked = selected;
    }
    const srEl = row.querySelector<HTMLElement>('.tab-row__selected-sr');
    if (srEl) {
      srEl.textContent = selected ? t('tab.selectedSr') : '';
    }
  }
  renderBulkBar(shell, ui, data, effectiveGroups, precomputedVisibleIds);
}

export function renderContent(
  shell: PopupShell,
  ui: UiState,
  data: PopupStatePayload,
  effectiveGroups: DuplicateGroup[],
  callbacks: PopupRenderCallbacks,
  precomputedParsed?: ParsedSearchQuery
): void {
  if (isCommandQuery(ui.query)) {
    renderBulkBar(shell, ui, data, effectiveGroups);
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

  const now = Date.now();
  const parsed = precomputedParsed ?? parseSearchQuery(getTabSearchQuery(ui.query));
  const showWindowBadge = data.settings.scope === 'all-windows';
  const windowLabels = buildWindowLabelMap(
    data.allTabs,
    data.currentWindowId,
    undefined,
    data.windowNames
  );
  const hasQuery = parsed.filters.length > 0 || parsed.textQuery.tokens.length > 0;
  const dupCountMap = buildDuplicateCountByTabId(effectiveGroups);

  if (ui.busy || ui.view !== 'all') {
    if (isPopoverOpen(shell.sortPopover)) {
      try {
        (shell.sortPopover as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
      } catch {
        // Ignore if popover API is unsupported
      }
    }
  }
  if (isPopoverOpen(shell.filterPopover)) {
    renderFilterPopover(
      shell.filterPopover,
      buildFilterMenuModel(data, effectiveGroups, parsed, now),
      shell.filterMenuCallbacks
    );
  }

  if (isPopoverOpen(shell.movePopover)) {
    const moveVisibleIds = getVisibleTabIds(ui, effectiveGroups);
    const moveSummary = getSelectionSummary(ui.selectedTabIds, moveVisibleIds, data.allTabs);
    renderMovePopover(
      shell.movePopover,
      buildMoveMenuModel(data, moveSummary.selectedTabs, windowLabels),
      {
        onMoveToNewWindow: callbacks.onMoveSelectedToNewWindow,
        onMoveToWindow: callbacks.onMoveSelectedToWindow,
        onCreateNewGroup: callbacks.onGroupSelected,
        onMoveToGroup: callbacks.onMoveSelectedToGroup,
      }
    );
  }

  if (ui.view === 'saved') {
    const snapshots = data.autoSnapshots ?? [];
    pruneExpandedSnapshots(snapshots, ui);
    const currentWindowTabs =
      data.currentWindowId !== WINDOW_ID_NONE
        ? data.allTabs.filter((tab) => tab.windowId === data.currentWindowId)
        : [];
    const isIncognitoWindow = currentWindowTabs.some((tab) => tab.incognito === true);
    const canSaveCurrentWindow = currentWindowTabs.some(
      (tab) => tab.incognito !== true && !isOptionsPageUrl(tab.url) && isSavableTabUrl(tab.url)
    );
    const savedNodes = renderSavedView({
      ui,
      sessions: data.savedSessions ?? [],
      snapshots,
      autoSnapshotSettings: data.settings.autoSnapshot,
      hasQuery,
      canSaveCurrentWindow,
      isIncognitoWindow,
      skipAlreadyOpenOnRestore: data.settings.skipAlreadyOpenOnRestore,
      onToggleSkipAlreadyOpen: callbacks.onToggleSkipAlreadyOpen,
      lazyRestoreOnLargeSessions: data.settings.lazyRestoreOnLargeSessions,
      onToggleLazyRestore: callbacks.onToggleLazyRestore,
      onSwitchSavedSubView: (subView) => callbacks.onSwitchSavedSubView(subView, true),
      onSaveCurrentWindow: () => callbacks.onSaveWindowSession(data.currentWindowId),
      onReplaceWindowWithSession: () => callbacks.onReplaceWindowWithSession(data.currentWindowId),
      onExportSessions: () => callbacks.onExportSessions('json'),
      onImportSessions: callbacks.onImportSessions,
      onRestoreSavedSession: callbacks.onRestoreSavedSession,
      onStartRenameSession: callbacks.onStartRenameSession,
      onCommitRenameSession: callbacks.onCommitRenameSession,
      onCancelRenameSession: callbacks.onCancelRenameSession,
      onTogglePinSavedSession: callbacks.onTogglePinSavedSession,
      onDeleteSavedSession: callbacks.onDeleteSavedSession,
      onEnableAutoSnapshots: callbacks.onEnableAutoSnapshots,
      onCaptureSnapshot: callbacks.onCaptureSnapshot,
      onOpenAutoSnapshotSettings: callbacks.onOpenAutoSnapshotSettings,
      onRequestClearSnapshots: callbacks.onRequestClearSnapshots,
      onCancelClearSnapshots: callbacks.onCancelClearSnapshots,
      onClearAutoSnapshots: callbacks.onClearAutoSnapshots,
      onToggleSnapshotExpand: callbacks.onToggleSnapshotExpand,
      onRestoreSnapshot: callbacks.onRestoreSnapshot,
      onPromoteSnapshot: callbacks.onPromoteSnapshot,
      onExportSnapshot: callbacks.onExportSnapshot,
      onDeleteSnapshot: callbacks.onDeleteSnapshot,
      renderEmptyState,
    });
    replaceContentNodes(shell, ui, savedNodes);
    renderBulkBar(shell, ui, data, effectiveGroups, []);
    return;
  }

  if (ui.view === 'history') {
    const historyNodes = renderHistoryView({
      ui,
      batches: data.undoBatches ?? [],
      hasQuery,
      onRestoreUndo: callbacks.onRestoreUndo,
      onDeleteUndoBatch: callbacks.onDeleteUndoBatch,
      onRequestClearHistory: callbacks.onRequestClearHistory,
      onCancelClearHistory: callbacks.onCancelClearHistory,
      onClearUndoHistory: callbacks.onClearUndoHistory,
      renderEmptyState,
    });
    replaceContentNodes(shell, ui, historyNodes);
    renderBulkBar(shell, ui, data, effectiveGroups, []);
    return;
  }

  if (ui.view === 'duplicates') {
    const groupResults = getFilteredGroupResults(effectiveGroups, ui.query, now, parsed);
    const groups = groupResults.map((res) => res.group);
    const nodes: Node[] = [];
    const ignoredCount = data.ignoredGroups?.length ?? 0;
    const ignoredRestoreBtn =
      ignoredCount > 0
        ? createButton({
            label: t('popup.ignoredGroupsRestore'),
            icon: 'undo',
            iconSize: 12,
            variant: 'bezeled',
            size: 'xs',
            disabled: ui.busy,
            ariaLabel: t('popup.ignoredGroupsRestoreAria'),
            onClick: callbacks.onRestoreIgnoredGroups,
          })
        : null;
    if (ignoredRestoreBtn) {
      ignoredRestoreBtn.dataset.dupAction = 'restore-ignored';
    }
    const ignoredBanner =
      ignoredCount > 0 && ignoredRestoreBtn
        ? el(
            'div',
            {
              className: 'ignored-groups-banner',
              attrs: { role: 'status', 'aria-live': 'polite' },
            },
            [
              el('span', { className: 'ignored-groups-banner__lead' }, [
                createIcon('eye-off', 13),
                el('span', {
                  className: 'ignored-groups-banner__text',
                  text: t('popup.ignoredGroupsBanner', {
                    count: tCount(ignoredCount, 'ignoredGroupBanner'),
                  }),
                }),
              ]),
              ignoredRestoreBtn,
            ]
          )
        : null;

    if (groupResults.length > 0) {
      const closableInView = countTotalClosable(groups);
      nodes.push(
        el('div', { className: 'summary-line' }, [
          el('span', {
            text: t('popup.dupSummary', {
              groups: tCount(groupResults.length, 'group'),
              closable: closableInView,
            }),
          }),
          el('span', { className: 'summary-line__hint', text: '↑↓ · Space · Enter' }),
        ])
      );
      if (ignoredBanner) {
        nodes.push(ignoredBanner);
      }

      const currentWindowTabs =
        data.currentWindowId !== WINDOW_ID_NONE
          ? data.allTabs.filter((tab) => tab.windowId === data.currentWindowId)
          : [];
      const isIncognitoWindow = currentWindowTabs.some((tab) => tab.incognito === true);
      const scopedWindowId =
        data.currentWindowId !== WINDOW_ID_NONE ? data.currentWindowId : undefined;
      const domainSummaryCache = new Map<
        string,
        { closableIds: number[]; protectedIds: number[] }
      >();

      for (const result of groupResults) {
        const { group } = result;
        const isManualOverride = ui.keeperOverrides.has(group.key);
        let domainSummary = group.hostname ? domainSummaryCache.get(group.hostname) : undefined;
        if (group.hostname && !domainSummary) {
          domainSummary = getDomainCloseSummary(
            data.allTabs,
            group.hostname,
            data.settings,
            scopedWindowId,
            isIncognitoWindow
          );
          domainSummaryCache.set(group.hostname, domainSummary);
        }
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
            matchedTabIds: result.matchedTabIds,
            selectedTabIds: ui.selectedTabIds,
            domainClosableCount: domainSummary?.closableIds.length ?? 0,
            domainProtectedCount: domainSummary?.protectedIds.length ?? 0,
            busy: ui.busy,
            onHighlight: (target) => callbacks.onHighlightGroup(target, data.currentWindowId),
            onCloseGroup: callbacks.onCloseGroup,
            onIgnoreGroup: callbacks.onIgnoreGroup,
            onCloseDomain: callbacks.onCloseDomain,
            onSwitchTab: callbacks.onSwitchTab,
            onCloseTab: callbacks.onCloseTab,
            onDiscardTab: callbacks.onDiscardTab,
            onCopyTabUrl: callbacks.onCopyTabUrl,
            onMakeKeeper: callbacks.onMakeKeeper,
            onToggleSelect: callbacks.onToggleSelect,
          })
        );
      }
    } else if (!hasQuery) {
      nodes.push(renderEmptyState(t('popup.dupEmptyTitle'), t('popup.dupEmptyDesc'), 'success'));
      if (ignoredBanner) {
        nodes.push(ignoredBanner);
      }
    } else {
      nodes.push(
        renderEmptyState(
          t('popup.dupNoMatchTitle'),
          t('popup.dupNoMatchDesc', { query: ui.query.trim() }),
          'neutral'
        )
      );
      if (ignoredBanner) {
        nodes.push(ignoredBanner);
      }
    }

    const visibleIds: number[] = [];
    for (const result of groupResults) {
      for (const tab of result.group.tabs) {
        if (!result.matchedTabIds || result.matchedTabIds.has(tab.id)) {
          visibleIds.push(tab.id);
        }
      }
    }

    if (hasQuery) {
      const remainingTabs = getRemainingMatchingTabs(ui, groupResults, now, parsed);
      for (const match of remainingTabs) {
        visibleIds.push(match.tab.id);
      }
      if (remainingTabs.length > 0) {
        nodes.push(
          el('h2', {
            className: 'section-hint',
            text:
              groupResults.length > 0
                ? t('popup.remainingOtherTabs', { count: remainingTabs.length })
                : t('popup.remainingOpenTabs', { count: remainingTabs.length }),
          })
        );
        nodes.push(
          el(
            'ul',
            { className: 'tabs-list-card', attrs: { role: 'list' } },
            remainingTabs.map((match) =>
              createTabRow({
                tab: match.tab,
                duplicateCount: dupCountMap.get(match.tab.id),
                windowLabel: showWindowBadge ? windowLabels.get(match.tab.windowId) : undefined,
                selected: ui.selectedTabIds.has(match.tab.id),
                titleMatchIndices: match.titleIndices,
                urlMatchIndices: match.urlIndices,
                onSwitch: callbacks.onSwitchTab,
                onClose: callbacks.onCloseTab,
                onDiscard: callbacks.onDiscardTab,
                onCopyUrl: callbacks.onCopyTabUrl,
                onToggleSelect: callbacks.onToggleSelect,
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
            text: t('popup.otherWindowsBanner', {
              count: tCount(extraInOtherWindows, 'duplicate'),
            }),
          }),
          createButton({
            label: t('popup.otherWindowsButton'),
            variant: 'bezeled',
            size: 'sm',
            onClick: () => callbacks.onSetScope('all-windows'),
          }),
        ])
      );
    }

    replaceContentNodes(shell, ui, nodes);
    renderBulkBar(shell, ui, data, effectiveGroups, visibleIds);
    return;
  }

  const filteredMatches = getFilteredTabResults(ui, now, parsed);
  const activeOlderFilter = getActivePositiveOlderFilter(parsed.filters);

  if (filteredMatches.length === 0) {
    ui.focusedRowIndex = -1;
    const activeDays = activeOlderFilter ? getMatchedStaleThresholdDays(activeOlderFilter) : null;
    const isPureThresholdFilter =
      activeDays !== null && parsed.textQuery.tokens.length === 0 && parsed.filters.length === 1;
    replaceContentNodes(shell, ui, [
      isPureThresholdFilter
        ? renderEmptyState(
            t('stale.emptyTitle'),
            t('stale.emptyDesc', { days: activeDays }),
            'success',
            'sparkles'
          )
        : renderEmptyState(
            hasQuery ? t('popup.allNoMatchTitle') : t('popup.allEmptyTitle'),
            hasQuery
              ? t('popup.allNoMatchDesc', { query: ui.query.trim() })
              : t('popup.allEmptyDesc'),
            'neutral'
          ),
    ]);
    renderBulkBar(shell, ui, data, effectiveGroups, []);
    return;
  }

  const buildFilteredSummaryLine = (visibleIds: readonly number[]): HTMLElement => {
    const summary = getSelectionSummary(ui.selectedTabIds, visibleIds, data.allTabs);
    const selectAllBtn = createButton({
      label: summary.allVisibleSelected ? t('popup.allDeselectAll') : t('popup.allSelectAll'),
      variant: 'ghost',
      size: 'xs',
      className: 'filtered-summary__select-all',
      disabled: ui.busy || visibleIds.length === 0,
      ariaLabel: summary.allVisibleSelected
        ? t('popup.allDeselectAllAria')
        : t('popup.allSelectAllAria', { count: tCount(visibleIds.length, 'tab') }),
      onClick: callbacks.onToggleSelectAllVisible,
    });
    selectAllBtn.dataset.allAction = 'toggle-select-all';
    selectAllBtn.setAttribute('aria-pressed', String(summary.allVisibleSelected));
    return el('div', { className: 'summary-line filtered-summary' }, [
      el('span', {
        text: t('popup.allFilteredSummary', { count: tCount(filteredMatches.length, 'tabNom') }),
      }),
      selectAllBtn,
    ]);
  };

  if (activeOlderFilter) {
    const visibleIds = filteredMatches.map((match) => match.tab.id);
    const staleNodes: Node[] = [
      buildFilteredSummaryLine(visibleIds),
      el(
        'ul',
        { className: 'tabs-list-card', attrs: { role: 'list' } },
        filteredMatches.map((match) =>
          createTabRow({
            tab: match.tab,
            isProtected: isProtectedTab(match.tab, data.settings),
            duplicateCount: dupCountMap.get(match.tab.id),
            windowLabel: showWindowBadge ? windowLabels.get(match.tab.windowId) : undefined,
            agePill: createStaleAgePill(match.tab.lastAccessed, now),
            selected: ui.selectedTabIds.has(match.tab.id),
            titleMatchIndices: hasQuery ? match.titleIndices : undefined,
            urlMatchIndices: hasQuery ? match.urlIndices : undefined,
            onSwitch: callbacks.onSwitchTab,
            onClose: callbacks.onCloseTab,
            onDiscard: callbacks.onDiscardTab,
            onCopyUrl: callbacks.onCopyTabUrl,
            onToggleSelect: callbacks.onToggleSelect,
          })
        )
      ),
    ];
    replaceContentNodes(shell, ui, staleNodes);
    renderBulkBar(shell, ui, data, effectiveGroups, visibleIds);
    return;
  }

  const sections = buildAllViewSections(
    filteredMatches,
    data.tabGroups,
    data.currentWindowId,
    data.settings
  );
  const visibleIds = getVisibleAllTabIds(
    sections,
    ui.collapsedWindowIds,
    ui.collapsedTabGroupIds,
    hasQuery
  );
  const showWindowHeaders = sections.length > 1;
  const currentWindowActions = buildGroupingActions(ui, data, callbacks);
  const sectionNodes: Node[] = hasQuery ? [buildFilteredSummaryLine(visibleIds)] : [];

  const renderBlockList = (blockMatches: typeof filteredMatches): HTMLElement =>
    el(
      'ul',
      { className: 'tabs-list-card', attrs: { role: 'list' } },
      blockMatches.map((match) =>
        createTabRow({
          tab: match.tab,
          isProtected: isProtectedTab(match.tab, data.settings),
          duplicateCount: dupCountMap.get(match.tab.id),
          selected: ui.selectedTabIds.has(match.tab.id),
          titleMatchIndices: hasQuery ? match.titleIndices : undefined,
          urlMatchIndices: hasQuery ? match.urlIndices : undefined,
          onSwitch: callbacks.onSwitchTab,
          onClose: callbacks.onCloseTab,
          onDiscard: callbacks.onDiscardTab,
          onCopyUrl: callbacks.onCopyTabUrl,
          onToggleSelect: callbacks.onToggleSelect,
        })
      )
    );

  for (const section of sections) {
    const isCurrentWindow = section.windowId === data.currentWindowId;
    const isWindowCollapsed =
      showWindowHeaders && !hasQuery && ui.collapsedWindowIds.has(section.windowId);
    const hasCustomName = Boolean(data.windowNames?.[section.windowId]);
    const canReplaceWindow =
      !section.matches.some((m) => m.tab.incognito === true) &&
      section.matches.some((m) => !isOptionsPageUrl(m.tab.url) && isSavableTabUrl(m.tab.url));
    const canSortWindow = section.matches.filter((m) => !m.tab.pinned).length >= 2;
    const winLabel =
      windowLabels.get(section.windowId) ??
      (isCurrentWindow ? t('window.current') : t('window.generic'));

    sectionNodes.push(
      createCollapsibleWindowHeader({
        windowId: section.windowId,
        label: winLabel,
        count: section.matches.length,
        collapsed: isWindowCollapsed,
        collapsible: showWindowHeaders,
        isCurrentWindow,
        hasCustomName,
        isEditing: ui.editingWindowId === section.windowId,
        editingDraft: ui.editingWindowDraft,
        busy: ui.busy,
        actions: isCurrentWindow ? currentWindowActions : null,
        onToggle: callbacks.onToggleWindowCollapse,
        onStartRenameWindow: callbacks.onStartRenameWindow,
        onUpdateRenameDraft: callbacks.onUpdateWindowRenameDraft,
        onCommitRenameWindow: callbacks.onCommitRenameWindow,
        onCancelRenameWindow: callbacks.onCancelRenameWindow,
        canReplaceWindow,
        onReplaceWindow: callbacks.onReplaceWindowWithSession,
        canSortWindow,
        onOpenWindowSort: callbacks.onOpenWindowSort,
      })
    );

    if (isWindowCollapsed) continue;

    for (const block of section.blocks) {
      if (block.kind === 'group') {
        const isGroupCollapsed = !hasQuery && ui.collapsedTabGroupIds.has(block.group.id);
        const canSortGroup = block.matches.filter((m) => !m.tab.pinned).length >= 2;
        sectionNodes.push(
          createCollapsibleGroupHeader({
            group: block.group,
            count: block.matches.length,
            collapsed: isGroupCollapsed,
            sleepableIds: block.sleepableIds,
            busy: ui.busy,
            onToggle: callbacks.onToggleGroupCollapse,
            onSleepGroup: callbacks.onSleepStaleTabs,
            canSortGroup,
            onOpenGroupSort: callbacks.onOpenGroupSort,
          })
        );
        if (!isGroupCollapsed) {
          const list = renderBlockList(block.matches);
          list.classList.add('tabs-list-card--grouped', `tabs-list-card--${block.group.color}`);
          sectionNodes.push(list);
        }
      } else {
        sectionNodes.push(renderBlockList(block.matches));
      }
    }
  }

  replaceContentNodes(shell, ui, sectionNodes);
  renderBulkBar(shell, ui, data, effectiveGroups, visibleIds);
}

export function renderPopup(shell: PopupShell, ui: UiState, callbacks: PopupRenderCallbacks): void {
  syncPopupShellLocale(shell);
  const data = ui.data;
  if (!data) {
    shell.contentPanel.replaceChildren(
      el('div', { className: 'empty-state' }, [
        el('p', { className: 'empty-state__desc', text: t('common.loading') }),
      ])
    );
    shell.contentPanel.classList.add('popup-content--empty');
    return;
  }

  const effectiveGroups = getEffectiveGroups(data, ui.keeperOverrides);
  const groupCount = effectiveGroups.length;
  const totalExtras = data.totalDuplicateCount;

  shell.dupTabCount.textContent = String(groupCount);
  shell.dupTabCount.dataset.zero = String(groupCount === 0);
  shell.dupTabCount.className =
    groupCount > 0 ? 'view-tab__count view-tab__count--alert' : 'view-tab__count';
  shell.dupTabBtn.title =
    totalExtras > 0
      ? t('popup.dupTabTitle', {
          groups: tCount(groupCount, 'group'),
          extras: tCount(totalExtras, 'extraCopy'),
        })
      : t('popup.dupTabTitleEmpty');
  shell.allTabCount.textContent = String(data.allTabs.length);
  shell.allTabCount.dataset.zero = String(data.allTabs.length === 0);
  const savedSessions = data.savedSessions ?? [];
  const savedTabTotal = savedSessions.reduce((sum, session) => sum + session.tabs.length, 0);
  shell.savedTabCount.textContent = String(savedSessions.length);
  shell.savedTabCount.dataset.zero = String(savedSessions.length === 0);
  shell.savedTabBtn.title =
    savedSessions.length > 0
      ? t('popup.savedTabTitle', {
          sessions: tCount(savedSessions.length, 'session'),
          tabs: tCount(savedTabTotal, 'tabNom'),
        })
      : t('popup.savedTabTitleEmpty');
  const historyTotal = data.undoBatches
    ? data.undoBatches.reduce((sum, batch) => sum + batch.tabs.length, 0)
    : 0;
  shell.historyTabCount.textContent = String(historyTotal);
  shell.historyTabCount.dataset.zero = String(historyTotal === 0);

  const isDupView = ui.view === 'duplicates';
  const isAllView = ui.view === 'all';
  const isSavedView = ui.view === 'saved';
  const isHistoryView = ui.view === 'history';
  shell.dupTabBtn.setAttribute('aria-selected', String(isDupView));
  shell.dupTabBtn.setAttribute('tabindex', isDupView ? '0' : '-1');
  shell.allTabBtn.setAttribute('aria-selected', String(isAllView));
  shell.allTabBtn.setAttribute('tabindex', isAllView ? '0' : '-1');
  shell.savedTabBtn.setAttribute('aria-selected', String(isSavedView));
  shell.savedTabBtn.setAttribute('tabindex', isSavedView ? '0' : '-1');
  shell.historyTabBtn.setAttribute('aria-selected', String(isHistoryView));
  shell.historyTabBtn.setAttribute('tabindex', isHistoryView ? '0' : '-1');
  shell.tabsIndicator.sync();
  shell.contentPanel.setAttribute(
    'aria-labelledby',
    isDupView
      ? 'tab-btn-duplicates'
      : isAllView
        ? 'tab-btn-all'
        : isSavedView
          ? 'tab-btn-saved'
          : 'tab-btn-history'
  );

  shell.scopeSelect.value = data.settings.scope;
  shell.scopeSelectWrap.classList.toggle(
    'footer-select-wrap--active',
    data.settings.scope === 'all-windows'
  );
  shell.autoDedupToggle.setChecked(data.settings.autoDedup.enabled);

  const parsed = isCommandQuery(ui.query) ? undefined : parseSearchQuery(ui.query);
  syncSearchDecorations(shell, ui.query, parsed);
  renderHeaderActions(shell, ui, data, effectiveGroups, callbacks);
  renderContent(shell, ui, data, effectiveGroups, callbacks, parsed);
}
