import { t, tCount } from '../shared/i18n';
import {
  DEFAULT_LAZY_RESTORE_THRESHOLD,
  MAX_SESSION_TITLE_LEN,
  type AutoSnapshot,
  type AutoSnapshotSettings,
  type SavedSession,
  type SavedSessionGroup,
} from '../shared/types';
import { createButton } from '../ui/components/button';
import { createHighlightedText, createIcon, el } from '../ui/components/dom';
import { createToggleRow } from '../ui/components/toggle-switch';
import { formatExactDateTime, formatRelativeTime } from '../ui/time';
import { renderSnapshotsView, type EmptyStateIcon } from './snapshots-view';
import { getFilteredSavedSessions, type SavedSubView, type UiState } from './state';

export function createGroupChip(
  group: SavedSessionGroup,
  tabCount: number,
  compact = false
): HTMLElement {
  const name = group.title || t('saved.group.unnamed');
  const colorLabel = t(`saved.group.color.${group.color}`);
  const tabsLabel = tCount(tabCount, 'tabNom');
  const titleText = group.collapsed
    ? t('saved.group.chipTitleCollapsed', { name, color: colorLabel, tabs: tabsLabel })
    : t('saved.group.chipTitle', { name, color: colorLabel, tabs: tabsLabel });

  return el(
    'span',
    {
      className: compact
        ? `saved-group-chip saved-group-chip--row saved-group-chip--${group.color}`
        : `saved-group-chip saved-group-chip--${group.color}`,
      title: titleText,
      attrs: {
        'data-group-color': group.color,
        'data-collapsed': group.collapsed ? 'true' : undefined,
      },
    },
    [
      el('span', { className: 'saved-group-chip__dot', attrs: { 'aria-hidden': 'true' } }),
      el('span', {
        className: 'saved-group-chip__label',
        text: compact ? name : `${name} (${tabCount})`,
      }),
      !compact || !group.title
        ? el('span', {
            className: 'visually-hidden',
            text: `, ${colorLabel}`,
          })
        : null,
      !compact && group.collapsed
        ? el('span', {
            className: 'saved-group-chip__meta',
            text: `· ${t('saved.group.collapsed')}`,
          })
        : null,
      compact && group.collapsed
        ? el('span', {
            className: 'visually-hidden',
            text: `, ${t('saved.group.collapsed')}`,
          })
        : null,
    ]
  );
}

export interface SavedOptionsStripParams {
  busy: boolean;
  skipAlreadyOpenOnRestore: boolean;
  onToggleSkipAlreadyOpen: (enabled: boolean) => void;
  lazyRestoreOnLargeSessions: boolean;
  onToggleLazyRestore: (enabled: boolean) => void;
}

export function createSavedOptionsStrip(params: SavedOptionsStripParams): HTMLElement {
  const {
    busy,
    skipAlreadyOpenOnRestore,
    onToggleSkipAlreadyOpen,
    lazyRestoreOnLargeSessions,
    onToggleLazyRestore,
  } = params;

  const skipOpenToggle = createToggleRow({
    id: 'saved-skip-open-toggle',
    label: t('saved.skipOpenLabel'),
    checked: skipAlreadyOpenOnRestore,
    compact: true,
    disabled: busy,
    onChange: onToggleSkipAlreadyOpen,
  });
  skipOpenToggle.element.title = t('saved.skipOpenTitle');
  skipOpenToggle.input.title = t('saved.skipOpenTitle');
  skipOpenToggle.input.dataset.savedAction = 'toggle-skip-open';

  const lazyLabel = t('saved.lazy.label', { threshold: DEFAULT_LAZY_RESTORE_THRESHOLD });
  const lazyTitle = t('saved.lazy.title', { threshold: DEFAULT_LAZY_RESTORE_THRESHOLD });
  const lazyRestoreToggle = createToggleRow({
    id: 'saved-lazy-restore-toggle',
    label: lazyLabel,
    checked: lazyRestoreOnLargeSessions,
    compact: true,
    disabled: busy,
    onChange: onToggleLazyRestore,
  });
  lazyRestoreToggle.element.title = lazyTitle;
  lazyRestoreToggle.input.title = lazyTitle;
  lazyRestoreToggle.input.dataset.savedAction = 'toggle-lazy-restore';

  return el('div', { className: 'saved-options-strip' }, [
    skipOpenToggle.element,
    lazyRestoreToggle.element,
  ]);
}

function createSavedSubViewSwitcher(
  subView: SavedSubView,
  sessionCount: number,
  snapshotCount: number,
  onSwitchSubView: (next: SavedSubView) => void
): HTMLElement {
  const isSessions = subView === 'sessions';
  const sessionsBtn = el(
    'button',
    {
      id: 'saved-subview-sessions',
      className: 'saved-subview__item',
      attrs: {
        type: 'button',
        role: 'tab',
        'aria-selected': String(isSessions),
        'aria-controls': 'saved-subview-panel',
        tabindex: isSessions ? '0' : '-1',
        'data-saved-subview': 'sessions',
      },
    },
    [
      el('span', { className: 'saved-subview__label', text: t('saved.subview.sessions') }),
      el('span', {
        className: 'saved-subview__count',
        text: String(sessionCount),
        attrs: { 'data-zero': String(sessionCount === 0) },
      }),
    ]
  );

  const snapshotsBtn = el(
    'button',
    {
      id: 'saved-subview-snapshots',
      className: 'saved-subview__item',
      attrs: {
        type: 'button',
        role: 'tab',
        'aria-selected': String(!isSessions),
        'aria-controls': 'saved-subview-panel',
        tabindex: !isSessions ? '0' : '-1',
        'data-saved-subview': 'snapshots',
      },
    },
    [
      el('span', { className: 'saved-subview__label', text: t('saved.subview.snapshots') }),
      el('span', {
        className: 'saved-subview__count',
        text: String(snapshotCount),
        attrs: { 'data-zero': String(snapshotCount === 0) },
      }),
    ]
  );

  sessionsBtn.addEventListener('click', () => onSwitchSubView('sessions'));
  snapshotsBtn.addEventListener('click', () => onSwitchSubView('snapshots'));

  const tablist = el(
    'div',
    {
      className: 'saved-subview',
      attrs: { role: 'tablist', 'aria-label': t('saved.subview.aria') },
    },
    [sessionsBtn, snapshotsBtn]
  );

  tablist.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const next: SavedSubView = subView === 'sessions' ? 'snapshots' : 'sessions';
      onSwitchSubView(next);
    } else if (event.key === 'Home') {
      event.preventDefault();
      onSwitchSubView('sessions');
    } else if (event.key === 'End') {
      event.preventDefault();
      onSwitchSubView('snapshots');
    }
  });

  return tablist;
}

export interface RenderSavedViewParams {
  ui: UiState;
  sessions: readonly SavedSession[];
  snapshots: readonly AutoSnapshot[];
  autoSnapshotSettings: AutoSnapshotSettings;
  hasQuery: boolean;
  canSaveCurrentWindow: boolean;
  isIncognitoWindow: boolean;
  skipAlreadyOpenOnRestore: boolean;
  onToggleSkipAlreadyOpen: (enabled: boolean) => void;
  lazyRestoreOnLargeSessions: boolean;
  onToggleLazyRestore: (enabled: boolean) => void;
  onSwitchSavedSubView: (subView: SavedSubView) => void;
  onSaveCurrentWindow: () => void;
  onReplaceWindowWithSession: () => void;
  onExportSessions: () => void;
  onImportSessions: () => void;
  onRestoreSavedSession: (
    sessionId: string,
    options?: { tabIds?: string[]; openInNewWindow?: boolean }
  ) => void;
  onStartRenameSession: (sessionId: string) => void;
  onCommitRenameSession: (sessionId: string, nextTitle: string) => void;
  onCancelRenameSession: () => void;
  onTogglePinSavedSession: (sessionId: string, pinned: boolean) => void;
  onDeleteSavedSession: (sessionId: string) => void;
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

export function renderSavedView(params: RenderSavedViewParams): Node[] {
  const {
    ui,
    sessions,
    snapshots,
    autoSnapshotSettings,
    hasQuery,
    canSaveCurrentWindow,
    isIncognitoWindow,
    skipAlreadyOpenOnRestore,
    onToggleSkipAlreadyOpen,
    lazyRestoreOnLargeSessions,
    onToggleLazyRestore,
    onSwitchSavedSubView,
    onSaveCurrentWindow,
    onReplaceWindowWithSession,
    onExportSessions,
    onImportSessions,
    onRestoreSavedSession,
    onStartRenameSession,
    onCommitRenameSession,
    onCancelRenameSession,
    onTogglePinSavedSession,
    onDeleteSavedSession,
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

  const switcher = createSavedSubViewSwitcher(
    ui.savedSubView,
    sessions.length,
    snapshots.length,
    onSwitchSavedSubView
  );

  const optionsStrip = createSavedOptionsStrip({
    busy: ui.busy,
    skipAlreadyOpenOnRestore,
    onToggleSkipAlreadyOpen,
    lazyRestoreOnLargeSessions,
    onToggleLazyRestore,
  });

  if (ui.savedSubView === 'snapshots') {
    const snapshotNodes = renderSnapshotsView({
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
    });
    const panel = el(
      'div',
      {
        id: 'saved-subview-panel',
        className: 'saved-subview__panel',
        attrs: { role: 'tabpanel', 'aria-labelledby': 'saved-subview-snapshots' },
      },
      snapshotNodes as Node[]
    );
    return [switcher, panel];
  }

  const wrapSessionsPanel = (bodyNodes: Node[]): Node[] => [
    switcher,
    el(
      'div',
      {
        id: 'saved-subview-panel',
        className: 'saved-subview__panel',
        attrs: { role: 'tabpanel', 'aria-labelledby': 'saved-subview-sessions' },
      },
      bodyNodes
    ),
  ];

  if (sessions.length === 0) {
    const empty = renderEmptyState(
      t('saved.emptyTitle'),
      t('saved.emptyDesc'),
      'neutral',
      'bookmark'
    );
    if (!canSaveCurrentWindow && isIncognitoWindow) {
      empty.append(
        el('p', { className: 'empty-state__note', text: t('saved.incognitoEmptyNote') })
      );
    }
    const cta = createButton({
      label: t('saved.emptyAction'),
      icon: 'bookmark-plus',
      variant: 'bezeled',
      size: 'sm',
      className: 'saved-empty__cta',
      disabled: ui.busy || !canSaveCurrentWindow,
      onClick: onSaveCurrentWindow,
    });
    cta.dataset.savedAction = 'save-window-empty';

    const replaceEmptyBtn = createButton({
      label: t('saved.replaceWindowBtn'),
      icon: 'archive',
      variant: 'secondary',
      size: 'sm',
      disabled: ui.busy || !canSaveCurrentWindow,
      title: canSaveCurrentWindow ? t('saved.replaceWindowTitle') : t('toast.incognitoCannotSave'),
      onClick: onReplaceWindowWithSession,
    });
    replaceEmptyBtn.dataset.savedAction = 'replace-window-empty';

    const importEmptyBtn = createButton({
      label: t('saved.importBtnLabel'),
      icon: 'upload',
      variant: 'secondary',
      size: 'sm',
      disabled: ui.busy,
      title: t('saved.importBtnTitle'),
      ariaLabel: t('saved.importBtnAria'),
      onClick: onImportSessions,
    });
    importEmptyBtn.dataset.savedAction = 'import-sessions-empty';

    empty.append(
      el('div', { className: 'saved-empty__actions' }, [cta, replaceEmptyBtn, importEmptyBtn])
    );
    return wrapSessionsPanel([empty]);
  }

  const filtered = getFilteredSavedSessions(sessions, ui.query);
  if (filtered.length === 0) {
    return wrapSessionsPanel([
      renderEmptyState(
        t('saved.emptySearchTitle'),
        t('saved.emptySearchDesc', { query: ui.query.trim() }),
        'neutral',
        'search'
      ),
    ]);
  }

  const nodes: Node[] = [];
  if (!hasQuery) {
    const totalTabs = sessions.reduce((sum, session) => sum + session.tabs.length, 0);
    const exportBtn = createButton({
      icon: 'download',
      iconSize: 13,
      variant: 'icon',
      size: 'xs',
      disabled: ui.busy,
      title: t('saved.exportBtnTitle'),
      ariaLabel: t('saved.exportBtnAria'),
      onClick: onExportSessions,
    });
    exportBtn.dataset.savedAction = 'export-sessions';

    const importBtn = createButton({
      icon: 'upload',
      iconSize: 13,
      variant: 'icon',
      size: 'xs',
      disabled: ui.busy,
      title: t('saved.importBtnTitle'),
      ariaLabel: t('saved.importBtnAria'),
      onClick: onImportSessions,
    });
    importBtn.dataset.savedAction = 'import-sessions';

    const replaceBtn = createButton({
      icon: 'archive',
      iconSize: 13,
      variant: 'icon',
      size: 'xs',
      disabled: ui.busy || !canSaveCurrentWindow,
      title: canSaveCurrentWindow ? t('saved.replaceWindowTitle') : t('toast.incognitoCannotSave'),
      ariaLabel: t('saved.replaceWindowBtn'),
      onClick: onReplaceWindowWithSession,
    });
    replaceBtn.dataset.savedAction = 'replace-window';

    const saveBtn = createButton({
      label: t('saved.saveWindowBtn'),
      icon: 'bookmark-plus',
      variant: 'ghost',
      size: 'xs',
      className: 'saved-summary__save-btn',
      disabled: ui.busy || !canSaveCurrentWindow,
      title: canSaveCurrentWindow ? t('saved.emptyAction') : t('toast.incognitoCannotSave'),
      onClick: onSaveCurrentWindow,
    });
    saveBtn.dataset.savedAction = 'save-window';

    nodes.push(
      el('div', { className: 'summary-line history-summary saved-summary' }, [
        el('span', {
          text: t('saved.summary', {
            sessions: tCount(sessions.length, 'session'),
            tabs: tCount(totalTabs, 'tabNom'),
          }),
        }),
        el('div', { className: 'history-summary__actions' }, [
          exportBtn,
          importBtn,
          replaceBtn,
          saveBtn,
        ]),
      ])
    );
  }

  nodes.push(optionsStrip);

  for (const match of filtered) {
    const { session, titleIndices, tabs, partialTabMatch } = match;
    const isEditing = ui.editingSessionId === session.id;
    const relativeTime = formatRelativeTime(session.createdAt);
    const exactTime = formatExactDateTime(session.createdAt);
    const isoTime = new Date(session.createdAt).toISOString();

    const openLabel = partialTabMatch
      ? t('saved.openMatching', { count: tabs.length })
      : session.tabs.length === 1
        ? t('saved.open')
        : t('saved.openAll');
    const openExtraText = partialTabMatch
      ? t('saved.openMatchingExtra', { count: tabs.length })
      : session.tabs.length === 1
        ? ''
        : t('saved.openAllExtra');

    let titleNode: HTMLElement;
    if (isEditing) {
      const input = el('input', {
        className: 'saved-card__title-input',
        attrs: {
          type: 'text',
          maxlength: MAX_SESSION_TITLE_LEN,
          'aria-label': t('saved.renameInputAria'),
          'data-rename-session-id': session.id,
        },
      });
      input.value = ui.editingSessionDraft || session.title;
      let handled = false;
      input.addEventListener('input', () => {
        ui.editingSessionDraft = input.value;
      });
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          if (event.isComposing || event.keyCode === 229) return;
          handled = true;
          const next = input.value.trim();
          if (next && next !== session.title) {
            onCommitRenameSession(session.id, next);
          } else {
            onCancelRenameSession();
          }
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          handled = true;
          onCancelRenameSession();
        }
      });
      input.addEventListener('blur', (event) => {
        if (handled || !input.isConnected || ui.editingSessionId !== session.id) return;
        const related = event.relatedTarget;
        if (
          related instanceof HTMLElement &&
          related.dataset.savedAction === 'delete' &&
          related.dataset.sessionId === session.id
        ) {
          handled = true;
          onCancelRenameSession();
          return;
        }
        handled = true;
        const next = input.value.trim();
        if (next && next !== session.title) {
          onCommitRenameSession(session.id, next);
        } else {
          onCancelRenameSession();
        }
      });
      titleNode = input;
    } else {
      const heading = el('h2', {
        className: 'dup-card__title history-card__title',
        title: session.title,
      });
      if (titleIndices.length > 0) {
        heading.append(createHighlightedText(session.title, titleIndices));
      } else {
        heading.textContent = session.title;
      }
      titleNode = heading;
    }

    const openBtn = createButton({
      icon: 'folder-open',
      variant: 'bezeled',
      size: 'xs',
      disabled: ui.busy,
      title: openLabel,
      ariaLabel: t('saved.openAria', { label: openLabel, title: session.title }),
      onClick: () =>
        onRestoreSavedSession(
          session.id,
          partialTabMatch ? { tabIds: tabs.map((entry) => entry.tab.id) } : undefined
        ),
    });
    const openLabelSpan = el('span', { className: 'saved-card__open-label' }, [
      el('span', { text: t('saved.open') }),
      openExtraText
        ? el('span', { className: 'saved-card__open-extra', text: openExtraText })
        : null,
    ]);
    openBtn.append(openLabelSpan);
    openBtn.dataset.savedAction = 'open';
    openBtn.dataset.sessionId = session.id;

    const openWindowBtn = createButton({
      icon: 'external',
      iconSize: 13,
      variant: 'icon',
      size: 'xs',
      disabled: ui.busy,
      title: partialTabMatch
        ? t('saved.openNewWindowMatchingTitle')
        : t('saved.openNewWindowTitle'),
      ariaLabel: partialTabMatch
        ? t('saved.openNewWindowMatchingAria', { title: session.title })
        : t('saved.openNewWindowAria', { title: session.title }),
      onClick: () =>
        onRestoreSavedSession(session.id, {
          tabIds: partialTabMatch ? tabs.map((entry) => entry.tab.id) : undefined,
          openInNewWindow: true,
        }),
    });
    openWindowBtn.dataset.savedAction = 'open-window';
    openWindowBtn.dataset.sessionId = session.id;

    const pinBtn = createButton({
      icon: 'pin',
      iconSize: 12.5,
      variant: 'icon',
      size: 'xs',
      className: session.pinned ? 'saved-card__pin saved-card__pin--active' : 'saved-card__pin',
      disabled: ui.busy,
      title: session.pinned ? t('saved.unpinTitle') : t('saved.pinTitle'),
      ariaLabel: session.pinned
        ? t('saved.unpinAria', { title: session.title })
        : t('saved.pinAria', { title: session.title }),
      onClick: () => onTogglePinSavedSession(session.id, !session.pinned),
    });
    pinBtn.setAttribute('aria-pressed', String(Boolean(session.pinned)));
    pinBtn.dataset.savedAction = 'pin';
    pinBtn.dataset.sessionId = session.id;

    const renameBtn = createButton({
      icon: 'pencil',
      iconSize: 12.5,
      variant: 'icon',
      size: 'xs',
      disabled: ui.busy,
      title: t('saved.renameTitle'),
      ariaLabel: t('saved.renameAria', { title: session.title }),
      onClick: () => onStartRenameSession(session.id),
    });
    renameBtn.dataset.savedAction = 'rename';
    renameBtn.dataset.sessionId = session.id;

    const deleteBtn = createButton({
      icon: 'x',
      iconSize: 13,
      variant: 'icon',
      size: 'xs',
      className: 'saved-card__delete',
      disabled: ui.busy,
      title: t('saved.deleteTitle'),
      ariaLabel: t('saved.deleteAria', { title: session.title }),
      onClick: () => onDeleteSavedSession(session.id),
    });
    deleteBtn.dataset.savedAction = 'delete';
    deleteBtn.dataset.sessionId = session.id;

    const header = el('div', { className: 'dup-card__header history-card__header' }, [
      el('div', { className: 'dup-card__meta history-card__meta' }, [
        el('div', { className: 'dup-card__host-row' }, [
          titleNode,
          isEditing || !session.pinned
            ? null
            : el(
                'span',
                {
                  className: 'pill pill--brand saved-card__pinned-pill',
                  title: t('saved.pinnedBadgeTitle'),
                },
                [createIcon('pin', 10), el('span', { text: t('saved.pinnedBadge') })]
              ),
          isEditing
            ? null
            : el('span', {
                className: 'pill pill--neutral',
                text: session.tabs.length > 1 ? `${session.tabs.length}×` : '1',
                title: tCount(session.tabs.length, 'tabNom'),
              }),
        ]),
        el('time', {
          className: 'history-card__time',
          text: relativeTime,
          title: exactTime,
          attrs: { datetime: isoTime },
        }),
      ]),
      isEditing
        ? null
        : el('div', { className: 'dup-card__actions' }, [
            openBtn,
            openWindowBtn,
            pinBtn,
            renameBtn,
            deleteBtn,
          ]),
    ]);

    const groupByKey = new Map<string, SavedSessionGroup>();
    const groupTabCounts = new Map<string, number>();
    for (const group of session.groups ?? []) {
      groupByKey.set(group.id, group);
      groupTabCounts.set(group.id, 0);
    }
    for (const savedTab of session.tabs) {
      if (!savedTab.pinned && savedTab.groupKey && groupTabCounts.has(savedTab.groupKey)) {
        groupTabCounts.set(savedTab.groupKey, (groupTabCounts.get(savedTab.groupKey) ?? 0) + 1);
      }
    }

    const visibleGroups = (session.groups ?? []).filter((group) =>
      tabs.some((entry) => !entry.tab.pinned && entry.tab.groupKey === group.id)
    );
    const groupsRow =
      visibleGroups.length > 0
        ? el(
            'div',
            {
              className: 'saved-card__groups',
              attrs: { role: 'group', 'aria-label': t('saved.group.listAria') },
            },
            visibleGroups.map((group) =>
              createGroupChip(group, groupTabCounts.get(group.id) ?? 0, false)
            )
          )
        : null;

    const list = el(
      'ul',
      { className: 'dup-card__list', attrs: { role: 'list' } },
      tabs.map((entry) => {
        const { tab, displayTitle, displayUrl, titleIndices: tabTitleIdx, urlIndices } = entry;

        const titleEl = el('span', { className: 'tab-row__title' });
        if (tabTitleIdx.length > 0) {
          titleEl.append(createHighlightedText(displayTitle, tabTitleIdx));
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
            title: t('saved.openTabTitle', { title: displayTitle, url: tab.url }),
            attrs: { type: 'button', disabled: ui.busy },
          },
          [
            el('span', { className: 'saved-row__icon', attrs: { 'aria-hidden': 'true' } }, [
              createIcon('bookmark', 12.5),
            ]),
            el('span', { className: 'tab-row__content' }, [
              el('span', { className: 'tab-row__title-line' }, [
                el('span', { className: 'visually-hidden', text: t('saved.openTabSr') }),
                titleEl,
              ]),
              urlEl,
            ]),
          ]
        );
        mainBtn.addEventListener('click', () =>
          onRestoreSavedSession(session.id, { tabIds: [tab.id] })
        );

        const row = el(
          'li',
          {
            className: 'tab-row saved-row',
            attrs: {
              'data-session-id': session.id,
              'data-saved-tab-id': tab.id,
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

    nodes.push(
      el(
        'article',
        {
          className: session.pinned
            ? 'dup-card saved-card saved-card--pinned'
            : 'dup-card saved-card',
          attrs: {
            'data-saved-session-id': session.id,
            'data-pinned': session.pinned ? 'true' : undefined,
          },
        },
        [header, groupsRow, list]
      )
    );
  }

  return wrapSessionsPanel(nodes);
}
