import { t, tCount } from '../shared/i18n';
import {
  DEFAULT_LAZY_RESTORE_THRESHOLD,
  MAX_SESSION_TITLE_LEN,
  type SavedSession,
  type SavedSessionGroup,
} from '../shared/types';
import { createButton } from '../ui/components/button';
import { createHighlightedText, createIcon, el } from '../ui/components/dom';
import { createToggleRow } from '../ui/components/toggle-switch';
import { formatExactDateTime, formatRelativeTime } from '../ui/time';
import { getFilteredSavedSessions, type UiState } from './state';

function createGroupChip(group: SavedSessionGroup, tabCount: number, compact = false): HTMLElement {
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

export interface RenderSavedViewParams {
  ui: UiState;
  sessions: readonly SavedSession[];
  hasQuery: boolean;
  canSaveCurrentWindow: boolean;
  isIncognitoWindow: boolean;
  skipAlreadyOpenOnRestore: boolean;
  onToggleSkipAlreadyOpen: (enabled: boolean) => void;
  lazyRestoreOnLargeSessions: boolean;
  onToggleLazyRestore: (enabled: boolean) => void;
  onSaveCurrentWindow: () => void;
  onExportSessions: () => void;
  onImportSessions: () => void;
  onRestoreSavedSession: (
    sessionId: string,
    options?: { tabIds?: string[]; openInNewWindow?: boolean }
  ) => void;
  onStartRenameSession: (sessionId: string) => void;
  onCommitRenameSession: (sessionId: string, nextTitle: string) => void;
  onCancelRenameSession: () => void;
  onDeleteSavedSession: (sessionId: string) => void;
  renderEmptyState: (
    title: string,
    desc: string,
    tone?: 'success' | 'neutral',
    icon?: 'sparkles' | 'search' | 'undo' | 'bookmark'
  ) => HTMLElement;
}

export function renderSavedView(params: RenderSavedViewParams): Node[] {
  const {
    ui,
    sessions,
    hasQuery,
    canSaveCurrentWindow,
    isIncognitoWindow,
    skipAlreadyOpenOnRestore,
    onToggleSkipAlreadyOpen,
    lazyRestoreOnLargeSessions,
    onToggleLazyRestore,
    onSaveCurrentWindow,
    onExportSessions,
    onImportSessions,
    onRestoreSavedSession,
    onStartRenameSession,
    onCommitRenameSession,
    onCancelRenameSession,
    onDeleteSavedSession,
    renderEmptyState,
  } = params;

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

    empty.append(el('div', { className: 'saved-empty__actions' }, [cta, importEmptyBtn]));
    return [empty];
  }

  const filtered = getFilteredSavedSessions(sessions, ui.query);
  if (filtered.length === 0) {
    return [
      renderEmptyState(
        t('saved.emptySearchTitle'),
        t('saved.emptySearchDesc', { query: ui.query.trim() }),
        'neutral',
        'search'
      ),
    ];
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
        el('div', { className: 'history-summary__actions' }, [exportBtn, importBtn, saveBtn]),
      ])
    );
  }

  const skipOpenToggle = createToggleRow({
    id: 'saved-skip-open-toggle',
    label: t('saved.skipOpenLabel'),
    checked: skipAlreadyOpenOnRestore,
    compact: true,
    disabled: ui.busy,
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
    disabled: ui.busy,
    onChange: onToggleLazyRestore,
  });
  lazyRestoreToggle.element.title = lazyTitle;
  lazyRestoreToggle.input.title = lazyTitle;
  lazyRestoreToggle.input.dataset.savedAction = 'toggle-lazy-restore';

  nodes.push(
    el('div', { className: 'saved-options-strip' }, [
      skipOpenToggle.element,
      lazyRestoreToggle.element,
    ])
  );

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
        { className: 'dup-card saved-card', attrs: { 'data-saved-session-id': session.id } },
        [header, groupsRow, list]
      )
    );
  }

  return nodes;
}
