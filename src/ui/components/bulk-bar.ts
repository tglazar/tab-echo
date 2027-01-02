import { getLocale, t, tCount, type ResolvedLocale } from '../../shared/i18n';
import type { SelectionSummary } from '../../shared/selection';
import { createButton } from './button';
import { createIcon, el, type IconName } from './dom';
import { createTextSwapLabels } from './text-swap';

export interface BulkBarCallbacks {
  onToggleSelectAllVisible: () => void;
  onClearSelection: () => void;
  onCloseSelected: () => void;
  onSaveAndCloseSelected: () => void;
  onDiscardSelected: () => void;
  onTogglePinSelected: () => void;
  onCopySelectedUrls: () => void;
  onCopySelectedMarkdown: () => void;
}

export interface BulkBarState {
  visible: boolean;
  summary: SelectionSummary;
  visibleTabCount: number;
  busy: boolean;
}

export interface BulkBarController {
  element: HTMLElement;
  moveBtn: HTMLButtonElement;
  update: (state: BulkBarState) => void;
  refreshLocale: () => void;
}

interface ToolbarButtonParts {
  button: HTMLButtonElement;
  iconWrap: HTMLElement;
  labelEl: HTMLElement;
}

function createToolbarButton(options: {
  icon: IconName;
  label: string;
  title: string;
  ariaLabel?: string;
  className?: string;
  collapsibleLabel?: 'default' | 'narrow' | 'xs';
  onClick: () => void;
}): ToolbarButtonParts {
  const iconWrap = el('span', { className: 'btn__icon', attrs: { 'aria-hidden': 'true' } }, [
    createIcon(options.icon, 13),
  ]);
  const labelClass =
    options.collapsibleLabel === 'default'
      ? 'bulk-bar__btn-label--collapsible'
      : options.collapsibleLabel === 'narrow'
        ? 'bulk-bar__btn-label--collapsible-sm'
        : options.collapsibleLabel === 'xs'
          ? 'bulk-bar__btn-label--collapsible-xs'
          : undefined;
  const labelEl = el('span', {
    className: labelClass,
    text: options.label,
  });

  const classes = ['btn', 'btn--xs', 'bulk-bar__btn'];
  if (options.className) classes.push(options.className);

  const button = el(
    'button',
    {
      className: classes.join(' '),
      title: options.title,
      attrs: {
        type: 'button',
        'aria-label': options.ariaLabel,
      },
    },
    [iconWrap, labelEl]
  );

  button.addEventListener('click', () => {
    if (button.getAttribute('aria-disabled') === 'true') return;
    options.onClick();
  });

  return { button, iconWrap, labelEl };
}

function installRovingTabindex(bar: HTMLElement, items: HTMLButtonElement[]): void {
  if (items.length === 0) return;

  items.forEach((btn, i) => {
    btn.tabIndex = i === 0 ? 0 : -1;
  });

  bar.addEventListener('focusin', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement) || !items.includes(target)) return;
    for (const btn of items) {
      btn.tabIndex = btn === target ? 0 : -1;
    }
  });

  bar.addEventListener('keydown', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) return;
    const currentIndex = items.indexOf(target);
    if (currentIndex < 0) return;

    const rtl = getComputedStyle(bar).direction === 'rtl';
    let nextIndex = -1;

    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + (rtl ? -1 : 1) + items.length) % items.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex + (rtl ? 1 : -1) + items.length) % items.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = items.length - 1;
    }

    if (nextIndex >= 0) {
      event.preventDefault();
      const nextBtn = items[nextIndex];
      if (nextBtn) {
        for (const btn of items) {
          btn.tabIndex = btn === nextBtn ? 0 : -1;
        }
        nextBtn.focus();
      }
    }
  });
}

function setToolbarButtonAriaDisabled(btn: HTMLButtonElement, disabled: boolean): void {
  if (disabled) {
    btn.setAttribute('aria-disabled', 'true');
  } else {
    btn.removeAttribute('aria-disabled');
  }
}

export function createBulkBar(callbacks: BulkBarCallbacks): BulkBarController {
  const selectAllInput = el('input', {
    id: 'bulk-select-all',
    className: 'checkbox-input',
    attrs: {
      type: 'checkbox',
      'aria-label': t('bulk.selectAllAria'),
    },
  });
  selectAllInput.addEventListener('click', (event) => {
    event.stopPropagation();
    if (selectAllInput.disabled) return;
    callbacks.onToggleSelectAllVisible();
  });

  const countText = el('span', { className: 'bulk-bar__count', text: '' });

  const selectAllLabel = el(
    'label',
    {
      className: 'bulk-bar__select-all',
      title: t('bulk.selectAllTitle'),
      attrs: { for: 'bulk-select-all' },
    },
    [selectAllInput, countText]
  );

  const clearBtn = createButton({
    label: t('bulk.clear'),
    variant: 'ghost',
    size: 'xs',
    title: t('bulk.clearTitle'),
    onClick: callbacks.onClearSelection,
  });

  const header = el('div', { className: 'bulk-bar__header' }, [selectAllLabel, clearBtn]);

  const closeParts = createToolbarButton({
    icon: 'trash',
    label: t('bulk.closeLabel'),
    title: t('bulk.closeTitle'),
    ariaLabel: t('bulk.closeAria'),
    className: 'btn--danger',
    collapsibleLabel: 'xs',
    onClick: callbacks.onCloseSelected,
  });

  const saveParts = createToolbarButton({
    icon: 'bookmark-plus',
    label: t('bulk.saveLabel'),
    title: t('bulk.saveTitle'),
    ariaLabel: t('bulk.saveAria'),
    className: 'btn--bezeled',
    collapsibleLabel: 'narrow',
    onClick: callbacks.onSaveAndCloseSelected,
  });

  const discardParts = createToolbarButton({
    icon: 'moon',
    label: t('bulk.discardLabel'),
    title: t('bulk.discardTitle'),
    ariaLabel: t('bulk.discardAria'),
    className: 'btn--secondary',
    collapsibleLabel: 'default',
    onClick: callbacks.onDiscardSelected,
  });

  const moveIconWrap = el('span', { className: 'btn__icon', attrs: { 'aria-hidden': 'true' } }, [
    createIcon('folder-input', 13),
  ]);
  const moveLabelEl = el('span', {
    className: 'bulk-bar__btn-label--collapsible',
    text: t('bulk.moveLabel'),
  });
  const moveChevronWrap = el(
    'span',
    { className: 'bulk-bar__move-chevron', attrs: { 'aria-hidden': 'true' } },
    [createIcon('chevron-down', 11)]
  );
  const moveBtn = el(
    'button',
    {
      className: 'btn btn--xs bulk-bar__btn btn--secondary bulk-bar__move-btn',
      title: t('bulk.moveTitle'),
      attrs: {
        type: 'button',
        popovertarget: 'move-menu-popover',
        'aria-label': t('bulk.moveAria'),
        'aria-haspopup': 'menu',
        'aria-controls': 'move-menu-popover',
        'aria-expanded': 'false',
      },
    },
    [moveIconWrap, moveLabelEl, moveChevronWrap]
  );
  moveBtn.addEventListener('click', (event) => {
    if (moveBtn.getAttribute('aria-disabled') === 'true') {
      event.preventDefault();
    }
  });
  const moveParts = { button: moveBtn, iconWrap: moveIconWrap, labelEl: moveLabelEl };

  const pinSwap = createTextSwapLabels(t('bulk.pinLabel'), t('bulk.unpinLabel'), {
    className: 'bulk-bar__btn-label--collapsible',
  });
  const pinIconWrap = el('span', { className: 'btn__icon', attrs: { 'aria-hidden': 'true' } }, [
    createIcon('pin', 13),
  ]);
  const pinBtn = el(
    'button',
    {
      className: 'btn btn--xs bulk-bar__btn btn--secondary',
      title: t('bulk.pinTitle'),
      attrs: {
        type: 'button',
        'aria-label': t('bulk.pinTitle'),
      },
    },
    [pinIconWrap, pinSwap.element]
  );
  pinBtn.addEventListener('click', () => {
    if (pinBtn.getAttribute('aria-disabled') === 'true') return;
    callbacks.onTogglePinSelected();
  });
  const pinParts = { button: pinBtn, iconWrap: pinIconWrap, labelEl: pinSwap.element };

  const copyUrlsParts = createToolbarButton({
    icon: 'link',
    label: t('bulk.copyUrlsLabel'),
    title: t('bulk.copyUrlsTitle'),
    ariaLabel: t('bulk.copyUrlsAria'),
    className: 'btn--secondary',
    onClick: callbacks.onCopySelectedUrls,
  });

  const copyMdParts = createToolbarButton({
    icon: 'file-text',
    label: t('bulk.copyMdLabel'),
    title: t('bulk.copyMdTitle'),
    ariaLabel: t('bulk.copyMdAria'),
    className: 'btn--secondary',
    onClick: callbacks.onCopySelectedMarkdown,
  });

  const manageGroup = el(
    'div',
    {
      className: 'bulk-bar__group',
      attrs: { role: 'group', 'aria-label': t('bulk.manageGroupAria') },
    },
    [closeParts.button, saveParts.button, discardParts.button, moveParts.button, pinParts.button]
  );

  const separator = el('span', {
    className: 'bulk-bar__sep',
    attrs: { role: 'separator', 'aria-orientation': 'vertical' },
  });

  const copyGroup = el(
    'div',
    {
      className: 'bulk-bar__group',
      attrs: { role: 'group', 'aria-label': t('bulk.copyGroupAria') },
    },
    [copyUrlsParts.button, copyMdParts.button]
  );

  const toolbar = el(
    'div',
    {
      className: 'bulk-bar__toolbar',
      attrs: {
        role: 'toolbar',
        'aria-label': t('bulk.toolbarAria'),
      },
    },
    [manageGroup, separator, copyGroup]
  );

  const toolbarButtons = [
    closeParts.button,
    saveParts.button,
    discardParts.button,
    moveParts.button,
    pinParts.button,
    copyUrlsParts.button,
    copyMdParts.button,
  ];
  installRovingTabindex(toolbar, toolbarButtons);

  const element = el(
    'section',
    {
      className: 'bulk-bar',
      attrs: { 'aria-label': t('bulk.sectionAria'), hidden: true },
    },
    [header, toolbar]
  );

  let currentPinIcon: 'pin' | 'pin-off' = 'pin';
  let renderedLocale: ResolvedLocale = getLocale();
  let wasVisible = false;

  const refreshLocale = () => {
    renderedLocale = getLocale();
    selectAllInput.setAttribute('aria-label', t('bulk.selectAllAria'));
    selectAllLabel.title = t('bulk.selectAllTitle');
    clearBtn.title = t('bulk.clearTitle');
    const clearLabel = clearBtn.querySelector('span') ?? clearBtn;
    clearLabel.textContent = t('bulk.clear');
    closeParts.labelEl.textContent = t('bulk.closeLabel');
    closeParts.button.title = t('bulk.closeTitle');
    closeParts.button.setAttribute('aria-label', t('bulk.closeAria'));
    saveParts.labelEl.textContent = t('bulk.saveLabel');
    saveParts.button.title = t('bulk.saveTitle');
    saveParts.button.setAttribute('aria-label', t('bulk.saveAria'));
    discardParts.labelEl.textContent = t('bulk.discardLabel');
    discardParts.button.title = t('bulk.discardTitle');
    discardParts.button.setAttribute('aria-label', t('bulk.discardAria'));
    moveParts.labelEl.textContent = t('bulk.moveLabel');
    moveParts.button.title = t('bulk.moveTitle');
    moveParts.button.setAttribute('aria-label', t('bulk.moveAria'));
    copyUrlsParts.labelEl.textContent = t('bulk.copyUrlsLabel');
    copyUrlsParts.button.title = t('bulk.copyUrlsTitle');
    copyUrlsParts.button.setAttribute('aria-label', t('bulk.copyUrlsAria'));
    copyMdParts.labelEl.textContent = t('bulk.copyMdLabel');
    copyMdParts.button.title = t('bulk.copyMdTitle');
    copyMdParts.button.setAttribute('aria-label', t('bulk.copyMdAria'));
    pinSwap.setLabels(t('bulk.pinLabel'), t('bulk.unpinLabel'));
    manageGroup.setAttribute('aria-label', t('bulk.manageGroupAria'));
    copyGroup.setAttribute('aria-label', t('bulk.copyGroupAria'));
    toolbar.setAttribute('aria-label', t('bulk.toolbarAria'));
    element.setAttribute('aria-label', t('bulk.sectionAria'));
  };

  return {
    element,
    moveBtn: moveParts.button,
    refreshLocale,
    update(state: BulkBarState) {
      if (renderedLocale !== getLocale()) {
        refreshLocale();
      }
      const { visible, summary, visibleTabCount, busy } = state;
      element.hidden = !visible;
      if (!visible) {
        wasVisible = false;
        return;
      }

      selectAllInput.checked = summary.allVisibleSelected;
      selectAllInput.indeterminate = summary.someVisibleSelected;
      selectAllInput.disabled = busy || visibleTabCount === 0;

      const baseCount = tCount(summary.selectedCount, 'selectedFem');
      countText.textContent =
        summary.selectedCount > summary.visibleSelectedCount
          ? t('bulk.visibleCountSuffix', {
              base: baseCount,
              visible: summary.visibleSelectedCount,
            })
          : baseCount;

      clearBtn.disabled = busy;

      const hasSelection = summary.selectedCount > 0;
      setToolbarButtonAriaDisabled(closeParts.button, busy || !hasSelection);

      const cannotSave = busy || summary.saveableCount === 0;
      setToolbarButtonAriaDisabled(saveParts.button, cannotSave);
      saveParts.button.title =
        hasSelection && summary.saveableCount === 0
          ? t('toast.incognitoCannotSave')
          : t('bulk.saveTitle');

      const cannotDiscard = busy || summary.discardableCount === 0;
      setToolbarButtonAriaDisabled(discardParts.button, cannotDiscard);
      if (hasSelection && summary.discardableCount === 0) {
        const allDiscarded = summary.selectedTabs.every((tab) => tab.discarded);
        const allActive = summary.selectedTabs.every((tab) => tab.active && !tab.discarded);
        discardParts.button.title = allDiscarded
          ? t('toast.alreadyDiscarded')
          : allActive
            ? t('toast.cannotDiscardActive')
            : t('bulk.discardDisabledTitle');
      } else {
        discardParts.button.title = t('bulk.discardTitle');
      }

      const cannotMove = busy || !hasSelection;
      setToolbarButtonAriaDisabled(moveParts.button, cannotMove);
      moveParts.button.disabled = cannotMove;
      moveParts.button.title = t('bulk.moveTitle');

      const nextPinIcon: 'pin' | 'pin-off' = summary.allSelectedPinned ? 'pin-off' : 'pin';
      const nextPinTitle = summary.allSelectedPinned ? t('bulk.unpinTitle') : t('bulk.pinTitle');

      if (currentPinIcon !== nextPinIcon) {
        currentPinIcon = nextPinIcon;
        pinParts.iconWrap.replaceChildren(createIcon(nextPinIcon, 13));
      }
      pinSwap.setState(summary.allSelectedPinned ? 1 : 0);
      pinParts.button.title = nextPinTitle;
      pinParts.button.setAttribute('aria-label', nextPinTitle);
      setToolbarButtonAriaDisabled(pinParts.button, busy || !hasSelection);

      setToolbarButtonAriaDisabled(copyUrlsParts.button, busy || !hasSelection);
      setToolbarButtonAriaDisabled(copyMdParts.button, busy || !hasSelection);

      if (!wasVisible) {
        const firstEnabledIdx = toolbarButtons.findIndex(
          (btn) => btn.getAttribute('aria-disabled') !== 'true'
        );
        const activeIdx = firstEnabledIdx >= 0 ? firstEnabledIdx : 0;
        toolbarButtons.forEach((btn, idx) => {
          btn.tabIndex = idx === activeIdx ? 0 : -1;
        });
        wasVisible = true;
      }
    },
  };
}
