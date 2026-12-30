import { t, tCount, type MessageKey } from '../shared/i18n';
import { findMatchingFilter, getTopDomains, type ParsedSearchQuery } from '../shared/search-query';
import {
  STALE_THRESHOLD_DAYS,
  getStaleCountsByThreshold,
  type StaleThresholdDays,
} from '../shared/stale-tabs';
import type { DuplicateGroup, PopupStatePayload } from '../shared/types';
import { isValidSplitViewId } from '../shared/utils';
import { createIcon, el, type IconName } from '../ui/components/dom';

export interface QuickFilterOption {
  token: string;
  labelKey: MessageKey;
  icon: IconName;
  count: number;
  active: boolean;
}

export interface StaleFilterOption {
  token: string;
  days: StaleThresholdDays;
  count: number;
  active: boolean;
}

export interface TopDomainFilterOption {
  token: string;
  domain: string;
  count: number;
  active: boolean;
}

export interface FilterMenuModel {
  quickFilters: QuickFilterOption[];
  staleFilters: StaleFilterOption[];
  topDomains: TopDomainFilterOption[];
  activeFilterCount: number;
}

export interface FilterMenuCallbacks {
  onToggleToken: (token: string) => void;
  onClearFilters: () => void;
}

export function buildFilterMenuModel(
  data: PopupStatePayload,
  effectiveGroups: readonly DuplicateGroup[],
  parsed: ParsedSearchQuery,
  now = Date.now()
): FilterMenuModel {
  const duplicateTabIds = new Set(
    effectiveGroups.flatMap((group) => group.tabs.map((tab) => tab.id))
  );

  let pinnedCount = 0;
  let audibleCount = 0;
  let discardedCount = 0;
  let frozenCount = 0;
  let groupedCount = 0;
  let splitCount = 0;

  for (const tab of data.allTabs) {
    if (tab.pinned) pinnedCount += 1;
    if (tab.audible) audibleCount += 1;
    if (tab.discarded) discardedCount += 1;
    if (tab.frozen) frozenCount += 1;
    if (typeof tab.groupId === 'number' && tab.groupId > -1) groupedCount += 1;
    if (isValidSplitViewId(tab.splitViewId)) splitCount += 1;
  }

  const definitions: Array<{
    token: string;
    labelKey: MessageKey;
    icon: IconName;
    count: number;
  }> = [
    {
      token: 'is:dup',
      labelKey: 'popup.filterOption.dup',
      icon: 'copy',
      count: duplicateTabIds.size,
    },
    { token: 'is:pinned', labelKey: 'popup.filterOption.pinned', icon: 'pin', count: pinnedCount },
    {
      token: 'is:audible',
      labelKey: 'popup.filterOption.audible',
      icon: 'volume',
      count: audibleCount,
    },
    {
      token: 'is:discarded',
      labelKey: 'popup.filterOption.discarded',
      icon: 'moon',
      count: discardedCount,
    },
    {
      token: 'is:frozen',
      labelKey: 'popup.filterOption.frozen',
      icon: 'snowflake',
      count: frozenCount,
    },
    {
      token: 'in:group',
      labelKey: 'popup.filterOption.group',
      icon: 'layers',
      count: groupedCount,
    },
    { token: 'in:split', labelKey: 'popup.filterOption.split', icon: 'columns', count: splitCount },
  ];

  const quickFilters: QuickFilterOption[] = definitions.map((def) => ({
    ...def,
    active: Boolean(findMatchingFilter(parsed.filters, def.token)),
  }));

  const staleCounts = getStaleCountsByThreshold(data.allTabs, now);
  const staleFilters: StaleFilterOption[] = STALE_THRESHOLD_DAYS.map((days) => {
    const token = `older:${days}d`;
    return {
      token,
      days,
      count: staleCounts[days],
      active: Boolean(findMatchingFilter(parsed.filters, token)),
    };
  });

  const topDomains: TopDomainFilterOption[] = getTopDomains(data.allTabs, 3).map((entry) => {
    const token = `site:${entry.domain}`;
    return {
      token,
      domain: entry.domain,
      count: entry.count,
      active: Boolean(findMatchingFilter(parsed.filters, token)),
    };
  });

  return {
    quickFilters,
    staleFilters,
    topDomains,
    activeFilterCount: parsed.filters.length,
  };
}

export function renderFilterPopover(
  popoverEl: HTMLElement,
  model: FilterMenuModel,
  callbacks: FilterMenuCallbacks
): void {
  const activeEl = document.activeElement;
  const focusedToken =
    activeEl instanceof HTMLElement && popoverEl.contains(activeEl)
      ? activeEl.dataset.filterToken
      : undefined;

  const headerChildren: Array<Node | null> = [
    el('span', { className: 'filter-popover__title', text: t('popup.filterMenuTitle') }),
  ];

  if (model.activeFilterCount > 0) {
    const clearBtn = el('button', {
      className: 'filter-popover__clear',
      text: t('popup.filterMenuClear'),
      attrs: {
        type: 'button',
        'aria-label': t('popup.filterMenuClearAria'),
      },
    });
    clearBtn.addEventListener('click', () => callbacks.onClearFilters());
    headerChildren.push(clearBtn);
  }

  const header = el('div', { className: 'filter-popover__header' }, headerChildren);

  const grid = el(
    'div',
    { className: 'filter-popover__grid' },
    model.quickFilters.map((item) => {
      const btn = el(
        'button',
        {
          className:
            item.count === 0
              ? 'filter-popover__item filter-popover__item--empty'
              : 'filter-popover__item',
          title: item.token,
          attrs: {
            type: 'button',
            'aria-pressed': String(item.active),
            'data-filter-token': item.token,
          },
        },
        [
          createIcon(item.icon, 13),
          el('span', { className: 'filter-popover__label', text: t(item.labelKey) }),
          el('span', { className: 'filter-popover__count', text: String(item.count) }),
        ]
      );
      btn.addEventListener('click', () => callbacks.onToggleToken(item.token));
      return btn;
    })
  );

  const staleHeading = el('div', {
    className: 'filter-popover__section-title',
    text: t('popup.filterMenuStaleTitle'),
  });
  const staleGrid = el(
    'div',
    { className: 'filter-popover__stale-grid' },
    model.staleFilters.map((item) => {
      const btn = el(
        'button',
        {
          className:
            item.count === 0
              ? 'filter-popover__item filter-popover__item--stale filter-popover__item--empty'
              : 'filter-popover__item filter-popover__item--stale',
          title: item.token,
          attrs: {
            type: 'button',
            'aria-pressed': String(item.active),
            'aria-label': t('stale.thresholdAria', {
              days: item.days,
              count: tCount(item.count, 'tabNom'),
            }),
            'data-filter-token': item.token,
          },
        },
        [
          el('span', {
            className: 'filter-popover__label',
            text: t('stale.thresholdShort', { days: item.days }),
          }),
          el('span', { className: 'filter-popover__count', text: String(item.count) }),
        ]
      );
      btn.addEventListener('click', () => callbacks.onToggleToken(item.token));
      return btn;
    })
  );

  const sections: Node[] = [header, grid, staleHeading, staleGrid];

  if (model.topDomains.length > 0) {
    const sitesHeading = el('div', {
      className: 'filter-popover__section-title',
      text: t('popup.filterMenuTopSites'),
    });
    const sitesList = el(
      'div',
      { className: 'filter-popover__sites' },
      model.topDomains.map((site) => {
        const btn = el(
          'button',
          {
            className: 'filter-popover__site',
            title: site.token,
            attrs: {
              type: 'button',
              'aria-pressed': String(site.active),
              'data-filter-token': site.token,
            },
          },
          [
            createIcon('globe', 12),
            el('span', { className: 'filter-popover__site-name', text: site.domain }),
            el('span', { className: 'filter-popover__count', text: String(site.count) }),
          ]
        );
        btn.addEventListener('click', () => callbacks.onToggleToken(site.token));
        return btn;
      })
    );
    sections.push(sitesHeading, sitesList);
  }

  sections.push(
    el('p', {
      className: 'filter-popover__hint',
      text: t('popup.filterMenuSyntaxHint'),
    })
  );

  popoverEl.replaceChildren(...sections);

  if (focusedToken) {
    popoverEl
      .querySelector<HTMLButtonElement>(`[data-filter-token="${CSS.escape(focusedToken)}"]`)
      ?.focus({ preventScroll: true });
  }
}

export function positionFilterPopoverFallback(
  triggerEl: HTMLElement,
  popoverEl: HTMLElement
): void {
  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
    if (CSS.supports('position-area: block-end')) {
      popoverEl.style.removeProperty('top');
      popoverEl.style.removeProperty('left');
      popoverEl.style.removeProperty('right');
      return;
    }
  }

  const margin = 8;
  const rect = triggerEl.getBoundingClientRect();
  const popoverRect = popoverEl.getBoundingClientRect();
  const width = popoverRect.width || 316;
  const height = popoverRect.height || 240;

  let top = rect.bottom + 6;
  if (top + height > window.innerHeight - margin && rect.top - 6 - height >= margin) {
    top = rect.top - 6 - height;
  }
  top = Math.max(margin, Math.min(top, window.innerHeight - height - margin));

  const right = Math.max(
    margin,
    Math.min(window.innerWidth - rect.right, window.innerWidth - width - margin)
  );
  popoverEl.style.top = `${Math.round(top)}px`;
  popoverEl.style.right = `${Math.round(right)}px`;
  popoverEl.style.left = 'auto';
}
