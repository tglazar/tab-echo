import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { attachDragSelect } from '../src/popup/drag-select';

interface FakeEl {
  dataset: Record<string, string | undefined>;
  scrollTop: number;
  classList: {
    add: (...names: string[]) => void;
    remove: (...names: string[]) => void;
    contains: (name: string) => boolean;
  };
  contains: (other: unknown) => boolean;
  closest: (selector: string) => FakeEl | null;
  querySelectorAll: (selector: string) => FakeEl[];
  getBoundingClientRect: () => { top: number; bottom: number; left: number; right: number };
  addEventListener: (type: string, cb: (event: unknown) => void, capture?: boolean) => void;
  removeEventListener: (type: string, cb: (event: unknown) => void, capture?: boolean) => void;
  setPointerCapture: (id: number) => void;
  releasePointerCapture: (id: number) => void;
  hasPointerCapture: (id: number) => boolean;
  emit: (type: string, event: Record<string, unknown>, capture?: boolean) => void;
}

class FakeElementBase {}

function makePanelWithRows(rowIds: number[]): {
  panel: FakeEl;
  selectWraps: Map<number, FakeEl>;
  windowListeners: Map<string, Array<(event: unknown) => void>>;
} {
  const classes = new Set<string>();
  const panelListeners = new Map<string, Array<(event: unknown) => void>>();
  const captureListeners = new Map<string, Array<(event: unknown) => void>>();
  const windowListeners = new Map<string, Array<(event: unknown) => void>>();
  const captured = new Set<number>();

  const rows: FakeEl[] = [];
  const selectWraps = new Map<number, FakeEl>();

  const panel: FakeEl = Object.assign(new FakeElementBase(), {
    dataset: {},
    scrollTop: 0,
    classList: {
      add: (...names: string[]) => names.forEach((n) => classes.add(n)),
      remove: (...names: string[]) => names.forEach((n) => classes.delete(n)),
      contains: (name: string) => classes.has(name),
    },
    contains: (other: unknown) => Array.from(selectWraps.values()).includes(other as FakeEl),
    closest: () => null,
    querySelectorAll: (selector: string) => (selector === '.tab-row[data-tab-id]' ? rows : []),
    getBoundingClientRect: () => ({ top: 0, bottom: 200, left: 0, right: 400 }),
    addEventListener(type: string, cb: (event: unknown) => void, capture?: boolean) {
      const map = capture ? captureListeners : panelListeners;
      const list = map.get(type) ?? [];
      list.push(cb);
      map.set(type, list);
    },
    removeEventListener(type: string, cb: (event: unknown) => void, capture?: boolean) {
      const map = capture ? captureListeners : panelListeners;
      const list = map.get(type) ?? [];
      map.set(
        type,
        list.filter((fn) => fn !== cb)
      );
    },
    setPointerCapture: (id: number) => {
      captured.add(id);
    },
    releasePointerCapture: (id: number) => {
      captured.delete(id);
    },
    hasPointerCapture: (id: number) => captured.has(id),
    emit(type: string, event: Record<string, unknown>, capture?: boolean) {
      const map = capture ? captureListeners : panelListeners;
      for (const cb of map.get(type) ?? []) cb(event);
    },
  });

  rowIds.forEach((id, index) => {
    const top = index * 40;
    const row: FakeEl = Object.assign(new FakeElementBase(), {
      dataset: { tabId: String(id) },
      scrollTop: 0,
      classList: { add: vi.fn(), remove: vi.fn(), contains: () => false },
      contains: () => false,
      closest: (selector: string) => (selector === '.tab-row[data-tab-id]' ? row : null),
      querySelectorAll: () => [],
      getBoundingClientRect: () => ({ top, bottom: top + 40, left: 0, right: 400 }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
      hasPointerCapture: () => false,
      emit: vi.fn(),
    });
    const wrap: FakeEl = Object.assign(new FakeElementBase(), {
      dataset: {},
      scrollTop: 0,
      classList: { add: vi.fn(), remove: vi.fn(), contains: () => false },
      contains: () => false,
      closest: (selector: string) => {
        if (selector === '.tab-row__select') return wrap;
        if (selector === '.tab-row[data-tab-id]') return row;
        return null;
      },
      querySelectorAll: () => [],
      getBoundingClientRect: () => ({ top, bottom: top + 40, left: 0, right: 32 }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
      hasPointerCapture: () => false,
      emit: vi.fn(),
    });
    rows.push(row);
    selectWraps.set(id, wrap);
  });

  vi.stubGlobal('Element', FakeElementBase);
  vi.stubGlobal('window', {
    addEventListener(type: string, cb: (event: unknown) => void) {
      const list = windowListeners.get(type) ?? [];
      list.push(cb);
      windowListeners.set(type, list);
    },
    removeEventListener(type: string, cb: (event: unknown) => void) {
      const list = windowListeners.get(type) ?? [];
      windowListeners.set(
        type,
        list.filter((fn) => fn !== cb)
      );
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  });

  return { panel, selectWraps, windowListeners };
}

describe('attachDragSelect', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('selects contiguous rows while dragging, restores on back-off, and commits on pointerup', () => {
    const visible = [1, 2, 3, 4];
    let selected = new Set<number>([1]);
    let anchor: number | null = 1;
    const { panel, selectWraps } = makePanelWithRows(visible);

    const controller = attachDragSelect(panel as unknown as HTMLElement, {
      isEnabled: () => true,
      getSelectedIds: () => selected,
      getAnchorId: () => anchor,
      getVisibleTabIds: () => visible,
      applySelection: (next, nextAnchor) => {
        selected = next;
        anchor = nextAnchor;
      },
    });

    panel.emit('pointerdown', {
      button: 0,
      isPrimary: true,
      pointerId: 1,
      pointerType: 'mouse',
      clientY: 50,
      target: selectWraps.get(2),
    });
    expect(controller.isDragging()).toBe(true);
    expect(Array.from(selected).sort((a, b) => a - b)).toEqual([1, 2]);
    expect(panel.classList.contains('is-drag-selecting')).toBe(true);

    // Drag down to row 4 (y=130)
    panel.emit('pointermove', { pointerId: 1, clientY: 130 });
    expect(Array.from(selected).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
    expect(panel.dataset.dragSelecting).toBe('add');

    // Back off to row 3 (y=95)
    panel.emit('pointermove', { pointerId: 1, clientY: 95 });
    expect(Array.from(selected).sort((a, b) => a - b)).toEqual([1, 2, 3]);

    // Release commits final selection and suppresses follow-up click
    panel.emit('pointerup', { pointerId: 1, clientY: 95 });
    expect(controller.isDragging()).toBe(false);
    expect(Array.from(selected).sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(anchor).toBe(2);

    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    panel.emit('click', { target: selectWraps.get(2), preventDefault, stopPropagation }, true);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);

    vi.runAllTimers();
    controller.destroy();
  });

  it('cancels drag on Escape, restores snapshot and previous anchor, and stops propagation', () => {
    const visible = [1, 2, 3];
    let selected = new Set<number>([1]);
    let anchor: number | null = 1;
    const { panel, selectWraps, windowListeners } = makePanelWithRows(visible);

    const controller = attachDragSelect(panel as unknown as HTMLElement, {
      isEnabled: () => true,
      getSelectedIds: () => selected,
      getAnchorId: () => anchor,
      getVisibleTabIds: () => visible,
      applySelection: (next, nextAnchor) => {
        selected = next;
        anchor = nextAnchor;
      },
    });

    panel.emit('pointerdown', {
      button: 0,
      isPrimary: true,
      pointerId: 7,
      pointerType: 'mouse',
      clientY: 50,
      target: selectWraps.get(2),
    });
    panel.emit('pointermove', { pointerId: 7, clientY: 95 });
    expect(Array.from(selected).sort((a, b) => a - b)).toEqual([1, 2, 3]);

    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    for (const cb of windowListeners.get('keydown') ?? []) {
      cb({ key: 'Escape', preventDefault, stopPropagation });
    }
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(controller.isDragging()).toBe(false);
    expect(Array.from(selected)).toEqual([1]);
    expect(anchor).toBe(1);

    controller.destroy();
  });

  it('ignores Shift+Click and right-click so native handlers keep working', () => {
    const visible = [1, 2];
    const applySelection = vi.fn();
    const { panel, selectWraps } = makePanelWithRows(visible);

    const controller = attachDragSelect(panel as unknown as HTMLElement, {
      isEnabled: () => true,
      getSelectedIds: () => new Set(),
      getAnchorId: () => null,
      getVisibleTabIds: () => visible,
      applySelection,
    });

    panel.emit('pointerdown', {
      button: 0,
      isPrimary: true,
      shiftKey: true,
      pointerId: 1,
      clientY: 10,
      target: selectWraps.get(1),
    });
    panel.emit('pointerdown', {
      button: 2,
      isPrimary: true,
      pointerId: 2,
      clientY: 10,
      target: selectWraps.get(1),
    });
    expect(controller.isDragging()).toBe(false);
    expect(applySelection).not.toHaveBeenCalled();

    controller.destroy();
  });
});
