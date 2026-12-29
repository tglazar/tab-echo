import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { setLocale } from '../src/shared/i18n';
import type { TabSnapshot } from '../src/shared/types';
import { createFavicon, createTabRow } from '../src/ui/components/tab-row';

interface FakeNode {
  tagName: string;
  className: string;
  textContent: string;
  title: string;
  id: string;
  checked?: boolean;
  attrs: Record<string, string>;
  children: (FakeNode | string)[];
  listeners: Record<string, Array<(event: unknown) => void>>;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | undefined;
  append(...nodes: (FakeNode | string)[]): void;
  appendChild(child: FakeNode | string): FakeNode | string;
  replaceChildren(...nodes: (FakeNode | string)[]): void;
  addEventListener(type: string, cb: (event: unknown) => void): void;
  click(event?: Record<string, unknown>): void;
}

function makeFakeElement(tag: string): FakeNode {
  const node: FakeNode = {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    title: '',
    id: '',
    attrs: {},
    children: [],
    listeners: {},
    setAttribute(name, value) {
      node.attrs[name] = value;
      if (name === 'class') node.className = value;
    },
    getAttribute(name) {
      return node.attrs[name];
    },
    append(...nodes) {
      node.children.push(...nodes);
    },
    appendChild(child) {
      node.children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      node.children = [...nodes];
    },
    addEventListener(type, cb) {
      node.listeners[type] = node.listeners[type] ?? [];
      node.listeners[type].push(cb);
    },
    click(event = {}) {
      for (const cb of node.listeners.click ?? []) {
        cb({ stopPropagation: vi.fn(), preventDefault: vi.fn(), ...event });
      }
    },
  };
  return node;
}

function findAll(root: FakeNode, predicate: (node: FakeNode) => boolean): FakeNode[] {
  const out: FakeNode[] = [];
  const visit = (cur: FakeNode | string) => {
    if (typeof cur === 'string') return;
    if (predicate(cur)) out.push(cur);
    for (const child of cur.children) visit(child);
  };
  visit(root);
  return out;
}

function hasClass(node: FakeNode, cls: string): boolean {
  return node.className.split(/\s+/).includes(cls);
}

function makeTab(overrides: Partial<TabSnapshot> & { id: number; url: string }): TabSnapshot {
  return {
    windowId: 1,
    index: 0,
    title: `Tab ${overrides.id}`,
    active: false,
    pinned: false,
    audible: false,
    groupId: -1,
    ...overrides,
  };
}

describe('createTabRow and createFavicon redesign', () => {
  beforeEach(() => {
    setLocale('en');
    vi.stubGlobal('document', {
      createElement: (tag: string) => makeFakeElement(tag),
      createElementNS: (_ns: string, tag: string) => makeFakeElement(tag),
      createDocumentFragment: () => makeFakeElement('fragment'),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders two-line layout with title line, subline metadata, and aria-describedby', () => {
    const row = createTabRow({
      tab: makeTab({ id: 42, url: 'https://github.com/org/repo', pinned: true, audible: true }),
      duplicateCount: 3,
      windowLabel: 'Window 2',
      agePill: { label: '14d', title: '14 days old' },
      onSwitch: vi.fn(),
      onClose: vi.fn(),
    }) as unknown as FakeNode;

    const mainBtn = findAll(row, (n) => hasClass(n, 'tab-row__main'))[0]!;
    const titleLine = findAll(row, (n) => hasClass(n, 'tab-row__title-line'))[0];
    const subline = findAll(row, (n) => hasClass(n, 'tab-row__subline'))[0];
    const meta = findAll(row, (n) => hasClass(n, 'tab-row__meta'))[0]!;
    const urlEl = findAll(row, (n) => hasClass(n, 'tab-row__url'))[0];

    expect(titleLine).toBeDefined();
    expect(subline).toBeDefined();
    expect(urlEl).toBeDefined();
    expect(meta.id).toBe('tab-row-meta-42');
    expect(mainBtn.getAttribute('aria-describedby')).toBe('tab-row-meta-42');

    const metaTexts = findAll(meta, (n) => hasClass(n, 'tab-row__meta-item')).map(
      (n) =>
        n.textContent || n.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('')
    );
    expect(metaTexts).toEqual(['Pinned', 'Audio', '×3', '14d', 'Window 2']);
  });

  it('keeps subline metadata visible even when hideUrl is true', () => {
    const row = createTabRow({
      tab: makeTab({ id: 7, url: 'https://example.com/', discarded: true }),
      isKeeper: true,
      hideUrl: true,
      hideFavicon: true,
      onSwitch: vi.fn(),
      onClose: vi.fn(),
    }) as unknown as FakeNode;

    expect(hasClass(row, 'tab-row--compact')).toBe(false);
    expect(findAll(row, (n) => hasClass(n, 'tab-row__url'))).toHaveLength(0);
    expect(findAll(row, (n) => hasClass(n, 'tab-row__subline'))).toHaveLength(1);
    expect(findAll(row, (n) => hasClass(n, 'tab-row__meta-item--sleeping'))).toHaveLength(1);
  });

  it('renders sleeping and frozen corner status badges on favicon wraps', () => {
    const normal = createFavicon(makeTab({ id: 1, url: 'https://a.com/' })) as unknown as FakeNode;
    expect(findAll(normal, (n) => hasClass(n, 'tab-row__status-badge'))).toHaveLength(0);

    const sleeping = createFavicon(
      makeTab({ id: 2, url: 'https://a.com/', discarded: true })
    ) as unknown as FakeNode;
    expect(findAll(sleeping, (n) => hasClass(n, 'tab-row__status-badge--sleeping'))).toHaveLength(
      1
    );

    const frozen = createFavicon(
      makeTab({ id: 3, url: 'https://a.com/', frozen: true })
    ) as unknown as FakeNode;
    expect(findAll(frozen, (n) => hasClass(n, 'tab-row__status-badge--frozen'))).toHaveLength(1);
  });

  it('gates sleep hover action by isTabDiscardable and wires copy/sleep/close callbacks', () => {
    const onDiscard = vi.fn();
    const onCopyUrl = vi.fn();
    const onClose = vi.fn();
    const discardable = makeTab({ id: 10, url: 'https://example.com/page' });

    const row = createTabRow({
      tab: discardable,
      onSwitch: vi.fn(),
      onClose,
      onDiscard,
      onCopyUrl,
    }) as unknown as FakeNode;

    const sleepBtn = findAll(row, (n) => hasClass(n, 'tab-row__action-sleep'))[0];
    const copyBtn = findAll(row, (n) => hasClass(n, 'tab-row__action-copy'))[0];
    const closeBtn = findAll(row, (n) => hasClass(n, 'tab-row__action-close'))[0];

    expect(sleepBtn).toBeDefined();
    expect(copyBtn).toBeDefined();
    expect(closeBtn).toBeDefined();

    sleepBtn!.click();
    copyBtn!.click();
    closeBtn!.click();
    expect(onDiscard).toHaveBeenCalledWith(discardable);
    expect(onCopyUrl).toHaveBeenCalledWith(discardable);
    expect(onClose).toHaveBeenCalledWith(discardable);

    // Active and already discarded tabs omit Sleep action
    for (const tab of [
      makeTab({ id: 11, url: 'https://example.com/', active: true }),
      makeTab({ id: 12, url: 'https://example.com/', discarded: true }),
    ]) {
      const r = createTabRow({
        tab,
        onSwitch: vi.fn(),
        onClose: vi.fn(),
        onDiscard,
        onCopyUrl,
      }) as unknown as FakeNode;
      expect(findAll(r, (n) => hasClass(n, 'tab-row__action-sleep'))).toHaveLength(0);
      expect(findAll(r, (n) => hasClass(n, 'tab-row__action-copy'))).toHaveLength(1);
    }
  });
});
