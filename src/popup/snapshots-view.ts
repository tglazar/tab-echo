import { t, tCount } from '../shared/i18n';
import type { AutoSnapshot, AutoSnapshotSettings, SavedSessionGroup } from '../shared/types';
import { createButton } from '../ui/components/button';
import { createHighlightedText, createIcon, el } from '../ui/components/dom';
import { formatExactDateTime, formatRelativeTime } from '../ui/time';
import { getFilteredAutoSnapshots, type UiState } from './state';

export type EmptyStateIcon = 'sparkles' | 'search' | 'undo' | 'bookmark' | 'shield' | 'history';

export interface RenderSnapshotsViewParams {
  ui: UiState;
  snapshots: readonly AutoSnapshot[];
  autoSnapshotSettings: AutoSnapshotSettings;
  hasQuery: boolean;
  optionsStrip: HTMLElement;
  createGroupChip: (group: SavedSessionGroup, tabCount: number, compact?: boolean) => HTMLElement;
  onEnableAutoSnapshots: () => void;
  onCaptureSnapshot: () => void;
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
  renderEmptyState: (
    title: string,
    desc: string,
    tone?: 'success' | 'neutral',
    icon?: EmptyStateIcon
  ) => HTMLElement;
}

export function renderSnapshotsView(params: RenderSnapshotsViewParams): Node[] {
  const {
    ui,
    snapshots,
    autoSnapshotSettings,
    hasQuery,
    optionsStrip,
    createGroupChip,
    onEnableAutoSnapshots,
    onCaptureSnapshot,
    onOpenAutoSnapshotSettings,
    onRequestClearSnapshots,
    onCancelClearSnapshots,
    onClearAutoSnapshots,
    onToggleSnapshotExpand,
    onRestoreSnapshot,
    onPromoteSnapshot,
    onExportSnapshot,
    onDeleteSnapshot,
    renderEmptyState,
  } = params;

  if (snapshots.length === 0) {
    if (!autoSnapshotSettings.enabled) {
      const empty = renderEmptyState(
        t('snapshots.emptyDisabledTitle'),
        t('snapshots.emptyDisabledDesc'),
        'neutral',
        'shield'
      );
      const enableBtn = createButton({
        label: t('snapshots.emptyEnableCta', { interval: autoSnapshotSettings.intervalMinutes }),
        icon: 'shield',
        variant: 'bezeled',
        size: 'sm',
        className: 'saved-empty__cta',
        disabled: ui.busy,
        onClick: onEnableAutoSnapshots,
      });
      enableBtn.dataset.snapshotAction = 'enable-auto';

      const captureBtn = createButton({
        label: t('snapshots.emptyCaptureCta'),
        icon: 'bookmark-plus',
        variant: 'secondary',
        size: 'sm',
        disabled: ui.busy,
        onClick: onCaptureSnapshot,
      });
      captureBtn.dataset.snapshotAction = 'capture-empty';

      empty.append(el('div', { className: 'saved-empty__actions' }, [enableBtn, captureBtn]));
      return [empty];
    }

    const empty = renderEmptyState(
      t('snapshots.emptyEnabledTitle'),
      t('snapshots.emptyEnabledDesc', {
        interval: autoSnapshotSettings.intervalMinutes,
        max: autoSnapshotSettings.maxSnapshots,
      }),
      'neutral',
      'history'
    );
    const captureBtn = createButton({
      label: t('snapshots.emptyCaptureCta'),
      icon: 'bookmark-plus',
      variant: 'bezeled',
      size: 'sm',
      className: 'saved-empty__cta',
      disabled: ui.busy,
      onClick: onCaptureSnapshot,
    });
    captureBtn.dataset.snapshotAction = 'capture-empty';

    const settingsBtn = createButton({
      label: t('snapshots.emptySettingsCta'),
      icon: 'settings',
      variant: 'secondary',
      size: 'sm',
      disabled: ui.busy,
      title: t('snapshots.settingsBtnTitle'),
      ariaLabel: t('snapshots.settingsBtnAria'),
      onClick: onOpenAutoSnapshotSettings,
    });
    settingsBtn.dataset.snapshotAction = 'settings-empty';

    empty.append(el('div', { className: 'saved-empty__actions' }, [captureBtn, settingsBtn]));
    return [empty];
  }

  const filtered = getFilteredAutoSnapshots(snapshots, ui.query);
  if (filtered.length === 0) {
    return [
      renderEmptyState(
        t('snapshots.emptySearchTitle'),
        t('snapshots.emptySearchDesc', { query: ui.query.trim() }),
        'neutral',
        'search'
      ),
    ];
  }

  const nodes: Node[] = [];
  if (!hasQuery) {
    const statusText = autoSnapshotSettings.enabled
      ? t('snapshots.summaryAuto', {
          interval: autoSnapshotSettings.intervalMinutes,
          count: snapshots.length,
          max: autoSnapshotSettings.maxSnapshots,
        })
      : t('snapshots.summaryOff', {
          count: tCount(snapshots.length, 'snapshot'),
        });

    let summaryActions: HTMLElement;
    if (ui.confirmClearSnapshots) {
      const cancelBtn = createButton({
        label: t('common.cancel'),
        variant: 'ghost',
        size: 'xs',
        disabled: ui.busy,
        onClick: onCancelClearSnapshots,
      });
      cancelBtn.dataset.snapshotAction = 'cancel';

      const confirmBtn = createButton({
        label: t('common.confirm'),
        variant: 'danger-solid',
        size: 'xs',
        disabled: ui.busy,
        onClick: onClearAutoSnapshots,
      });
      confirmBtn.dataset.snapshotAction = 'confirm';

      summaryActions = el('div', { className: 'history-summary__actions' }, [
        cancelBtn,
        confirmBtn,
      ]);
    } else {
      const captureBtn = createButton({
        label: t('snapshots.captureBtn'),
        icon: 'bookmark-plus',
        variant: 'ghost',
        size: 'xs',
        className: 'snapshot-summary__capture-btn',
        disabled: ui.busy,
        title: t('snapshots.captureBtnTitle'),
        ariaLabel: t('snapshots.captureBtnAria'),
        onClick: onCaptureSnapshot,
      });
      captureBtn.dataset.snapshotAction = 'capture';

      const settingsBtn = createButton({
        icon: 'settings',
        iconSize: 13,
        variant: 'icon',
        size: 'xs',
        disabled: ui.busy,
        title: t('snapshots.settingsBtnTitle'),
        ariaLabel: t('snapshots.settingsBtnAria'),
        onClick: onOpenAutoSnapshotSettings,
      });
      settingsBtn.dataset.snapshotAction = 'settings';

      const clearBtn = createButton({
        label: t('common.clear'),
        icon: 'trash',
        variant: 'ghost',
        size: 'xs',
        className: 'snapshot-summary__clear-btn',
        disabled: ui.busy,
        title: t('snapshots.clearAria'),
        ariaLabel: t('snapshots.clearAria'),
        onClick: onRequestClearSnapshots,
      });
      clearBtn.dataset.snapshotAction = 'clear';

      summaryActions = el('div', { className: 'history-summary__actions' }, [
        captureBtn,
        settingsBtn,
        clearBtn,
      ]);
    }

    nodes.push(
      el('div', { className: 'summary-line history-summary snapshot-summary' }, [
        el('span', { text: statusText }),
        summaryActions,
      ])
    );
  }

  nodes.push(optionsStrip);

  for (const match of filtered) {
    const { snapshot, windows: matchedWindows } = match;
    const isExpanded = hasQuery || ui.expandedSnapshotIds.has(snapshot.id);
    const relativeTime = formatRelativeTime(snapshot.createdAt);
    const exactTime = formatExactDateTime(snapshot.createdAt);
    const isoTime = new Date(snapshot.createdAt).toISOString();
    const metaText = t('snapshots.meta', {
      windows: tCount(snapshot.windowCount, 'window'),
      tabs: tCount(snapshot.tabCount, 'tabNom'),
    });
    const reasonLabel = t(`snapshots.reason.${snapshot.reason}`);
    const bodyId = `snapshot-body-${snapshot.id}`;

    const toggleBtn = el(
      'button',
      {
        className: 'snapshot-card__toggle',
        title: exactTime,
        attrs: {
          type: 'button',
          disabled: hasQuery,
          'aria-expanded': String(isExpanded),
          'aria-controls': isExpanded ? bodyId : undefined,
          'aria-label': isExpanded
            ? t('snapshots.collapseAria', { time: relativeTime, meta: metaText })
            : t('snapshots.expandAria', { time: relativeTime, meta: metaText }),
          'data-snapshot-action': 'toggle',
          'data-snapshot-id': snapshot.id,
        },
      },
      [
        el('span', { className: 'collapsible-header__chevron', attrs: { 'aria-hidden': 'true' } }, [
          createIcon('chevron-down', 13),
        ]),
        el('span', { className: 'snapshot-card__heading' }, [
          el('span', { className: 'snapshot-card__time-row' }, [
            el('time', {
              className: 'snapshot-card__time',
              text: relativeTime,
              title: exactTime,
              attrs: { datetime: isoTime },
            }),
            el('span', {
              className:
                snapshot.reason === 'auto'
                  ? 'pill pill--neutral snapshot-card__reason'
                  : 'pill pill--brand snapshot-card__reason',
              text: reasonLabel,
            }),
          ]),
          el('span', { className: 'snapshot-card__meta', text: metaText }),
        ]),
      ]
    );
    toggleBtn.addEventListener('click', () => {
      if (hasQuery) return;
      onToggleSnapshotExpand(snapshot.id);
    });

    const restoreBtn = createButton({
      label: t('snapshots.restoreBtn'),
      icon: 'folder-open',
      variant: 'bezeled',
      size: 'xs',
      className: 'snapshot-card__restore-btn',
      disabled: ui.busy,
      title: t('snapshots.restoreBtnTitle'),
      ariaLabel: t('snapshots.restoreBtnAria', { time: relativeTime }),
      onClick: () => onRestoreSnapshot(snapshot.id),
    });
    restoreBtn.dataset.snapshotAction = 'restore';
    restoreBtn.dataset.snapshotId = snapshot.id;

    const actions: Array<HTMLElement | null> = [restoreBtn];

    if (snapshot.windowCount === 1) {
      const restoreCurrentBtn = createButton({
        icon: 'popup-window',
        iconSize: 13,
        variant: 'icon',
        size: 'xs',
        disabled: ui.busy,
        title: t('snapshots.restoreCurrentBtnTitle'),
        ariaLabel: t('snapshots.restoreCurrentBtnAria', { time: relativeTime }),
        onClick: () => onRestoreSnapshot(snapshot.id, { windowIndex: 0, target: 'current-window' }),
      });
      restoreCurrentBtn.dataset.snapshotAction = 'restore-current';
      restoreCurrentBtn.dataset.snapshotId = snapshot.id;
      actions.push(restoreCurrentBtn);
    }

    const promoteBtn = createButton({
      icon: 'bookmark-plus',
      iconSize: 13,
      variant: 'icon',
      size: 'xs',
      disabled: ui.busy,
      title: t('snapshots.promoteBtnTitle'),
      ariaLabel: t('snapshots.promoteBtnAria', { time: relativeTime }),
      onClick: () => onPromoteSnapshot(snapshot.id),
    });
    promoteBtn.dataset.snapshotAction = 'promote';
    promoteBtn.dataset.snapshotId = snapshot.id;
    actions.push(promoteBtn);

    const exportBtn = createButton({
      icon: 'download',
      iconSize: 13,
      variant: 'icon',
      size: 'xs',
      disabled: ui.busy,
      title: t('snapshots.exportTitle'),
      ariaLabel: t('snapshots.exportAria', { time: relativeTime }),
      onClick: () => onExportSnapshot(snapshot),
    });
    exportBtn.dataset.snapshotAction = 'export';
    exportBtn.dataset.snapshotId = snapshot.id;
    actions.push(exportBtn);

    const deleteBtn = createButton({
      icon: 'x',
      iconSize: 13,
      variant: 'icon',
      size: 'xs',
      className: 'saved-card__delete',
      disabled: ui.busy,
      title: t('snapshots.deleteTitle'),
      ariaLabel: t('snapshots.deleteAria', { time: relativeTime }),
      onClick: () => onDeleteSnapshot(snapshot.id),
    });
    deleteBtn.dataset.snapshotAction = 'delete';
    deleteBtn.dataset.snapshotId = snapshot.id;
    actions.push(deleteBtn);

    const header = el('div', { className: 'dup-card__header snapshot-card__header' }, [
      el('h2', { className: 'snapshot-card__title' }, [toggleBtn]),
      el('div', { className: 'dup-card__actions' }, actions),
    ]);

    const cardChildren: Array<Node | null> = [header];

    if (isExpanded) {
      const bodyChildren: Node[] = [];
      const showWindowHeaders =
        snapshot.windowCount > 1 || snapshot.windows.some((win) => Boolean(win.customName));

      for (const winMatch of matchedWindows) {
        const { windowIndex, tabs } = winMatch;
        const origWindow = snapshot.windows[windowIndex];
        if (!origWindow) continue;

        const windowChildren: Array<Node | null> = [];

        if (showWindowHeaders) {
          const winNumber = windowIndex + 1;
          const newWinBtn = createButton({
            label: t('snapshots.windowNewBtn'),
            icon: 'external',
            iconSize: 11,
            variant: 'ghost',
            size: 'xs',
            disabled: ui.busy,
            title: t('snapshots.windowNewTitle'),
            ariaLabel: t('snapshots.windowNewAria', { index: winNumber }),
            onClick: () => onRestoreSnapshot(snapshot.id, { windowIndex, target: 'new-window' }),
          });
          newWinBtn.dataset.snapshotAction = `win-new-${windowIndex}`;
          newWinBtn.dataset.snapshotId = snapshot.id;

          const currentWinBtn = createButton({
            label: t('snapshots.windowCurrentBtn'),
            icon: 'popup-window',
            iconSize: 11,
            variant: 'ghost',
            size: 'xs',
            disabled: ui.busy,
            title: t('snapshots.windowCurrentTitle'),
            ariaLabel: t('snapshots.windowCurrentAria', { index: winNumber }),
            onClick: () =>
              onRestoreSnapshot(snapshot.id, { windowIndex, target: 'current-window' }),
          });
          currentWinBtn.dataset.snapshotAction = `win-current-${windowIndex}`;
          currentWinBtn.dataset.snapshotId = snapshot.id;

          const promoteWinBtn = createButton({
            icon: 'bookmark-plus',
            iconSize: 12,
            variant: 'icon',
            size: 'xs',
            disabled: ui.busy,
            title: t('snapshots.windowPromoteTitle'),
            ariaLabel: t('snapshots.windowPromoteAria', { index: winNumber }),
            onClick: () => onPromoteSnapshot(snapshot.id, windowIndex),
          });
          promoteWinBtn.dataset.snapshotAction = `win-promote-${windowIndex}`;
          promoteWinBtn.dataset.snapshotId = snapshot.id;

          const countDisplay =
            tabs.length < winMatch.totalTabCount
              ? `${tabs.length}/${winMatch.totalTabCount}`
              : tabs.length;
          windowChildren.push(
            el('div', { className: 'snapshot-window__header' }, [
              el('h3', {
                className: 'snapshot-window__title',
                title: origWindow.customName || undefined,
                text: origWindow.customName
                  ? t('snapshots.windowNamedHeading', {
                      name: origWindow.customName,
                      count: countDisplay,
                    })
                  : t('snapshots.windowHeading', {
                      index: winNumber,
                      count: countDisplay,
                    }),
              }),
              el('div', { className: 'snapshot-window__actions' }, [
                newWinBtn,
                currentWinBtn,
                promoteWinBtn,
              ]),
            ])
          );
        }

        const groupByKey = new Map<string, SavedSessionGroup>();
        const groupTabCounts = new Map<string, number>();
        for (const group of origWindow.groups ?? []) {
          groupByKey.set(group.id, group);
          groupTabCounts.set(group.id, 0);
        }
        for (const savedTab of origWindow.tabs) {
          if (!savedTab.pinned && savedTab.groupKey && groupTabCounts.has(savedTab.groupKey)) {
            groupTabCounts.set(savedTab.groupKey, (groupTabCounts.get(savedTab.groupKey) ?? 0) + 1);
          }
        }

        const visibleGroups = (origWindow.groups ?? []).filter((group) =>
          tabs.some((entry) => !entry.tab.pinned && entry.tab.groupKey === group.id)
        );
        if (visibleGroups.length > 0) {
          windowChildren.push(
            el(
              'div',
              {
                className: 'saved-card__groups snapshot-window__groups',
                attrs: { role: 'group', 'aria-label': t('saved.group.listAria') },
              },
              visibleGroups.map((group) =>
                createGroupChip(group, groupTabCounts.get(group.id) ?? 0, false)
              )
            )
          );
        }

        const list = el(
          'ul',
          { className: 'dup-card__list', attrs: { role: 'list' } },
          tabs.map((entry) => {
            const { tab, displayTitle, displayUrl, titleIndices, urlIndices } = entry;

            const titleEl = el('span', { className: 'tab-row__title' });
            if (titleIndices.length > 0) {
              titleEl.append(createHighlightedText(displayTitle, titleIndices));
            } else {
              titleEl.textContent = displayTitle;
            }

            const urlEl = el('span', { className: 'tab-row__url' });
            if (urlIndices.length > 0) {
              urlEl.append(createHighlightedText(displayUrl, urlIndices));
            } else {
              urlEl.textContent = displayUrl;
            }

            const mainBtn = el(
              'button',
              {
                className: 'tab-row__main',
                title: t('snapshots.openTabTitle', { title: displayTitle, url: tab.url }),
                attrs: { type: 'button', disabled: ui.busy },
              },
              [
                el('span', { className: 'snapshot-row__icon', attrs: { 'aria-hidden': 'true' } }, [
                  createIcon('history', 12.5),
                ]),
                el('span', { className: 'tab-row__content' }, [
                  el('span', { className: 'tab-row__title-line' }, [
                    el('span', { className: 'visually-hidden', text: t('snapshots.openTabSr') }),
                    titleEl,
                  ]),
                  urlEl,
                ]),
              ]
            );
            mainBtn.addEventListener('click', () =>
              onRestoreSnapshot(snapshot.id, {
                windowIndex,
                tabId: tab.id,
                target: 'current-window',
              })
            );

            const row = el(
              'li',
              {
                className: 'tab-row saved-row snapshot-row',
                attrs: {
                  'data-snapshot-id': snapshot.id,
                  'data-snapshot-window-index': windowIndex,
                  'data-snapshot-tab-id': tab.id,
                },
              },
              [mainBtn]
            );

            const rowGroup = !tab.pinned && tab.groupKey ? groupByKey.get(tab.groupKey) : undefined;
            if (tab.pinned || rowGroup) {
              row.append(
                el('div', { className: 'tab-row__pills' }, [
                  tab.pinned
                    ? el('span', { className: 'pill pill--warning', text: t('tab.pinned') })
                    : null,
                  rowGroup
                    ? createGroupChip(rowGroup, groupTabCounts.get(rowGroup.id) ?? 1, true)
                    : null,
                ])
              );
            }

            return row;
          })
        );

        windowChildren.push(list);
        bodyChildren.push(
          el(
            'div',
            {
              className: showWindowHeaders
                ? 'snapshot-window snapshot-window--multi'
                : 'snapshot-window',
            },
            windowChildren
          )
        );
      }

      cardChildren.push(
        el(
          'div',
          {
            id: bodyId,
            className: 'snapshot-card__body',
          },
          bodyChildren
        )
      );
    }

    nodes.push(
      el(
        'article',
        {
          className: isExpanded
            ? 'dup-card snapshot-card snapshot-card--expanded'
            : 'dup-card snapshot-card',
          attrs: { 'data-snapshot-card-id': snapshot.id },
        },
        cardChildren
      )
    );
  }

  return nodes;
}
