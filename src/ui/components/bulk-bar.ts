import { countLabelPl } from '../../shared/pluralize';
import type { SelectionSummary } from '../../shared/selection';
import { createButton } from './button';
import { createIcon, el, type IconName } from './dom';

export interface BulkBarCallbacks {
  onToggleSelectAllVisible: () => void;
  onClearSelection: () => void;
  onCloseSelected: () => void;
  onGroupSelected: () => void;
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
  update: (state: BulkBarState) => void;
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
  collapsibleLabel?: boolean;
  onClick: () => void;
}): ToolbarButtonParts {
  const iconWrap = el('span', { className: 'btn__icon', attrs: { 'aria-hidden': 'true' } }, [
    createIcon(options.icon, 13),
  ]);
  const labelEl = el('span', {
    className: options.collapsibleLabel ? 'bulk-bar__btn-label--collapsible' : undefined,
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
      'aria-label': 'Zaznacz lub odznacz wszystkie widoczne karty',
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
      title: 'Zaznacz lub odznacz wszystkie widoczne karty (⌘A / Ctrl+A)',
      attrs: { for: 'bulk-select-all' },
    },
    [selectAllInput, countText]
  );

  const clearBtn = createButton({
    label: 'Wyczyść',
    variant: 'ghost',
    size: 'xs',
    title: 'Wyczyść zaznaczenie (Esc)',
    onClick: callbacks.onClearSelection,
  });

  const header = el('div', { className: 'bulk-bar__header' }, [selectAllLabel, clearBtn]);

  const closeParts = createToolbarButton({
    icon: 'trash',
    label: 'Zamknij',
    title: 'Zamknij zaznaczone karty (Del)',
    ariaLabel: 'Zamknij zaznaczone karty',
    className: 'btn--danger',
    onClick: callbacks.onCloseSelected,
  });

  const groupParts = createToolbarButton({
    icon: 'folder',
    label: 'Grupuj',
    title: 'Utwórz grupę kart z zaznaczonych',
    ariaLabel: 'Grupuj zaznaczone karty',
    className: 'btn--secondary',
    collapsibleLabel: true,
    onClick: callbacks.onGroupSelected,
  });

  const pinParts = createToolbarButton({
    icon: 'pin',
    label: 'Przypnij',
    title: 'Przypnij zaznaczone karty',
    ariaLabel: 'Przypnij zaznaczone karty',
    className: 'btn--secondary',
    collapsibleLabel: true,
    onClick: callbacks.onTogglePinSelected,
  });

  const copyUrlsParts = createToolbarButton({
    icon: 'link',
    label: 'URL',
    title: 'Kopiuj jako listę URL',
    ariaLabel: 'URL — kopiuj zaznaczone jako listę URL',
    className: 'btn--secondary',
    onClick: callbacks.onCopySelectedUrls,
  });

  const copyMdParts = createToolbarButton({
    icon: 'file-text',
    label: 'MD',
    title: 'Kopiuj jako listę Markdown',
    ariaLabel: 'MD — kopiuj zaznaczone jako listę Markdown',
    className: 'btn--secondary',
    onClick: callbacks.onCopySelectedMarkdown,
  });

  const manageGroup = el(
    'div',
    {
      className: 'bulk-bar__group',
      attrs: { role: 'group', 'aria-label': 'Zarządzanie kartami' },
    },
    [closeParts.button, groupParts.button, pinParts.button]
  );

  const separator = el('span', {
    className: 'bulk-bar__sep',
    attrs: { role: 'separator', 'aria-orientation': 'vertical' },
  });

  const copyGroup = el(
    'div',
    {
      className: 'bulk-bar__group',
      attrs: { role: 'group', 'aria-label': 'Kopiowanie do schowka' },
    },
    [copyUrlsParts.button, copyMdParts.button]
  );

  const toolbar = el(
    'div',
    {
      className: 'bulk-bar__toolbar',
      attrs: {
        role: 'toolbar',
        'aria-label': 'Akcje dla zaznaczonych kart',
      },
    },
    [manageGroup, separator, copyGroup]
  );

  installRovingTabindex(toolbar, [
    closeParts.button,
    groupParts.button,
    pinParts.button,
    copyUrlsParts.button,
    copyMdParts.button,
  ]);

  const element = el(
    'section',
    {
      className: 'bulk-bar',
      attrs: { 'aria-label': 'Akcje zbiorcze', hidden: true },
    },
    [header, toolbar]
  );

  let currentPinIcon: 'pin' | 'pin-off' = 'pin';

  return {
    element,
    update(state: BulkBarState) {
      const { visible, summary, visibleTabCount, busy } = state;
      element.hidden = !visible;
      if (!visible) return;

      selectAllInput.checked = summary.allVisibleSelected;
      selectAllInput.indeterminate = summary.someVisibleSelected;
      selectAllInput.disabled = busy || visibleTabCount === 0;

      const baseCount = countLabelPl(summary.selectedCount, [
        'zaznaczona',
        'zaznaczone',
        'zaznaczonych',
      ]);
      countText.textContent =
        summary.selectedCount > summary.visibleSelectedCount
          ? `${baseCount} (${summary.visibleSelectedCount} w widoku)`
          : baseCount;

      clearBtn.disabled = busy;

      const hasSelection = summary.selectedCount > 0;
      setToolbarButtonAriaDisabled(closeParts.button, busy || !hasSelection);

      const cannotGroup = busy || summary.groupableCount === 0;
      setToolbarButtonAriaDisabled(groupParts.button, cannotGroup);
      groupParts.button.title =
        summary.groupableCount === 0
          ? 'Przypiętych kart nie można grupować w Chrome'
          : 'Utwórz grupę kart z zaznaczonych';

      const nextPinIcon: 'pin' | 'pin-off' = summary.allSelectedPinned ? 'pin-off' : 'pin';
      const nextPinLabel = summary.allSelectedPinned ? 'Odepnij' : 'Przypnij';
      const nextPinTitle = summary.allSelectedPinned
        ? 'Odepnij zaznaczone karty'
        : 'Przypnij zaznaczone karty';

      if (currentPinIcon !== nextPinIcon) {
        currentPinIcon = nextPinIcon;
        pinParts.iconWrap.replaceChildren(createIcon(nextPinIcon, 13));
      }
      pinParts.labelEl.textContent = nextPinLabel;
      pinParts.button.title = nextPinTitle;
      pinParts.button.setAttribute('aria-label', nextPinTitle);
      setToolbarButtonAriaDisabled(pinParts.button, busy || !hasSelection);

      setToolbarButtonAriaDisabled(copyUrlsParts.button, busy || !hasSelection);
      setToolbarButtonAriaDisabled(copyMdParts.button, busy || !hasSelection);
    },
  };
}
