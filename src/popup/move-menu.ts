import { buildWindowLabelMapFromIds } from '../shared/dedup';
import { t } from '../shared/i18n';
import type { PopupStatePayload, TabGroupColor, TabSnapshot } from '../shared/types';
import { createIcon, el } from '../ui/components/dom';

export interface MoveWindowOption {
  windowId: number;
  label: string;
  tabCount: number;
}

export interface MoveGroupOption {
  groupId: number;
  title: string;
  color: TabGroupColor;
  windowId: number;
  windowLabel: string;
  showWindowLabel: boolean;
}

export interface MoveMenuModel {
  canMoveToNewWindow: boolean;
  canCreateNewGroup: boolean;
  otherWindows: MoveWindowOption[];
  existingGroups: MoveGroupOption[];
}

export interface MoveMenuCallbacks {
  onMoveToNewWindow: () => void;
  onMoveToWindow: (windowId: number, label: string) => void;
  onCreateNewGroup: () => void;
  onMoveToGroup: (groupId: number, title: string) => void;
}

export function buildMoveMenuModel(
  data: PopupStatePayload,
  selectedTabs: readonly TabSnapshot[],
  windowLabels: ReadonlyMap<number, string>
): MoveMenuModel {
  const canMoveToNewWindow = selectedTabs.length > 0;
  const unpinnedSelected = selectedTabs.filter((tab) => !tab.pinned);
  const canCreateNewGroup = unpinnedSelected.length > 0;

  const tabCountByWindow = new Map<number, number>();
  if (data.profileWindows) {
    for (const win of data.profileWindows) {
      tabCountByWindow.set(win.id, win.tabCount);
    }
  } else {
    for (const tab of data.allTabs) {
      tabCountByWindow.set(tab.windowId, (tabCountByWindow.get(tab.windowId) ?? 0) + 1);
    }
  }

  const effectiveWindowLabels = data.profileWindows
    ? buildWindowLabelMapFromIds(tabCountByWindow.keys(), data.currentWindowId, undefined, {
        ...data.windowNames,
        ...data.profileWindowNames,
      })
    : windowLabels;

  const distinctWindowIds = Array.from(tabCountByWindow.keys()).sort((a, b) => {
    if (a === data.currentWindowId) return -1;
    if (b === data.currentWindowId) return 1;
    return a - b;
  });

  const otherWindows: MoveWindowOption[] = [];
  for (const windowId of distinctWindowIds) {
    if (!selectedTabs.some((tab) => tab.windowId !== windowId)) continue;
    otherWindows.push({
      windowId,
      label: effectiveWindowLabels.get(windowId) ?? t('window.generic'),
      tabCount: tabCountByWindow.get(windowId) ?? 0,
    });
  }

  const sourceGroups = data.profileWindows
    ? (data.profileTabGroups ?? data.tabGroups ?? []).filter((group) =>
        tabCountByWindow.has(group.windowId)
      )
    : (data.tabGroups ?? []);

  const rawGroups = [...sourceGroups].sort((a, b) => {
    if (a.windowId !== b.windowId) {
      if (a.windowId === data.currentWindowId) return -1;
      if (b.windowId === data.currentWindowId) return 1;
      return a.windowId - b.windowId;
    }
    return a.id - b.id;
  });

  const showWindowLabel = distinctWindowIds.length > 1;
  const existingGroups: MoveGroupOption[] = [];
  for (const group of rawGroups) {
    if (unpinnedSelected.length > 0 && unpinnedSelected.every((tab) => tab.groupId === group.id)) {
      continue;
    }
    existingGroups.push({
      groupId: group.id,
      title: group.title || t('allGroup.unnamed'),
      color: group.color,
      windowId: group.windowId,
      windowLabel: effectiveWindowLabels.get(group.windowId) ?? t('window.generic'),
      showWindowLabel,
    });
  }

  return {
    canMoveToNewWindow,
    canCreateNewGroup,
    otherWindows,
    existingGroups,
  };
}

function getEnabledMenuItems(container: HTMLElement): HTMLButtonElement[] {
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)')
  );
}

export function renderMovePopover(
  popoverEl: HTMLElement,
  model: MoveMenuModel,
  callbacks: MoveMenuCallbacks
): void {
  const closeAndRun = (fn: () => void) => {
    try {
      (popoverEl as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
    } catch {
      // Ignore if popover API is unsupported
    }
    fn();
  };

  const sections: HTMLElement[] = [];

  const windowsHeading = el('div', {
    className: 'move-popover__heading',
    text: t('bulk.move.sectionWindows'),
    attrs: { 'aria-hidden': 'true' },
  });

  const newWindowBtn = el(
    'button',
    {
      className: 'move-popover__item',
      attrs: {
        type: 'button',
        role: 'menuitem',
        disabled: !model.canMoveToNewWindow,
        'data-move-action': 'new-window',
      },
    },
    [
      el('span', { className: 'move-popover__icon', attrs: { 'aria-hidden': 'true' } }, [
        createIcon('external', 13),
      ]),
      el('span', { className: 'move-popover__label', text: t('bulk.move.newWindow') }),
    ]
  );
  newWindowBtn.addEventListener('click', () => closeAndRun(callbacks.onMoveToNewWindow));

  const windowItems: HTMLElement[] = [newWindowBtn];
  for (const win of model.otherWindows) {
    const btn = el(
      'button',
      {
        className: 'move-popover__item',
        title: win.label,
        attrs: {
          type: 'button',
          role: 'menuitem',
          'data-move-action': 'window',
          'data-window-id': String(win.windowId),
        },
      },
      [
        el('span', { className: 'move-popover__icon', attrs: { 'aria-hidden': 'true' } }, [
          createIcon('popup-window', 13),
        ]),
        el('span', { className: 'move-popover__label', text: win.label }),
        el('span', { className: 'move-popover__count', text: String(win.tabCount) }),
      ]
    );
    btn.addEventListener('click', () =>
      closeAndRun(() => callbacks.onMoveToWindow(win.windowId, win.label))
    );
    windowItems.push(btn);
  }

  sections.push(
    el('div', { className: 'move-popover__section', attrs: { role: 'none' } }, [
      windowsHeading,
      ...windowItems,
    ])
  );

  const groupsHeading = el('div', {
    className: 'move-popover__heading',
    text: t('bulk.move.sectionGroups'),
    attrs: { 'aria-hidden': 'true' },
  });

  const newGroupBtn = el(
    'button',
    {
      className: 'move-popover__item',
      title: !model.canCreateNewGroup ? t('bulk.move.newGroupPinnedHint') : undefined,
      attrs: {
        type: 'button',
        role: 'menuitem',
        disabled: !model.canCreateNewGroup,
        'data-move-action': 'new-group',
      },
    },
    [
      el('span', { className: 'move-popover__icon', attrs: { 'aria-hidden': 'true' } }, [
        createIcon('folder', 13),
      ]),
      el('span', { className: 'move-popover__label', text: t('bulk.move.newGroup') }),
    ]
  );
  newGroupBtn.addEventListener('click', () => closeAndRun(callbacks.onCreateNewGroup));

  const groupItems: HTMLElement[] = [newGroupBtn];
  for (const group of model.existingGroups) {
    const btn = el(
      'button',
      {
        className: 'move-popover__item',
        title: !model.canCreateNewGroup
          ? t('bulk.move.newGroupPinnedHint')
          : group.showWindowLabel
            ? `${group.title} (${group.windowLabel})`
            : group.title,
        attrs: {
          type: 'button',
          role: 'menuitem',
          disabled: !model.canCreateNewGroup,
          'data-move-action': 'group',
          'data-group-id': String(group.groupId),
        },
      },
      [
        el('span', {
          className: `tab-group-header__dot tab-group-header__dot--${group.color}`,
          attrs: { 'aria-hidden': 'true' },
        }),
        el('span', { className: 'move-popover__label', text: group.title }),
        group.showWindowLabel
          ? el('span', { className: 'move-popover__meta', text: group.windowLabel })
          : null,
      ]
    );
    btn.addEventListener('click', () =>
      closeAndRun(() => callbacks.onMoveToGroup(group.groupId, group.title))
    );
    groupItems.push(btn);
  }

  if (model.existingGroups.length === 0) {
    groupItems.push(
      el('div', {
        className: 'move-popover__empty',
        text: !model.canCreateNewGroup
          ? t('bulk.move.newGroupPinnedHint')
          : t('bulk.move.noGroups'),
      })
    );
  } else if (!model.canCreateNewGroup) {
    groupItems.push(
      el('div', {
        className: 'move-popover__empty',
        text: t('bulk.move.newGroupPinnedHint'),
      })
    );
  }

  sections.push(
    el('div', { className: 'move-popover__section', attrs: { role: 'none' } }, [
      groupsHeading,
      ...groupItems,
    ])
  );

  const activeEl = document.activeElement;
  let focusedItemSelector: string | null = null;
  const shouldRestoreFocus = activeEl instanceof HTMLButtonElement && popoverEl.contains(activeEl);
  if (shouldRestoreFocus) {
    const action = activeEl.dataset.moveAction;
    if (action === 'window' && activeEl.dataset.windowId) {
      focusedItemSelector = `button[role="menuitem"][data-move-action="window"][data-window-id="${CSS.escape(activeEl.dataset.windowId)}"]`;
    } else if (action === 'group' && activeEl.dataset.groupId) {
      focusedItemSelector = `button[role="menuitem"][data-move-action="group"][data-group-id="${CSS.escape(activeEl.dataset.groupId)}"]`;
    } else if (action) {
      focusedItemSelector = `button[role="menuitem"][data-move-action="${CSS.escape(action)}"]`;
    }
  }

  popoverEl.replaceChildren(...sections);

  if (shouldRestoreFocus) {
    const restored = focusedItemSelector
      ? popoverEl.querySelector<HTMLButtonElement>(`${focusedItemSelector}:not(:disabled)`)
      : null;
    (restored ?? getEnabledMenuItems(popoverEl)[0])?.focus({ preventScroll: true });
  }

  if (!popoverEl.dataset.moveNavBound) {
    popoverEl.dataset.moveNavBound = 'true';
    popoverEl.addEventListener('keydown', (event) => {
      const items = getEnabledMenuItems(popoverEl);
      if (items.length === 0) return;
      const activeIdx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const nextIdx = activeIdx < 0 ? 0 : (activeIdx + 1) % items.length;
        items[nextIdx]?.focus({ preventScroll: true });
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        const nextIdx = activeIdx <= 0 ? items.length - 1 : activeIdx - 1;
        items[nextIdx]?.focus({ preventScroll: true });
      } else if (event.key === 'Home') {
        event.preventDefault();
        items[0]?.focus({ preventScroll: true });
      } else if (event.key === 'End') {
        event.preventDefault();
        items[items.length - 1]?.focus({ preventScroll: true });
      }
    });
  }
}

export function positionMovePopoverFallback(triggerEl: HTMLElement, popoverEl: HTMLElement): void {
  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
    if (CSS.supports('position-area: block-start')) {
      popoverEl.style.removeProperty('top');
      popoverEl.style.removeProperty('left');
      popoverEl.style.removeProperty('right');
      return;
    }
  }

  const margin = 8;
  const rect = triggerEl.getBoundingClientRect();
  const popoverRect = popoverEl.getBoundingClientRect();
  const width = popoverRect.width || 240;
  const height = popoverRect.height || 220;

  let top = rect.top - 6 - height;
  if (top < margin && rect.bottom + 6 + height <= window.innerHeight - margin) {
    top = rect.bottom + 6;
  }
  top = Math.max(margin, Math.min(top, window.innerHeight - height - margin));

  const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
  popoverEl.style.top = `${Math.round(top)}px`;
  popoverEl.style.left = `${Math.round(left)}px`;
  popoverEl.style.right = 'auto';
}
