import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  SESSION_WINDOW_NAMES_KEY,
  getWindowName,
  getWindowNames,
  removeWindowName,
  setWindowName,
} from '../src/background/window-names';
import { buildWindowLabelMap } from '../src/shared/dedup';
import { setLocale } from '../src/shared/i18n';
import {
  MAX_STORED_WINDOW_NAMES,
  MAX_WINDOW_NAME_LEN,
  POPUP_CACHE_KEY,
  WINDOW_ID_NONE,
  type TabSnapshot,
} from '../src/shared/types';
import {
  buildWindowNameMap,
  normalizeStoredWindowNames,
  normalizeWindowName,
} from '../src/shared/window-names';

function makeTab(id: number, windowId: number): TabSnapshot {
  return {
    id,
    windowId,
    index: id,
    url: `https://example${id}.com/`,
    title: `Tab ${id}`,
    active: false,
    pinned: false,
    audible: false,
    groupId: -1,
  };
}

describe('shared window name helpers', () => {
  it('normalizes whitespace, strips control chars, and caps at MAX_WINDOW_NAME_LEN', () => {
    expect(normalizeWindowName(null)).toBe('');
    expect(normalizeWindowName(123)).toBe('');
    expect(normalizeWindowName('   \t\n  ')).toBe('');
    expect(normalizeWindowName('  Work\n\t Research   Tabs  ')).toBe('Work Research Tabs');
    expect(normalizeWindowName('A'.repeat(MAX_WINDOW_NAME_LEN + 20)).length).toBe(
      MAX_WINDOW_NAME_LEN
    );
  });

  it('normalizes, deduplicates, sorts newest first, and caps stored records', () => {
    const raw = [
      { windowId: WINDOW_ID_NONE, name: 'Invalid', incognito: false, updatedAt: 10 },
      { windowId: -5, name: 'Negative', incognito: false, updatedAt: 10 },
      { windowId: 1.5, name: 'Float', incognito: false, updatedAt: 10 },
      { windowId: 2, name: '   ', incognito: false, updatedAt: 10 },
      { windowId: 3, name: 'Older', incognito: false, updatedAt: 100 },
      { windowId: 3, name: 'Newer', incognito: false, updatedAt: 500 },
      { windowId: 4, name: 'Private', incognito: true, updatedAt: 300 },
    ];

    const normalized = normalizeStoredWindowNames(raw);
    expect(normalized).toEqual([
      { windowId: 3, name: 'Newer', incognito: false, updatedAt: 500 },
      { windowId: 4, name: 'Private', incognito: true, updatedAt: 300 },
    ]);

    expect(buildWindowNameMap(normalized, false)).toEqual({ 3: 'Newer' });
    expect(buildWindowNameMap(normalized, true)).toEqual({ 4: 'Private' });
    expect(buildWindowNameMap(normalized, false, new Set([99]))).toEqual({});

    const overflowing = Array.from({ length: MAX_STORED_WINDOW_NAMES + 10 }, (_, idx) => ({
      windowId: idx + 1,
      name: `Win ${idx + 1}`,
      incognito: false,
      updatedAt: idx + 1,
    }));
    const capped = normalizeStoredWindowNames(overflowing);
    expect(capped.length).toBe(MAX_STORED_WINDOW_NAMES);
    expect(capped[0]?.windowId).toBe(MAX_STORED_WINDOW_NAMES + 10);
  });

  it('overrides default labels in buildWindowLabelMap while keeping numbering for unnamed windows', () => {
    setLocale('en');
    const tabs = [makeTab(1, 10), makeTab(2, 20), makeTab(3, 30)];
    const labels = buildWindowLabelMap(tabs, 10, 'en', { 10: 'Main Work', 30: 'Docs' });
    expect(labels.get(10)).toBe('Main Work');
    expect(labels.get(20)).toBe('Window 2');
    expect(labels.get(30)).toBe('Docs');
  });
});

describe('background window name storage', () => {
  let sessionStore: Record<string, unknown>;
  let localStore: Record<string, unknown>;
  let windowsById: Map<number, { id: number; incognito: boolean }>;
  let localRemoveMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    sessionStore = {};
    localStore = { [POPUP_CACHE_KEY]: { stale: true } };
    windowsById = new Map([
      [1, { id: 1, incognito: false }],
      [2, { id: 2, incognito: true }],
    ]);
    localRemoveMock = vi.fn(async (key: string | string[]) => {
      const keys = Array.isArray(key) ? key : [key];
      for (const k of keys) delete localStore[k];
    });

    vi.stubGlobal('chrome', {
      storage: {
        session: {
          get: vi.fn(async (key: string) => ({ [key]: sessionStore[key] })),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(sessionStore, items);
          }),
        },
        local: {
          remove: localRemoveMock,
        },
      },
      windows: {
        WINDOW_ID_NONE: -1,
        get: vi.fn(async (windowId: number) => {
          const win = windowsById.get(windowId);
          if (!win) throw new Error('Window not found');
          return win;
        }),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sets, updates, isolates incognito, clears, and invalidates popup cache', async () => {
    expect(await setWindowName(1, '  Project   Alpha  ')).toEqual({
      windowId: 1,
      name: 'Project Alpha',
    });
    expect(localRemoveMock).toHaveBeenCalledWith(POPUP_CACHE_KEY);
    expect(localStore[POPUP_CACHE_KEY]).toBeUndefined();

    expect(await setWindowName(2, 'Secret Research')).toEqual({
      windowId: 2,
      name: 'Secret Research',
    });

    // Strict profile isolation
    expect(await getWindowNames(false)).toEqual({ 1: 'Project Alpha' });
    expect(await getWindowNames(true)).toEqual({ 2: 'Secret Research' });
    expect(await getWindowName(1, false)).toBe('Project Alpha');
    expect(await getWindowName(1, true)).toBeUndefined();
    expect(await getWindowName(2, false)).toBeUndefined();

    // Update existing normal window name
    expect(await setWindowName(1, 'Project Beta')).toEqual({
      windowId: 1,
      name: 'Project Beta',
    });
    expect(await getWindowName(1, false)).toBe('Project Beta');

    // Clear with empty/whitespace string
    expect(await setWindowName(1, '   ')).toEqual({ windowId: 1, name: null });
    expect(await getWindowName(1, false)).toBeUndefined();
    expect(await getWindowName(2, true)).toBe('Secret Research');
  });

  it('fails closed when window lookup fails on non-empty set and cleans up on removeWindowName', async () => {
    expect(await setWindowName(999, 'Ghost Window')).toEqual({ windowId: 999, name: null });
    expect(sessionStore[SESSION_WINDOW_NAMES_KEY]).toBeUndefined();

    expect(await setWindowName(1, 'Temporary')).toEqual({ windowId: 1, name: 'Temporary' });
    await removeWindowName(1);
    expect(await getWindowName(1, false)).toBeUndefined();
  });
});
