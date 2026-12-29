import { t, tCount } from '../shared/i18n';
import type { SearchFilterToken } from '../shared/search-query';
import {
  DEFAULT_STALE_THRESHOLD_DAYS,
  STALE_THRESHOLD_DAYS,
  getStaleActionSummary,
  getStaleAgeDays,
  type StaleThresholdDays,
} from '../shared/stale-tabs';
import type { TabEchoSettings, TabSnapshot } from '../shared/types';
import { hasValidLastAccessed } from '../shared/utils';
import { createButton } from '../ui/components/button';
import { createIcon, el } from '../ui/components/dom';
import { formatExactDateTime } from '../ui/time';

export interface BuildStalePresetControlsParams {
  busy: boolean;
  activeDays: StaleThresholdDays | null;
  olderFilter: Extract<SearchFilterToken, { kind: 'older' }>;
  counts: Record<StaleThresholdDays, number>;
  visibleTabs: readonly TabSnapshot[];
  settings: TabEchoSettings;
  onSetThreshold: (days: StaleThresholdDays) => void;
  onSleepStaleTabs: (tabIds: number[]) => void;
  onSaveAndCloseStaleTabs: (
    tabIds: number[],
    thresholdDays: StaleThresholdDays,
    customTitle?: string
  ) => void;
  onCloseStaleTabs: (tabIds: number[]) => void;
}

export function createStaleNudgeChip(
  count: number,
  onOpenStalePreset: (days?: StaleThresholdDays) => void
): HTMLElement {
  const chip = el(
    'button',
    {
      className: 'stale-nudge-chip',
      title: t('stale.nudgeChipTitle'),
      attrs: {
        type: 'button',
        'aria-label': t('stale.nudgeChipAria', { count: tCount(count, 'tabNom') }),
        'data-all-action': 'filter-stale',
      },
    },
    [createIcon('clock', 12), el('span', { text: t('stale.nudgeChip', { count }) })]
  );
  chip.addEventListener('click', () => onOpenStalePreset(DEFAULT_STALE_THRESHOLD_DAYS));
  return chip;
}

export function createThresholdSwitcher(
  activeDays: StaleThresholdDays | null,
  counts: Record<StaleThresholdDays, number>,
  onSetThreshold: (days: StaleThresholdDays) => void
): HTMLElement {
  const buttons = STALE_THRESHOLD_DAYS.map((days, index) => {
    const selected = days === activeDays;
    const count = counts[days];
    const focusable = activeDays !== null ? selected : index === 0;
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
          tabindex: focusable ? '0' : '-1',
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
    const currentIdx = activeDays !== null ? STALE_THRESHOLD_DAYS.indexOf(activeDays) : -1;
    let nextIdx = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIdx = currentIdx >= 0 ? (currentIdx + 1) % STALE_THRESHOLD_DAYS.length : 0;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIdx =
        currentIdx >= 0
          ? (currentIdx - 1 + STALE_THRESHOLD_DAYS.length) % STALE_THRESHOLD_DAYS.length
          : STALE_THRESHOLD_DAYS.length - 1;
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

export function createStaleAgePill(
  lastAccessed: number | undefined,
  now: number
): { label: string; title: string } | undefined {
  if (!hasValidLastAccessed(lastAccessed)) return undefined;
  const days = getStaleAgeDays(lastAccessed, now);
  return {
    label: t('stale.ageBadge', { days }),
    title: t('stale.ageTitle', {
      time: formatExactDateTime(lastAccessed),
      days: tCount(days, 'day'),
    }),
  };
}

export function buildStalePresetControls(params: BuildStalePresetControlsParams): Node[] {
  const {
    busy,
    activeDays,
    olderFilter,
    counts,
    visibleTabs,
    settings,
    onSetThreshold,
    onSleepStaleTabs,
    onSaveAndCloseStaleTabs,
    onCloseStaleTabs,
  } = params;

  const nodes: Node[] = [createThresholdSwitcher(activeDays, counts, onSetThreshold)];
  if (visibleTabs.length === 0) {
    return nodes;
  }

  const summary = getStaleActionSummary(visibleTabs, settings);
  const sleepCount = summary.sleepableIds.length;
  const saveCount = summary.saveableIds.length;
  const closeCount = summary.closableIds.length;
  const allAlreadyDiscarded = summary.alreadyDiscardedCount === visibleTabs.length;
  const allIncognito = summary.incognitoCount === visibleTabs.length;
  const saveThresholdDays = activeDays ?? DEFAULT_STALE_THRESHOLD_DAYS;
  const customSessionTitle =
    activeDays === null ? t('stale.customSessionTitle', { token: olderFilter.raw }) : undefined;

  nodes.push(
    el('div', { className: 'summary-line stale-summary' }, [
      el('span', {
        text:
          activeDays !== null
            ? t('stale.summary', {
                days: activeDays,
                count: tCount(visibleTabs.length, 'tabNom'),
              })
            : t('stale.customSummary', {
                token: olderFilter.raw,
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
    disabled: busy || sleepCount === 0,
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
    disabled: busy || saveCount === 0,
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
    onClick: () =>
      onSaveAndCloseStaleTabs(summary.saveableIds, saveThresholdDays, customSessionTitle),
  });
  saveCloseBtn.dataset.staleAction = 'save-close';

  const closeBtn = createButton({
    label: closeCount > 0 ? `${t('stale.closeBtn')} (${closeCount})` : t('stale.closeBtn'),
    icon: 'trash',
    iconSize: 13,
    variant: 'ghost',
    size: 'xs',
    className: 'stale-actions__btn stale-actions__btn--close',
    disabled: busy || closeCount === 0,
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

  return nodes;
}
