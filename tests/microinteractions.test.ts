import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { attachSegmentedIndicator } from '../src/ui/components/tab-indicator';
import { createTextSwapLabels } from '../src/ui/components/text-swap';

interface FakeElement {
  tagName: string;
  className: string;
  textContent: string;
  dataset: Record<string, string | undefined>;
  style: { width: string; transform: string };
  attrs: Record<string, string>;
  children: FakeElement[];
  offsetWidth: number;
  scrollLeft: number;
  clientLeft: number;
  classList: {
    add: (...names: string[]) => void;
    remove: (...names: string[]) => void;
    contains: (name: string) => boolean;
  };
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | undefined;
  prepend: (...nodes: FakeElement[]) => void;
  append: (...nodes: FakeElement[]) => void;
  remove: () => void;
  matches: (selector: string) => boolean;
  querySelector: (selector: string) => FakeElement | null;
  querySelectorAll: (selector: string) => FakeElement[];
  getBoundingClientRect: () => {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
    x: number;
    y: number;
  };
}

function makeFakeElement(tag: string): FakeElement {
  const classes = new Set<string>();
  const parentRef: { current: FakeElement | null } = { current: null };
  let rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };

  const node: FakeElement = {
    tagName: tag.toUpperCase(),
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(value: string) {
      classes.clear();
      for (const part of value.split(/\s+/)) {
        if (part) classes.add(part);
      }
    },
    textContent: '',
    dataset: {},
    style: { width: '', transform: '' },
    attrs: {},
    children: [],
    offsetWidth: 0,
    scrollLeft: 0,
    clientLeft: 0,
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (name) => classes.has(name),
    },
    setAttribute(name, value) {
      node.attrs[name] = value;
      if (name === 'class') node.className = value;
      if (name.startsWith('data-')) {
        const key = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
        node.dataset[key] = value;
      }
    },
    getAttribute(name) {
      return node.attrs[name];
    },
    prepend(...nodes) {
      for (const child of nodes.reverse()) {
        node.children.unshift(child);
      }
    },
    append(...nodes) {
      for (const child of nodes) {
        node.children.push(child);
      }
    },
    remove() {
      if (parentRef.current) {
        parentRef.current.children = parentRef.current.children.filter((c) => c !== node);
      }
    },
    matches(selector) {
      return selector.split(',').some((raw) => {
        const s = raw.trim();
        if (s.startsWith('.')) {
          return classes.has(s.slice(1));
        }
        const attrMatch = s.match(/^\[([^=\]]+)="([^"]*)"\]$/);
        if (attrMatch) {
          return node.attrs[attrMatch[1]!] === attrMatch[2];
        }
        return false;
      });
    },
    querySelector(selector) {
      return node.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector) {
      const results: FakeElement[] = [];
      const visit = (el: FakeElement) => {
        for (const child of el.children) {
          if (child.matches(selector)) results.push(child);
          visit(child);
        }
      };
      visit(node);
      return results;
    },
    getBoundingClientRect: () => rect,
  };

  Object.defineProperty(node, '__setRect', {
    value: (left: number, width: number) => {
      rect = { left, top: 0, right: left + width, bottom: 32, width, height: 32, x: left, y: 0 };
      node.offsetWidth = width;
    },
  });
  Object.defineProperty(node, '__attachParent', {
    value: (parent: FakeElement) => {
      parentRef.current = parent;
    },
  });
  const origPrepend = node.prepend.bind(node);
  node.prepend = (...nodes) => {
    nodes.forEach((n) =>
      (n as unknown as { __attachParent: (p: FakeElement) => void }).__attachParent(node)
    );
    origPrepend(...nodes);
  };
  const origAppend = node.append.bind(node);
  node.append = (...nodes) => {
    nodes.forEach((n) =>
      (n as unknown as { __attachParent: (p: FakeElement) => void }).__attachParent(node)
    );
    origAppend(...nodes);
  };

  return node;
}

describe('attachSegmentedIndicator', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      createElement: (tag: string) => makeFakeElement(tag),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('measures active item, updates transform/width, and clears state on destroy', () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const container = makeFakeElement('div');
    container.className = 'segmented-control';
    (container as unknown as { __setRect: (l: number, w: number) => void }).__setRect(10, 400);

    const tabA = makeFakeElement('button');
    tabA.className = 'segmented-control__item';
    tabA.setAttribute('aria-selected', 'true');
    (tabA as unknown as { __setRect: (l: number, w: number) => void }).__setRect(13, 100);

    const tabB = makeFakeElement('button');
    tabB.className = 'segmented-control__item';
    tabB.setAttribute('aria-selected', 'false');
    (tabB as unknown as { __setRect: (l: number, w: number) => void }).__setRect(113, 140);

    container.append(tabA, tabB);

    const controller = attachSegmentedIndicator(container as unknown as HTMLElement);
    expect(container.classList.contains('segmented-control--has-indicator')).toBe(true);
    expect(controller.element.getAttribute('aria-hidden')).toBe('true');

    controller.sync({ instant: true });
    expect(controller.element.dataset.ready).toBe('true');
    expect(controller.element.dataset.instant).toBe('true');
    expect(controller.element.style.width).toBe('100.00px');
    expect(controller.element.style.transform).toBe('translateX(3.00px)');

    // Flush rAF to re-enable transitions after initial placement.
    while (rafQueue.length > 0) rafQueue.shift()!(0);
    expect(controller.element.dataset.instant).toBeUndefined();

    tabA.setAttribute('aria-selected', 'false');
    tabB.setAttribute('aria-selected', 'true');
    controller.sync();
    expect(controller.element.dataset.instant).toBeUndefined();
    expect(controller.element.style.width).toBe('140.00px');
    expect(controller.element.style.transform).toBe('translateX(103.00px)');

    controller.destroy();
    expect(container.classList.contains('segmented-control--has-indicator')).toBe(false);
    expect(container.querySelector('.segmented-control__indicator')).toBeNull();
  });

  it('stays unready when container has zero width (fallback static active style)', () => {
    const container = makeFakeElement('div');
    const tab = makeFakeElement('button');
    tab.className = 'segmented-control__item';
    tab.setAttribute('aria-selected', 'true');
    container.append(tab);

    const controller = attachSegmentedIndicator(container as unknown as HTMLElement);
    controller.sync();
    expect(controller.element.dataset.ready).toBeUndefined();
    controller.destroy();
  });
});

describe('createTextSwapLabels', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      createElement: (tag: string) => makeFakeElement(tag),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders both stacked layers with aria-hidden and swaps state and text', () => {
    const swap = createTextSwapLabels('Copy', 'Copied');
    expect(swap.element.getAttribute('aria-hidden')).toBe('true');
    expect(swap.element.dataset.swapState).toBe('0');
    expect(swap.element.querySelector('.text-swap__layer--primary')?.textContent).toBe('Copy');
    expect(swap.element.querySelector('.text-swap__layer--secondary')?.textContent).toBe('Copied');

    swap.setState(1);
    expect(swap.element.dataset.swapState).toBe('1');

    swap.setLabels('Kopiuj', 'Skopiowano');
    expect(swap.element.querySelector('.text-swap__layer--primary')?.textContent).toBe('Kopiuj');
    expect(swap.element.querySelector('.text-swap__layer--secondary')?.textContent).toBe(
      'Skopiowano'
    );
  });
});
