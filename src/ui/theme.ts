import type { ThemeMode } from '../shared/types';

export const THEME_STORAGE_KEY = 'tabecho_color_scheme';

function parseStoredTheme(raw: string | null): ThemeMode {
  if (raw === 'light' || raw === 'dark') return raw;
  return 'system';
}

export function getStoredTheme(): ThemeMode {
  try {
    return parseStoredTheme(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

export function applyTheme(theme: ThemeMode, persistLocal = true): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', theme === 'system' ? 'light dark' : theme);
  }

  if (!persistLocal) return;

  // Mirror into localStorage so theme-init.js can set color-scheme synchronously before CSS loads (avoids MV3 FOUC).
  try {
    if (theme === 'system') {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Ignore storage errors when site data is restricted
  }
}

export function getSystemScheme(): 'light' | 'dark' {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function subscribeSystemScheme(callback: (scheme: 'light' | 'dark') => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const listener = (event: MediaQueryListEvent) => {
    callback(event.matches ? 'dark' : 'light');
  };
  mq.addEventListener('change', listener);
  return () => mq.removeEventListener('change', listener);
}

export function subscribeExternalThemeChanges(callback: (theme: ThemeMode) => void): () => void {
  const listener = (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    callback(parseStoredTheme(event.newValue));
  };
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}
