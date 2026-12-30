import { applyDragSelection } from '../shared/selection';

export interface DragSelectDeps {
  isEnabled: () => boolean;
  getSelectedIds: () => ReadonlySet<number>;
  getAnchorId: () => number | null;
  getVisibleTabIds: () => readonly number[];
  applySelection: (nextSelectedIds: Set<number>, anchorTabId: number | null) => void;
}

export interface DragSelectController {
  isDragging: () => boolean;
  destroy: () => void;
}

interface ActiveDragState {
  pointerId: number;
  pointerType: string;
  anchorTabId: number;
  currentTabId: number;
  targetSelected: boolean;
  snapshotIds: Set<number>;
  previousAnchorId: number | null;
  pressClientY: number;
  lastClientY: number;
  hasMovedToOtherRow: boolean;
}

const AUTOSCROLL_EDGE_PX = 40;
const AUTOSCROLL_MAX_SPEED_PX = 14;
const AUTOSCROLL_THRESHOLD_MOUSE_PX = 2;
const AUTOSCROLL_THRESHOLD_TOUCH_PX = 10;

function findRowTabIdAtY(contentPanel: HTMLElement, clientY: number): number | null {
  const rows = Array.from(contentPanel.querySelectorAll<HTMLElement>('.tab-row[data-tab-id]'));
  if (rows.length === 0) return null;

  let bestId: number | null = null;
  let bestDist = Number.POSITIVE_INFINITY;

  for (const row of rows) {
    const rect = row.getBoundingClientRect();
    const rawId = Number(row.dataset.tabId);
    if (!Number.isFinite(rawId)) continue;

    if (clientY >= rect.top && clientY <= rect.bottom) {
      return rawId;
    }

    const dist = clientY < rect.top ? rect.top - clientY : clientY - rect.bottom;
    if (dist < bestDist) {
      bestDist = dist;
      bestId = rawId;
    }
  }

  return bestId;
}

export function attachDragSelect(
  contentPanel: HTMLElement,
  deps: DragSelectDeps
): DragSelectController {
  let drag: ActiveDragState | null = null;
  let suppressNextClick = false;
  let scrollRafId: number | undefined;
  let suppressResetTimer: number | undefined;
  const activeBands = new Map<HTMLElement, HTMLElement>();
  const fadeOutTimers = new Set<number>();

  const removeBand = (list: HTMLElement, immediate: boolean) => {
    const band = activeBands.get(list);
    if (!band) return;
    activeBands.delete(list);
    if (immediate) {
      band.remove();
      return;
    }
    delete band.dataset.visible;
    const timer = window.setTimeout(() => {
      fadeOutTimers.delete(timer);
      band.remove();
    }, 110);
    fadeOutTimers.add(timer);
  };

  const clearAllBands = (immediate: boolean) => {
    for (const list of Array.from(activeBands.keys())) {
      removeBand(list, immediate);
    }
  };

  const syncBands = () => {
    if (!drag || !drag.hasMovedToOtherRow || drag.anchorTabId === drag.currentTabId) {
      clearAllBands(false);
      return;
    }

    const visibleIds = deps.getVisibleTabIds();
    const anchorIdx = visibleIds.indexOf(drag.anchorTabId);
    const currentIdx = visibleIds.indexOf(drag.currentTabId);
    if (anchorIdx < 0 || currentIdx < 0) {
      clearAllBands(true);
      return;
    }

    const start = Math.min(anchorIdx, currentIdx);
    const end = Math.max(anchorIdx, currentIdx);
    const rangeIds = new Set(visibleIds.slice(start, end + 1));
    const grouped = new Map<HTMLElement, HTMLElement[]>();

    for (const row of Array.from(
      contentPanel.querySelectorAll<HTMLElement>('.tab-row[data-tab-id]')
    )) {
      const id = Number(row.dataset.tabId);
      if (!rangeIds.has(id)) continue;
      const list = row.closest<HTMLElement>('.tabs-list-card, .dup-card__list');
      if (!list) continue;
      const bucket = grouped.get(list);
      if (bucket) {
        bucket.push(row);
      } else {
        grouped.set(list, [row]);
      }
    }

    for (const list of Array.from(activeBands.keys())) {
      if (!grouped.has(list)) {
        removeBand(list, false);
      }
    }

    const mode = drag.targetSelected ? 'select' : 'deselect';

    for (const [list, rows] of grouped.entries()) {
      const firstRow = rows[0]!;
      const lastRow = rows[rows.length - 1]!;
      const firstBox =
        firstRow.querySelector<HTMLElement>('.tab-row__checkbox') ??
        firstRow.querySelector<HTMLElement>('.tab-row__select') ??
        firstRow;
      const lastBox =
        lastRow.querySelector<HTMLElement>('.tab-row__checkbox') ??
        lastRow.querySelector<HTMLElement>('.tab-row__select') ??
        lastRow;

      const listRect = list.getBoundingClientRect();
      const firstRect = firstBox.getBoundingClientRect();
      const lastRect = lastBox.getBoundingClientRect();
      if (listRect.width <= 0 || firstRect.height <= 0) continue;

      const padX = 5;
      const padY = 6;
      const top = firstRect.top - listRect.top - padY;
      const bottom = lastRect.bottom - listRect.top + padY;
      const height = Math.max(16, bottom - top);
      const left = firstRect.left - listRect.left - padX;
      const width = Math.max(22, firstRect.width + padX * 2);

      let band = activeBands.get(list);
      const isNew = !band;
      if (!band && typeof document !== 'undefined') {
        band = document.createElement('div');
        band.className = 'drag-select-band';
        band.setAttribute('role', 'presentation');
        band.setAttribute('aria-hidden', 'true');
        list.append(band);
        activeBands.set(list, band);
      }
      if (!band) continue;

      band.dataset.mode = mode;
      band.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
      band.style.width = `${width.toFixed(1)}px`;
      band.style.height = `${height.toFixed(1)}px`;

      if (isNew) {
        if (typeof requestAnimationFrame === 'function') {
          const targetBand = band;
          requestAnimationFrame(() => {
            if (activeBands.get(list) === targetBand) {
              targetBand.dataset.visible = 'true';
            }
          });
        } else {
          band.dataset.visible = 'true';
        }
      } else {
        band.dataset.visible = 'true';
      }
    }
  };

  const stopAutoScroll = () => {
    if (scrollRafId !== undefined) {
      cancelAnimationFrame(scrollRafId);
      scrollRafId = undefined;
    }
  };

  const clearSuppressSoon = () => {
    if (suppressResetTimer !== undefined) {
      window.clearTimeout(suppressResetTimer);
    }
    suppressResetTimer = window.setTimeout(() => {
      suppressResetTimer = undefined;
      suppressNextClick = false;
    }, 0);
  };

  const releaseVisualAndCapture = (pointerId: number) => {
    stopAutoScroll();
    clearAllBands(false);
    contentPanel.classList.remove('is-drag-selecting');
    delete contentPanel.dataset.dragSelecting;
    try {
      if (contentPanel.hasPointerCapture?.(pointerId)) {
        contentPanel.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore if pointer capture is already released or unsupported.
    }
  };

  const updateRangeAtTab = (tabId: number) => {
    if (!drag) return;
    if (tabId === drag.currentTabId) return;

    drag.currentTabId = tabId;
    if (tabId !== drag.anchorTabId) {
      drag.hasMovedToOtherRow = true;
      contentPanel.dataset.dragSelecting = drag.targetSelected ? 'add' : 'remove';
    }

    const next = applyDragSelection(
      drag.snapshotIds,
      deps.getVisibleTabIds(),
      drag.anchorTabId,
      tabId,
      drag.targetSelected
    );
    deps.applySelection(next, drag.anchorTabId);
    syncBands();
  };

  const updateRangeAtY = (clientY: number) => {
    if (!drag) return;
    drag.lastClientY = clientY;
    const targetId = findRowTabIdAtY(contentPanel, clientY);
    if (targetId !== null) {
      updateRangeAtTab(targetId);
    }
  };

  const stepAutoScroll = () => {
    scrollRafId = undefined;
    if (!drag) return;

    const panelRect = contentPanel.getBoundingClientRect();
    const minDelta =
      drag.pointerType === 'touch' ? AUTOSCROLL_THRESHOLD_TOUCH_PX : AUTOSCROLL_THRESHOLD_MOUSE_PX;
    let delta = 0;

    if (
      drag.lastClientY < panelRect.top + AUTOSCROLL_EDGE_PX &&
      drag.lastClientY <= drag.pressClientY - minDelta
    ) {
      const ratio = Math.min(
        1,
        Math.max(0, (panelRect.top + AUTOSCROLL_EDGE_PX - drag.lastClientY) / AUTOSCROLL_EDGE_PX)
      );
      delta = -Math.ceil(ratio * AUTOSCROLL_MAX_SPEED_PX);
    } else if (
      drag.lastClientY > panelRect.bottom - AUTOSCROLL_EDGE_PX &&
      drag.lastClientY >= drag.pressClientY + minDelta
    ) {
      const ratio = Math.min(
        1,
        Math.max(
          0,
          (drag.lastClientY - (panelRect.bottom - AUTOSCROLL_EDGE_PX)) / AUTOSCROLL_EDGE_PX
        )
      );
      delta = Math.ceil(ratio * AUTOSCROLL_MAX_SPEED_PX);
    }

    if (delta !== 0) {
      const before = contentPanel.scrollTop;
      contentPanel.scrollTop += delta;
      if (contentPanel.scrollTop !== before) {
        updateRangeAtY(drag.lastClientY);
        scrollRafId = requestAnimationFrame(stepAutoScroll);
      }
    }
  };

  const ensureAutoScroll = () => {
    if (typeof requestAnimationFrame !== 'function') return;
    if (scrollRafId === undefined && drag) {
      scrollRafId = requestAnimationFrame(stepAutoScroll);
    }
  };

  const finishDrag = (commit: boolean) => {
    if (!drag) return;
    const ended = drag;
    drag = null;
    releaseVisualAndCapture(ended.pointerId);

    if (!commit) {
      deps.applySelection(new Set(ended.snapshotIds), ended.previousAnchorId);
    }
    clearSuppressSoon();
  };

  const onPointerDown = (event: PointerEvent) => {
    if (!deps.isEnabled()) return;
    if (event.button !== 0 || event.isPrimary === false) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;

    const target = event.target;
    if (!(target instanceof Element)) return;
    const selectWrap = target.closest('.tab-row__select');
    if (!selectWrap || !contentPanel.contains(selectWrap)) return;

    const row = selectWrap.closest<HTMLElement>('.tab-row[data-tab-id]');
    if (!row) return;
    const anchorTabId = Number(row.dataset.tabId);
    if (!Number.isFinite(anchorTabId)) return;

    const snapshotIds = new Set(deps.getSelectedIds());
    const targetSelected = !snapshotIds.has(anchorTabId);

    drag = {
      pointerId: event.pointerId,
      pointerType: event.pointerType || 'mouse',
      anchorTabId,
      currentTabId: anchorTabId,
      targetSelected,
      snapshotIds,
      previousAnchorId: deps.getAnchorId(),
      pressClientY: event.clientY,
      lastClientY: event.clientY,
      hasMovedToOtherRow: false,
    };
    suppressNextClick = true;
    contentPanel.classList.add('is-drag-selecting');

    const next = applyDragSelection(
      snapshotIds,
      deps.getVisibleTabIds(),
      anchorTabId,
      anchorTabId,
      targetSelected
    );
    deps.applySelection(next, anchorTabId);

    try {
      contentPanel.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported (e.g. synthetic events/tests).
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    updateRangeAtY(event.clientY);
    ensureAutoScroll();
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    updateRangeAtY(event.clientY);
    finishDrag(true);
  };

  const onPointerCancel = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    finishDrag(false);
  };

  const onLostPointerCapture = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    finishDrag(false);
  };

  const onScroll = () => {
    if (!drag) return;
    updateRangeAtY(drag.lastClientY);
  };

  const onClickCapture = (event: MouseEvent) => {
    if (!suppressNextClick) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (!target.closest('.tab-row__select')) return;

    // Suppress both the label click (detail > 0) and any immediate forwarded input click.
    event.preventDefault();
    event.stopPropagation();
  };

  const onKeyDownCapture = (event: KeyboardEvent) => {
    if (!drag || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    finishDrag(false);
  };

  const onWindowBlur = () => {
    if (!drag) return;
    finishDrag(false);
  };

  contentPanel.addEventListener('pointerdown', onPointerDown);
  contentPanel.addEventListener('pointermove', onPointerMove);
  contentPanel.addEventListener('pointerup', onPointerUp);
  contentPanel.addEventListener('pointercancel', onPointerCancel);
  contentPanel.addEventListener('lostpointercapture', onLostPointerCapture);
  contentPanel.addEventListener('scroll', onScroll);
  contentPanel.addEventListener('click', onClickCapture, true);
  window.addEventListener('keydown', onKeyDownCapture, true);
  window.addEventListener('blur', onWindowBlur);

  return {
    isDragging: () => drag !== null,
    destroy() {
      if (drag) {
        finishDrag(false);
      }
      if (suppressResetTimer !== undefined) {
        window.clearTimeout(suppressResetTimer);
        suppressResetTimer = undefined;
      }
      for (const timer of fadeOutTimers) {
        window.clearTimeout(timer);
      }
      fadeOutTimers.clear();
      clearAllBands(true);
      contentPanel.removeEventListener('pointerdown', onPointerDown);
      contentPanel.removeEventListener('pointermove', onPointerMove);
      contentPanel.removeEventListener('pointerup', onPointerUp);
      contentPanel.removeEventListener('pointercancel', onPointerCancel);
      contentPanel.removeEventListener('lostpointercapture', onLostPointerCapture);
      contentPanel.removeEventListener('scroll', onScroll);
      contentPanel.removeEventListener('click', onClickCapture, true);
      window.removeEventListener('keydown', onKeyDownCapture, true);
      window.removeEventListener('blur', onWindowBlur);
    },
  };
}
