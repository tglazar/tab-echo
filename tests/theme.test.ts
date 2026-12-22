import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  DENSITY_STORAGE_KEY,
  THEME_STORAGE_KEY,
  applyDensity,
  applyTheme,
  subscribeExternalDensityChanges,
} from '../src/ui/theme';

describe('theme and density helpers', () => {
  let store: Map<string, string>;
  let classes: Set<string>;
  let metaContent: string;
  let listeners: Map<string, Array<(event: StorageEvent) => void>>;

  beforeEach(() => {
    store = new Map();
    classes = new Set();
    metaContent = 'light dark';
    listeners = new Map();

    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    });

    vi.stubGlobal('document', {
      documentElement: {
        classList: {
          toggle: (cls: string, force?: boolean) => {
            if (force) classes.add(cls);
            else classes.delete(cls);
          },
        },
      },
      querySelector: (selector: string) => {
        if (selector === 'meta[name="color-scheme"]') {
          return {
            setAttribute: (_name: string, value: string) => {
              metaContent = value;
            },
          };
        }
        return null;
      },
    });

    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: (event: StorageEvent) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener: (type: string, fn: (event: StorageEvent) => void) => {
        const list = listeners.get(type) ?? [];
        listeners.set(
          type,
          list.filter((item) => item !== fn)
        );
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('applies and persists theme mode while respecting persistLocal=false', () => {
    applyTheme('dark');
    expect(metaContent).toBe('dark');
    expect(store.get(THEME_STORAGE_KEY)).toBe('dark');

    applyTheme('light', false);
    expect(metaContent).toBe('light');
    expect(store.get(THEME_STORAGE_KEY)).toBe('dark');

    applyTheme('system');
    expect(metaContent).toBe('light dark');
    expect(store.has(THEME_STORAGE_KEY)).toBe(false);
  });

  it('applies and persists compact density mode and notifies external listeners', () => {
    applyDensity('compact');
    expect(classes.has('density-compact')).toBe(true);
    expect(store.get(DENSITY_STORAGE_KEY)).toBe('compact');

    applyDensity('comfortable', false);
    expect(classes.has('density-compact')).toBe(false);
    expect(store.get(DENSITY_STORAGE_KEY)).toBe('compact');

    const received: string[] = [];
    const unsubscribe = subscribeExternalDensityChanges((mode) => received.push(mode));
    for (const fn of listeners.get('storage') ?? []) {
      fn({ key: DENSITY_STORAGE_KEY, newValue: 'compact' } as StorageEvent);
      fn({ key: THEME_STORAGE_KEY, newValue: 'dark' } as StorageEvent);
      fn({ key: DENSITY_STORAGE_KEY, newValue: null } as StorageEvent);
    }
    expect(received).toEqual(['compact', 'comfortable']);

    unsubscribe();
    expect(listeners.get('storage')).toHaveLength(0);
  });
});
