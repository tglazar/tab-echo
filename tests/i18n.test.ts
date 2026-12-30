import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  detectSystemLocale,
  getDensityModeLabel,
  getKeepStrategyLabel,
  getLanguageModeLabel,
  getLocale,
  getOpenSurfaceLabel,
  getScopeLabel,
  getThemeModeLabel,
  resolveLocale,
  setLocale,
  t,
  tCount,
  type MessageKey,
  type PluralKey,
} from '../src/shared/i18n';
import { EN_MESSAGES, EN_PLURALS } from '../src/shared/i18n/en';
import { PL_MESSAGES, PL_PLURALS } from '../src/shared/i18n/pl';
import {
  LANGUAGE_STORAGE_KEY,
  applyLanguage,
  initLanguageFromLocalStorage,
  subscribeExternalLanguageChanges,
} from '../src/ui/locale';

function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{([a-zA-Z0-9_]+)\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

describe('i18n dictionaries', () => {
  it('maintains exact key parity and placeholder parity between EN and PL', () => {
    const enKeys = Object.keys(EN_MESSAGES).sort();
    const plKeys = Object.keys(PL_MESSAGES).sort();
    expect(plKeys).toEqual(enKeys);

    for (const key of enKeys as MessageKey[]) {
      expect(EN_MESSAGES[key].length).toBeGreaterThan(0);
      expect(PL_MESSAGES[key].length).toBeGreaterThan(0);
      expect(extractPlaceholders(PL_MESSAGES[key])).toEqual(extractPlaceholders(EN_MESSAGES[key]));
    }

    const enPluralKeys = Object.keys(EN_PLURALS).sort();
    const plPluralKeys = Object.keys(PL_PLURALS).sort();
    expect(plPluralKeys).toEqual(enPluralKeys);

    for (const key of enPluralKeys as PluralKey[]) {
      expect(EN_PLURALS[key]).toHaveLength(2);
      expect(PL_PLURALS[key]).toHaveLength(3);
    }
  });
});

describe('locale detection, interpolation, and pluralization', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setLocale('en');
  });

  it('detects system locale from chrome.i18n.getUILanguage and falls back to navigator.language', () => {
    vi.stubGlobal('chrome', { i18n: { getUILanguage: () => 'pl-PL' } });
    vi.stubGlobal('navigator', { language: 'en-US' });
    expect(detectSystemLocale()).toBe('pl');
    expect(resolveLocale('system')).toBe('pl');
    expect(resolveLocale('en')).toBe('en');

    vi.stubGlobal('chrome', { i18n: { getUILanguage: () => 'en-US' } });
    vi.stubGlobal('navigator', { language: 'pl-PL' });
    expect(detectSystemLocale()).toBe('en');
    expect(resolveLocale('pl')).toBe('pl');

    vi.stubGlobal('chrome', { i18n: { getUILanguage: () => 'de-DE' } });
    expect(detectSystemLocale()).toBe('en');

    vi.stubGlobal('chrome', undefined);
    vi.stubGlobal('navigator', { language: 'pl' });
    expect(detectSystemLocale()).toBe('pl');
  });

  it('interpolates parameters in a single pass without double substitution', () => {
    expect(t('popup.dupTabTitle', { groups: '{extras}', extras: 'REAL' }, 'en')).toBe(
      '{extras} (REAL)'
    );
    expect(t('popup.dupNoMatchDesc', { query: 'test' }, 'pl')).toContain('test');
  });

  it('pluralizes EN (2-form) and PL (3-form) accurately across edge counts', () => {
    expect(tCount(0, 'duplicate', 'en')).toBe('0 duplicates');
    expect(tCount(1, 'duplicate', 'en')).toBe('1 duplicate');
    expect(tCount(2, 'duplicate', 'en')).toBe('2 duplicates');

    expect(tCount(0, 'duplicate', 'pl')).toBe('0 duplikatów');
    expect(tCount(1, 'duplicate', 'pl')).toBe('1 duplikat');
    expect(tCount(2, 'duplicate', 'pl')).toBe('2 duplikaty');
    expect(tCount(4, 'duplicate', 'pl')).toBe('4 duplikaty');
    expect(tCount(5, 'duplicate', 'pl')).toBe('5 duplikatów');
    expect(tCount(12, 'duplicate', 'pl')).toBe('12 duplikatów');
    expect(tCount(21, 'duplicate', 'pl')).toBe('21 duplikatów');
    expect(tCount(22, 'duplicate', 'pl')).toBe('22 duplikaty');

    expect(tCount(1, 'window', 'en')).toBe('1 window');
    expect(tCount(2, 'window', 'en')).toBe('2 windows');
    expect(tCount(1, 'window', 'pl')).toBe('1 okno');
    expect(tCount(2, 'window', 'pl')).toBe('2 okna');
    expect(tCount(5, 'window', 'pl')).toBe('5 okien');

    expect(tCount(1, 'snapshot', 'en')).toBe('1 snapshot');
    expect(tCount(3, 'snapshot', 'en')).toBe('3 snapshots');
    expect(tCount(1, 'snapshot', 'pl')).toBe('1 snapshot');
    expect(tCount(3, 'snapshot', 'pl')).toBe('3 snapshoty');
    expect(tCount(5, 'snapshot', 'pl')).toBe('5 snapshotów');
    expect(tCount(1, 'snapshotAcc', 'pl')).toBe('1 snapshot');
    expect(tCount(2, 'snapshotAcc', 'pl')).toBe('2 snapshoty');
    expect(tCount(5, 'snapshotAcc', 'pl')).toBe('5 snapshotów');
    expect(t('toast.snapshotReinsertError', undefined, 'en')).toBe('Could not restore snapshot');
    expect(t('toast.snapshotReinsertError', undefined, 'pl')).toBe(
      'Nie udało się przywrócić snapshotu'
    );
  });

  it('provides localized label getters for all enum modes', () => {
    expect(getLanguageModeLabel('system', 'en')).toBe('System');
    expect(getLanguageModeLabel('system', 'pl')).toBe('Systemowy');
    expect(getLanguageModeLabel('en', 'pl')).toBe('English');
    expect(getLanguageModeLabel('pl', 'en')).toBe('Polski');
    expect(getThemeModeLabel('dark', 'en')).toBe('Dark');
    expect(getThemeModeLabel('dark', 'pl')).toBe('Ciemny');
    expect(getDensityModeLabel('compact', 'en')).toBe('Compact');
    expect(getDensityModeLabel('compact', 'pl')).toBe('Kompaktowa');
    expect(getOpenSurfaceLabel('sidepanel', 'en')).toBe('Side Panel');
    expect(getOpenSurfaceLabel('sidepanel', 'pl')).toBe('Panel boczny');
    expect(getScopeLabel('all-windows', 'en')).toBe('All windows');
    expect(getScopeLabel('all-windows', 'pl')).toBe('Wszystkie okna');
    expect(getKeepStrategyLabel('oldest', 'en')).toBe('Oldest (leftmost)');
    expect(getKeepStrategyLabel('oldest', 'pl')).toBe('Najstarsza (z lewej)');
    expect(getKeepStrategyLabel('last-accessed', 'en')).toBe('Most recently used');
    expect(getKeepStrategyLabel('last-accessed', 'pl')).toBe('Ostatnio używana');
  });
});

describe('ui locale persistence helpers', () => {
  let store: Map<string, string>;
  let docLang: string;
  let listeners: Map<string, Array<(event: StorageEvent) => void>>;

  beforeEach(() => {
    store = new Map();
    docLang = 'en';
    listeners = new Map();

    vi.stubGlobal('chrome', { i18n: { getUILanguage: () => 'pl-PL' } });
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
        get lang() {
          return docLang;
        },
        set lang(value: string) {
          docLang = value;
        },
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
    setLocale('en');
  });

  it('applies, persists, restores, and broadcasts language changes', () => {
    expect(applyLanguage('en')).toBe('en');
    expect(getLocale()).toBe('en');
    expect(docLang).toBe('en');
    expect(store.get(LANGUAGE_STORAGE_KEY)).toBe('en');

    expect(applyLanguage('pl', false)).toBe('pl');
    expect(getLocale()).toBe('pl');
    expect(docLang).toBe('pl');
    expect(store.get(LANGUAGE_STORAGE_KEY)).toBe('en');

    expect(initLanguageFromLocalStorage()).toBe('en');
    expect(docLang).toBe('en');

    expect(applyLanguage('system')).toBe('pl');
    expect(docLang).toBe('pl');
    expect(store.has(LANGUAGE_STORAGE_KEY)).toBe(false);

    const received: string[] = [];
    const unsubscribe = subscribeExternalLanguageChanges((mode) => received.push(mode));
    for (const fn of listeners.get('storage') ?? []) {
      fn({ key: LANGUAGE_STORAGE_KEY, newValue: 'en' } as StorageEvent);
      fn({ key: 'other', newValue: 'pl' } as StorageEvent);
      fn({ key: LANGUAGE_STORAGE_KEY, newValue: null } as StorageEvent);
    }
    expect(received).toEqual(['en', 'system']);

    unsubscribe();
    expect(listeners.get('storage')).toHaveLength(0);
  });
});
