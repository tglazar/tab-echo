import { isProtectedTab } from '../shared/dedup';
import { t, tCount } from '../shared/i18n';
import {
  STALE_THRESHOLD_DAYS,
  getStaleActionSummary,
  getStaleAgeDays,
  getStaleCountsByThreshold,
  type StaleThresholdDays,
} from '../shared/stale-tabs';
import type { ParsedSearchQuery } from '../shared/search-query';
import type { TabEchoSettings, TabSnapshot } from '../shared/types';
import { hasValidLastAccessed } from '../shared/utils';
import { createButton } from '../ui/components/button';
import { createIcon, el } from '../ui/components/dom';
import { createTabRow } from '../ui/components/tab-row';
import { formatExactDateTime } from '../ui/time';
import { getFilteredStaleTabResults, type UiState } from './state';

export interface RenderStaleViewParams {
  ui: UiState;
  allTabs: readonly TabSnapshot[];
  settings: TabEchoSettings;
  hasQuery: boolean;
  parsed: ParsedSearchQuery;
  now: number;
  dupCountMap: ReadonlyMap<number, number>;
  showWindowBadge: boolean;
  windowLabels: ReadonlyMap<number, string>;
  onSetThreshold: (days: StaleThresholdDays) => void;
  onSleepStaleTabs: (tabIds: number[]) => void;
  onSaveAndCloseStaleTabs: (tabIds: number[], thresholdDays: StaleThresholdDays) => void;
  onCloseStaleTabs: (tabIds: number[]) => void;
  onSwitchTab: (tab: TabSnapshot) => void;
  onCloseTab: (tab: TabSnapshot) => void;
  onToggleSelect: (tab: TabSnapshot, rangeSelect: boolean) => void;
  renderEmptyState: (
    title: string,
    desc: string,
    tone?: 'success' | 'neutral',
    icon?: 'sparkles' | 'search' | 'undo' | 'bookmark'
  ) => HTMLElement;
}

export interface StaleViewResult {
  nodes: Node[];
  visibleIds: number[];
}

function createThresholdSwitcher(
  activeDays: StaleThresholdDays,
  counts: Record<StaleThresholdDays, number>,
  onSetThreshold: (days: StaleThresholdDays) => void
): HTMLElement {
  const buttons = STALE_THRESHOLD_DAYS.map((days) => {
    const selected = days === activeDays;
    const count = counts[days];
    const btn = el(
      'button',
      {
        className: 'segmented-control__item stale-threshold__btn',
        attrs: {
          type: 'button',
          role: 'radio',
          'aria-checked': String(selected),
          'aria-label': t('stale.thresholdAria', {
            days,
            count: tCount(count, 'tabNom'),
          }),
          tabindex: selected ? '0' : '-1',
          'data-stale-threshold': days,
        },
      },
      [
        el('span', {
          className: 'stale-threshold__label',
          text: t('stale.thresholdShort', { days }),
        }),
        el('span', {
          className: 'view-tab__count stale-threshold__count',
          text: String(count),
          attrs: { 'data-zero': String(count === 0), 'aria-hidden': 'true' },
        }),
      ]
    );
    btn.addEventListener('click', () => {
      if (days !== activeDays) {
        onSetThreshold(days);
      }
    });
    return btn;
  });

  const group = el(
    'div',
    {
      className: 'segmented-control stale-thresholds',
      attrs: {
        role: 'radiogroup',
        'aria-label': t('stale.thresholdGroupAria'),
      },
    },
    buttons
  );

  group.addEventListener('keydown', (event) => {
    const currentIdx = STALE_THRESHOLD_DAYS.indexOf(activeDays);
    let nextIdx = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIdx = (currentIdx + 1) % STALE_THRESHOLD_DAYS.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIdx = (currentIdx - 1 + STALE_THRESHOLD_DAYS.length) % STALE_THRESHOLD_DAYS.length;
    } else if (event.key === 'Home') {
      nextIdx = 0;
    } else if (event.key === 'End') {
      nextIdx = STALE_THRESHOLD_DAYS.length - 1;
    }
    if (nextIdx >= 0) {
      event.preventDefault();
      event.stopPropagation();
      onSetThreshold(STALE_THRESHOLD_DAYS[nextIdx]!);
    }
  });

  return group;
}

export function renderStaleView(params: RenderStaleViewParams): StaleViewResult {
  const {
    ui,
    allTabs,
    settings,
    hasQuery,
    parsed,
    now,
    dupCountMap,
    showWindowBadge,
    windowLabels,
    onSetThreshold,
    onSleepStaleTabs,
    onSaveAndCloseStaleTabs,
    onCloseStaleTabs,
    onSwitchTab,
    onCloseTab,
    onToggleSelect,
    renderEmptyState,
  } = params;

  const activeDays = ui.staleThresholdDays;
  const counts = getStaleCountsByThreshold(allTabs, now);
  const matches = getFilteredStaleTabResults(ui, now, parsed);
  const visibleTabs = matches.map((match) => match.tab);
  const visibleIds = visibleTabs.map((tab) => tab.id);

  const nodes: Node[] = [createThresholdSwitcher(activeDays, counts, onSetThreshold)];

  if (matches.length === 0) {
    nodes.push(
      hasQuery
        ? renderEmptyState(
            t('stale.emptySearchTitle'),
            t('stale.emptySearchDesc', { query: ui.query.trim() }),
            'neutral',
            'search'
          )
        : renderEmptyState(
            t('stale.emptyTitle'),
            t('stale.emptyDesc', { days: activeDays }),
            'success',
            'sparkles'
          )
    );
    return { nodes, visibleIds: [] };
  }

  const summary = getStaleActionSummary(visibleTabs, settings);
  const sleepCount = summary.sleepableIds.length;
  const saveCount = summary.saveableIds.length;
  const closeCount = summary.closableIds.length;
  const allAlreadyDiscarded = summary.alreadyDiscardedCount === visibleTabs.length;
  const allIncognito = summary.incognitoCount === visibleTabs.length;

  nodes.push(
    el('div', { className: 'summary-line stale-summary' }, [
      el('span', {
        text: t('stale.summary', {
          days: activeDays,
          count: tCount(visibleTabs.length, 'tabNom'),
        }),
      }),
      el('span', { className: 'summary-line__hint', text: t('stale.summaryHint') }),
    ])
  );

  const sleepBtn = createButton({
    label: sleepCount > 0 ? `${t('stale.sleepBtn')} (${sleepCount})` : t('stale.sleepBtn'),
    icon: 'moon',
    iconSize: 13,
    variant: 'bezeled',
    size: 'xs',
    className: 'stale-actions__btn',
    disabled: ui.busy || sleepCount === 0,
    title:
      sleepCount > 0
        ? t('stale.sleepBtnTitle', { count: tCount(sleepCount, 'tab') })
        : allAlreadyDiscarded
          ? t('stale.sleepDisabledAlready')
          : t('stale.sleepDisabledProtected'),
    ariaLabel:
      sleepCount > 0
        ? t('stale.sleepBtnAria', { count: tCount(sleepCount, 'tab') })
        : allAlreadyDiscarded
          ? t('stale.sleepDisabledAlready')
          : t('stale.sleepDisabledProtected'),
    onClick: () => onSleepStaleTabs(summary.sleepableIds),
  });
  sleepBtn.dataset.staleAction = 'sleep';

  const saveCloseBtn = createButton({
    label: saveCount > 0 ? `${t('stale.saveCloseBtn')} (${saveCount})` : t('stale.saveCloseBtn'),
    icon: 'bookmark-plus',
    iconSize: 13,
    variant: 'secondary',
    size: 'xs',
    className: 'stale-actions__btn',
    disabled: ui.busy || saveCount === 0,
    title:
      saveCount > 0
        ? t('stale.saveCloseBtnTitle', { count: tCount(saveCount, 'tab') })
        : allIncognito
          ? t('stale.saveCloseDisabledIncognito')
          : t('stale.saveCloseDisabledNone'),
    ariaLabel:
      saveCount > 0
        ? t('stale.saveCloseBtnAria', { count: tCount(saveCount, 'tab') })
        : allIncognito
          ? t('stale.saveCloseDisabledIncognito')
          : t('stale.saveCloseDisabledNone'),
    onClick: () => onSaveAndCloseStaleTabs(summary.saveableIds, activeDays),
  });
  saveCloseBtn.dataset.staleAction = 'save-close';

  const closeBtn = createButton({
    label: closeCount > 0 ? `${t('stale.closeBtn')} (${closeCount})` : t('stale.closeBtn'),
    icon: 'trash',
    iconSize: 13,
    variant: 'danger',
    size: 'xs',
    className: 'stale-actions__btn',
    disabled: ui.busy || closeCount === 0,
    title:
      closeCount > 0
        ? t('stale.closeBtnTitle', { count: tCount(closeCount, 'tab') })
        : t('stale.closeDisabledProtected'),
    ariaLabel:
      closeCount > 0
        ? t('stale.closeBtnAria', { count: tCount(closeCount, 'tab') })
        : t('stale.closeDisabledProtected'),
    onClick: () => onCloseStaleTabs(summary.closableIds),
  });
  closeBtn.dataset.staleAction = 'close';

  nodes.push(
    el(
      'div',
      {
        className: 'stale-actions',
        attrs: { role: 'toolbar', 'aria-label': t('stale.actionsAria') },
      },
      [sleepBtn, saveCloseBtn, closeBtn]
    )
  );

  if (summary.protectedCount > 0) {
    nodes.push(
      el('p', { className: 'stale-note' }, [
        createIcon('shield', 12),
        el('span', {
          text: t('stale.protectedNote', { count: tCount(summary.protectedCount, 'tabNom') }),
        }),
      ])
    );
  }

  if (summary.incognitoCount > 0) {
    nodes.push(
      el('p', { className: 'stale-note' }, [
        createIcon('shield', 12),
        el('span', {
          text: t('stale.incognitoNote', { count: tCount(summary.incognitoCount, 'tabNom') }),
        }),
      ])
    );
  }

  nodes.push(
    el(
      'ul',
      { className: 'tabs-list-card', attrs: { role: 'list' } },
      matches.map((match) => {
        const { tab } = match;
        const agePill = hasValidLastAccessed(tab.lastAccessed)
          ? (() => {
              const days = getStaleAgeDays(tab.lastAccessed, now);
              return {
                label: t('stale.ageBadge', { days }),
                title: t('stale.ageTitle', {
                  time: formatExactDateTime(tab.lastAccessed),
                  days: tCount(days, 'day'),
                }),
              };
            })()
          : undefined;

        return createTabRow({
          tab,
          isProtected: isProtectedTab(tab, settings),
          duplicateCount: dupCountMap.get(tab.id),
          windowLabel: showWindowBadge ? windowLabels.get(tab.windowId) : undefined,
          agePill,
          selected: ui.selectedTabIds.has(tab.id),
          titleMatchIndices: hasQuery ? match.titleIndices : undefined,
          urlMatchIndices: hasQuery ? match.urlIndices : undefined,
          onSwitch: onSwitchTab,
          onClose: onCloseTab,
          onToggleSelect,
        });
      })
    )
  );

  return { nodes, visibleIds };
}
