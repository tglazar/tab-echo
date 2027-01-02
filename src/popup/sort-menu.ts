import { t } from '../shared/i18n';
import type { TabSortBy, TabSortDirection } from '../shared/types';
import { createIcon, el, type IconName } from '../ui/components/dom';

export interface SortTarget {
  windowId: number;
  groupId?: number;
  label: string;
}

export interface SortMenuCallbacks {
  onSort: (target: SortTarget, sortBy: TabSortBy, direction: TabSortDirection) => void;
}

interface SortMenuOption {
  sortBy: TabSortBy;
  direction: TabSortDirection;
  icon: IconName;
  label: () => string;
}

const SORT_OPTIONS: readonly SortMenuOption[] = [
  { sortBy: 'domain', direction: 'asc', icon: 'globe', label: () => t('sort.byDomain') },
  { sortBy: 'title', direction: 'asc', icon: 'list', label: () => t('sort.byTitle') },
  { sortBy: 'lastAccessed', direction: 'desc', icon: 'clock', label: () => t('sort.byRecent') },
  { sortBy: 'lastAccessed', direction: 'asc', icon: 'history', label: () => t('sort.byOldest') },
];

function getEnabledMenuItems(container: HTMLElement): HTMLButtonElement[] {
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)')
  );
}

export function renderSortPopover(
  popoverEl: HTMLElement,
  target: SortTarget,
  callbacks: SortMenuCallbacks
): void {
  const closeAndRun = (sortBy: TabSortBy, direction: TabSortDirection) => {
    try {
      (popoverEl as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
    } catch {
      // Ignore if popover API is unsupported
    }
    callbacks.onSort(target, sortBy, direction);
  };

  const heading = el('div', {
    className: 'move-popover__heading',
    text: target.groupId !== undefined ? t('sort.headingGroup') : t('sort.headingWindow'),
    attrs: { 'aria-hidden': 'true' },
  });

  const items = SORT_OPTIONS.map((option) => {
    const btn = el(
      'button',
      {
        className: 'move-popover__item',
        attrs: {
          type: 'button',
          role: 'menuitem',
          'data-sort-by': option.sortBy,
          'data-sort-direction': option.direction,
        },
      },
      [
        el('span', { className: 'move-popover__icon', attrs: { 'aria-hidden': 'true' } }, [
          createIcon(option.icon, 13),
        ]),
        el('span', { className: 'move-popover__label', text: option.label() }),
      ]
    );
    btn.addEventListener('click', () => closeAndRun(option.sortBy, option.direction));
    return btn;
  });

  popoverEl.replaceChildren(
    el('div', { className: 'move-popover__section', attrs: { role: 'none' } }, [heading, ...items])
  );

  if (!popoverEl.dataset.sortNavBound) {
    popoverEl.dataset.sortNavBound = 'true';
    popoverEl.addEventListener('keydown', (event) => {
      const enabled = getEnabledMenuItems(popoverEl);
      if (enabled.length === 0) return;
      const activeIdx = enabled.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const nextIdx = activeIdx < 0 ? 0 : (activeIdx + 1) % enabled.length;
        enabled[nextIdx]?.focus({ preventScroll: true });
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        const nextIdx = activeIdx <= 0 ? enabled.length - 1 : activeIdx - 1;
        enabled[nextIdx]?.focus({ preventScroll: true });
      } else if (event.key === 'Home') {
        event.preventDefault();
        enabled[0]?.focus({ preventScroll: true });
      } else if (event.key === 'End') {
        event.preventDefault();
        enabled[enabled.length - 1]?.focus({ preventScroll: true });
      }
    });
  }
}

export function positionSortPopover(triggerEl: HTMLElement, popoverEl: HTMLElement): void {
  const margin = 8;
  const rect = triggerEl.getBoundingClientRect();
  const popoverRect = popoverEl.getBoundingClientRect();
  const width = popoverRect.width || 220;
  const height = popoverRect.height || 170;

  let top = rect.bottom + 6;
  if (top + height > window.innerHeight - margin && rect.top - 6 - height >= margin) {
    top = rect.top - 6 - height;
  }
  top = Math.max(margin, Math.min(top, window.innerHeight - height - margin));

  const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
  popoverEl.style.top = `${Math.round(top)}px`;
  popoverEl.style.left = `${Math.round(left)}px`;
  popoverEl.style.right = 'auto';
}
