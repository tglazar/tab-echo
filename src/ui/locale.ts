import { resolveLocale, setLocale, type ResolvedLocale } from '../shared/i18n';
import type { LanguageMode } from '../shared/types';

export const LANGUAGE_STORAGE_KEY = 'tabecho_language';

export function parseStoredLanguage(raw: string | null): LanguageMode {
  if (raw === 'en' || raw === 'pl') return raw;
  return 'system';
}

export function applyLanguage(mode: LanguageMode, persistLocal = true): ResolvedLocale {
  const resolved = resolveLocale(mode);
  setLocale(resolved);

  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = resolved;
  }

  if (persistLocal) {
    try {
      if (mode === 'system') {
        localStorage.removeItem(LANGUAGE_STORAGE_KEY);
      } else {
        localStorage.setItem(LANGUAGE_STORAGE_KEY, mode);
      }
    } catch {
      // Ignore storage errors when site data is restricted
    }
  }

  return resolved;
}

export function initLanguageFromLocalStorage(): ResolvedLocale {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(LANGUAGE_STORAGE_KEY);
  } catch {
    raw = null;
  }
  return applyLanguage(parseStoredLanguage(raw), false);
}

export function subscribeExternalLanguageChanges(
  callback: (mode: LanguageMode) => void
): () => void {
  const listener = (event: StorageEvent) => {
    if (event.key !== LANGUAGE_STORAGE_KEY) return;
    callback(parseStoredLanguage(event.newValue));
  };
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}
