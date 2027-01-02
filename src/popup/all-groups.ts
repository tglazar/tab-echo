import { isProtectedTab } from '../shared/dedup';
import type { TabFuzzyMatch } from '../shared/fuzzy';
import { t, tCount } from '../shared/i18n';
import { isTabDiscardable } from '../shared/selection';
import { MAX_WINDOW_NAME_LEN, type TabEchoSettings, type TabGroupSnapshot } from '../shared/types';
import { createButton } from '../ui/components/button';
import { createIcon, el } from '../ui/components/dom';

export interface AllTabGroupBlock {
  kind: 'group';
  group: TabGroupSnapshot;
  matches: TabFuzzyMatch[];
  sleepableIds: number[];
}

export interface AllUngroupedBlock {
  kind: 'ungrouped';
  matches: TabFuzzyMatch[];
}

export type AllGroupBlock = AllTabGroupBlock | AllUngroupedBlock;

export interface AllWindowSection {
  windowId: number;
  matches: TabFuzzyMatch[];
  blocks: AllGroupBlock[];
}

export function buildAllViewSections(
  matches: readonly TabFuzzyMatch[],
  tabGroups: readonly TabGroupSnapshot[] | undefined,
  currentWindowId: number,
  settings?: TabEchoSettings
): AllWindowSection[] {
  const byWindow = new Map<number, TabFuzzyMatch[]>();
  for (const match of matches) {
    const list = byWindow.get(match.tab.windowId);
    if (list) list.push(match);
    else byWindow.set(match.tab.windowId, [match]);
  }

  const groupMetaByWindow = new Map<number, Map<number, TabGroupSnapshot>>();
  for (const group of tabGroups ?? []) {
    let winMap = groupMetaByWindow.get(group.windowId);
    if (!winMap) {
      winMap = new Map();
      groupMetaByWindow.set(group.windowId, winMap);
    }
    winMap.set(group.id, group);
  }

  const sortedWindowIds = Array.from(byWindow.keys()).sort((a, b) => {
    if (a === currentWindowId) return -1;
    if (b === currentWindowId) return 1;
    return a - b;
  });

  return sortedWindowIds.map((windowId) => {
    const winMatches = byWindow.get(windowId) ?? [];
    const winGroupMeta = groupMetaByWindow.get(windowId);
    const blocks: AllGroupBlock[] = [];
    const groupBlockById = new Map<number, AllTabGroupBlock>();

    for (const match of winMatches) {
      const groupId = match.tab.groupId;
      const meta = groupId > -1 ? winGroupMeta?.get(groupId) : undefined;
      if (meta) {
        let block = groupBlockById.get(meta.id);
        if (!block) {
          block = {
            kind: 'group',
            group: meta,
            matches: [],
            sleepableIds: [],
          };
          groupBlockById.set(meta.id, block);
          blocks.push(block);
        }
        block.matches.push(match);
        if (isTabDiscardable(match.tab) && (!settings || !isProtectedTab(match.tab, settings))) {
          block.sleepableIds.push(match.tab.id);
        }
        continue;
      }

      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === 'ungrouped') {
        prev.matches.push(match);
      } else {
        blocks.push({ kind: 'ungrouped', matches: [match] });
      }
    }

    return {
      windowId,
      matches: winMatches,
      blocks,
    };
  });
}

export function getVisibleAllTabIds(
  sections: readonly AllWindowSection[],
  collapsedWindowIds: ReadonlySet<number>,
  collapsedTabGroupIds: ReadonlySet<number>,
  autoExpand: boolean
): number[] {
  const showWindowCollapse = sections.length > 1;
  const ids: number[] = [];

  for (const section of sections) {
    if (showWindowCollapse && !autoExpand && collapsedWindowIds.has(section.windowId)) {
      continue;
    }
    for (const block of section.blocks) {
      if (block.kind === 'group' && !autoExpand && collapsedTabGroupIds.has(block.group.id)) {
        continue;
      }
      for (const match of block.matches) {
        ids.push(match.tab.id);
      }
    }
  }

  return ids;
}

export interface CollapsibleWindowHeaderOptions {
  windowId: number;
  label: string;
  count: number;
  collapsed: boolean;
  collapsible: boolean;
  isCurrentWindow: boolean;
  hasCustomName: boolean;
  isEditing: boolean;
  editingDraft: string;
  busy: boolean;
  actions?: HTMLElement | null;
  onToggle: (windowId: number) => void;
  onStartRenameWindow: (windowId: number) => void;
  onUpdateRenameDraft: (draft: string) => void;
  onCommitRenameWindow: (windowId: number, nextName: string, viaKeyboard?: boolean) => void;
  onCancelRenameWindow: () => void;
  canReplaceWindow?: boolean;
  onReplaceWindow?: (windowId: number) => void;
  canSortWindow?: boolean;
  onOpenWindowSort?: (windowId: number, label: string, triggerEl: HTMLButtonElement) => void;
}

export function createCollapsibleWindowHeader(
  options: CollapsibleWindowHeaderOptions
): HTMLElement {
  const {
    windowId,
    label,
    count,
    collapsed,
    collapsible,
    isCurrentWindow,
    hasCustomName,
    isEditing,
    editingDraft,
    busy,
    actions,
    onToggle,
    onStartRenameWindow,
    onUpdateRenameDraft,
    onCommitRenameWindow,
    onCancelRenameWindow,
    canReplaceWindow,
    onReplaceWindow,
    canSortWindow,
    onOpenWindowSort,
  } = options;

  if (isEditing) {
    const input = el('input', {
      className: 'window-header__title-input',
      attrs: {
        type: 'text',
        maxlength: MAX_WINDOW_NAME_LEN,
        placeholder: t('window.renamePlaceholder'),
        'aria-label': t('window.renameInputAria'),
        'data-rename-window-id': windowId,
      },
    });
    input.value = editingDraft;
    let handled = false;
    input.addEventListener('input', () => {
      onUpdateRenameDraft(input.value);
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (event.isComposing || event.keyCode === 229) return;
        handled = true;
        onCommitRenameWindow(windowId, input.value, true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        handled = true;
        onCancelRenameWindow();
      }
    });
    input.addEventListener('blur', () => {
      if (handled || !input.isConnected) return;
      handled = true;
      onCommitRenameWindow(windowId, input.value, false);
    });

    return el('div', { className: 'section-header collapsible-header' }, [
      el('div', { className: 'collapsible-header__lead' }, [input]),
    ]);
  }

  const countLabel = tCount(count, 'tabNom');
  const headingContent = collapsible
    ? (() => {
        const toggleBtn = el(
          'button',
          {
            className: 'collapsible-header__toggle',
            title: label,
            attrs: {
              type: 'button',
              'aria-expanded': String(!collapsed),
              'aria-label': collapsed
                ? t('allGroup.expandWindow', { label, count: countLabel })
                : t('allGroup.collapseWindow', { label, count: countLabel }),
              'data-all-window-toggle': windowId,
            },
          },
          [
            el(
              'span',
              { className: 'collapsible-header__chevron', attrs: { 'aria-hidden': 'true' } },
              [createIcon('chevron-down', 13)]
            ),
            el('span', { className: 'collapsible-header__label', text: `${label} (${count})` }),
          ]
        );
        toggleBtn.addEventListener('click', () => onToggle(windowId));
        return toggleBtn;
      })()
    : el('span', { className: 'collapsible-header__static', title: label }, [
        el('span', { className: 'collapsible-header__label', text: `${label} (${count})` }),
      ]);

  const renameBtn = createButton({
    icon: 'pencil',
    iconSize: 12,
    variant: 'icon',
    size: 'xs',
    className: 'window-header__rename',
    disabled: busy,
    title: t('window.renameTitle'),
    ariaLabel: t('window.renameAria', { label }),
    onClick: () => onStartRenameWindow(windowId),
  });
  renameBtn.dataset.allWindowRename = String(windowId);

  const sortBtn =
    canSortWindow && onOpenWindowSort
      ? (() => {
          const btn = createButton({
            icon: 'arrow-up-down',
            iconSize: 12,
            variant: 'icon',
            size: 'xs',
            className: 'window-header__action',
            disabled: busy,
            title: t('sort.windowBtnTitle'),
            ariaLabel: t('sort.windowBtnAria', { label }),
            onClick: () => onOpenWindowSort(windowId, label, btn),
          });
          btn.setAttribute('aria-haspopup', 'menu');
          btn.setAttribute('aria-controls', 'sort-menu-popover');
          btn.setAttribute('aria-expanded', 'false');
          btn.dataset.allWindowSort = String(windowId);
          return btn;
        })()
      : null;

  const replaceBtn =
    canReplaceWindow && onReplaceWindow
      ? (() => {
          const btn = createButton({
            icon: 'archive',
            iconSize: 12,
            variant: 'icon',
            size: 'xs',
            className: 'window-header__action',
            disabled: busy,
            title: t('saved.replaceWindowTitle'),
            ariaLabel: t('saved.replaceWindowAria', { label }),
            onClick: () => onReplaceWindow(windowId),
          });
          btn.dataset.allWindowReplace = String(windowId);
          return btn;
        })()
      : null;

  const currentBadge =
    isCurrentWindow && hasCustomName
      ? el('span', {
          className: 'pill pill--neutral window-header__current-pill',
          text: t('window.currentBadge'),
        })
      : null;

  return el('div', { className: 'section-header collapsible-header' }, [
    el('div', { className: 'collapsible-header__lead' }, [
      el('h2', { className: 'section-header__title collapsible-header__heading' }, [
        headingContent,
      ]),
      currentBadge,
      renameBtn,
      sortBtn,
      replaceBtn,
    ]),
    actions ?? null,
  ]);
}

export interface CollapsibleGroupHeaderOptions {
  group: TabGroupSnapshot;
  count: number;
  collapsed: boolean;
  sleepableIds: number[];
  busy: boolean;
  onToggle: (groupId: number) => void;
  onSleepGroup: (tabIds: number[]) => void;
  canSortGroup?: boolean;
  onOpenGroupSort?: (
    windowId: number,
    groupId: number,
    label: string,
    triggerEl: HTMLButtonElement
  ) => void;
}

export function createCollapsibleGroupHeader(options: CollapsibleGroupHeaderOptions): HTMLElement {
  const {
    group,
    count,
    collapsed,
    sleepableIds,
    busy,
    onToggle,
    onSleepGroup,
    canSortGroup,
    onOpenGroupSort,
  } = options;
  const groupTitle = group.title || t('allGroup.unnamed');
  const colorLabel = t(`saved.group.color.${group.color}`);
  const countLabel = tCount(count, 'tabNom');

  const toggleBtn = el(
    'button',
    {
      className: 'tab-group-header__toggle',
      attrs: {
        type: 'button',
        'aria-expanded': String(!collapsed),
        'aria-label': collapsed
          ? t('allGroup.expandGroup', {
              label: group.title ? groupTitle : `${groupTitle}, ${colorLabel}`,
              count: countLabel,
            })
          : t('allGroup.collapseGroup', {
              label: group.title ? groupTitle : `${groupTitle}, ${colorLabel}`,
              count: countLabel,
            }),
        'data-all-group-toggle': group.id,
      },
    },
    [
      el('span', { className: 'collapsible-header__chevron', attrs: { 'aria-hidden': 'true' } }, [
        createIcon('chevron-down', 12),
      ]),
      el('span', {
        className: `tab-group-header__dot tab-group-header__dot--${group.color}`,
        attrs: { 'aria-hidden': 'true' },
      }),
      el('span', { className: 'tab-group-header__title', text: groupTitle }),
      !group.title ? el('span', { className: 'visually-hidden', text: `, ${colorLabel}` }) : null,
      el('span', {
        className: 'tab-group-header__count',
        text: String(count),
        attrs: { 'aria-hidden': 'true' },
      }),
    ]
  );
  toggleBtn.addEventListener('click', () => onToggle(group.id));

  const children: Array<HTMLElement | null> = [toggleBtn];
  const groupActions: HTMLElement[] = [];
  if (canSortGroup && onOpenGroupSort) {
    const sortBtn = createButton({
      icon: 'arrow-up-down',
      iconSize: 12,
      variant: 'icon',
      size: 'xs',
      className: 'tab-group-header__sleep',
      disabled: busy,
      title: t('sort.groupBtnTitle'),
      ariaLabel: t('sort.groupBtnAria', { label: groupTitle }),
      onClick: () => onOpenGroupSort(group.windowId, group.id, groupTitle, sortBtn),
    });
    sortBtn.setAttribute('aria-haspopup', 'menu');
    sortBtn.setAttribute('aria-controls', 'sort-menu-popover');
    sortBtn.setAttribute('aria-expanded', 'false');
    sortBtn.dataset.allGroupSort = String(group.id);
    groupActions.push(sortBtn);
  }
  if (sleepableIds.length > 0) {
    const sleepBtn = createButton({
      icon: 'moon',
      iconSize: 12,
      variant: 'icon',
      size: 'xs',
      className: 'tab-group-header__sleep',
      disabled: busy,
      title: t('allGroup.sleepGroupTitle', { count: tCount(sleepableIds.length, 'tab') }),
      ariaLabel: t('allGroup.sleepGroupAria', {
        count: tCount(sleepableIds.length, 'tab'),
        label: groupTitle,
      }),
      onClick: () => onSleepGroup(sleepableIds),
    });
    sleepBtn.dataset.allGroupSleep = String(group.id);
    groupActions.push(sleepBtn);
  }
  if (groupActions.length > 0) {
    children.push(el('div', { className: 'tab-group-header__actions' }, groupActions));
  }

  return el(
    'div',
    {
      className: `tab-group-header tab-group-header--${group.color}`,
      attrs: { 'data-tab-group-id': group.id },
    },
    children
  );
}
