import {
  MAX_STORED_WINDOW_NAMES,
  SESSION_WINDOW_NAMES_KEY,
  WINDOW_ID_NONE,
  type SetWindowNameResult,
} from '../shared/types';
import {
  buildWindowNameMap,
  normalizeStoredWindowNames,
  normalizeWindowName,
} from '../shared/window-names';
import { invalidatePopupCache } from './cache';

export { SESSION_WINDOW_NAMES_KEY };

let windowNamesQueue: Promise<void> = Promise.resolve();

function withWindowNamesLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = windowNamesQueue.then(fn, fn);
  windowNamesQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export async function getWindowNames(
  includeIncognito: boolean,
  allowedWindowIds?: ReadonlySet<number>
): Promise<Record<number, string>> {
  if (!chrome.storage?.session?.get) return {};
  try {
    const data = await chrome.storage.session.get(SESSION_WINDOW_NAMES_KEY);
    const records = normalizeStoredWindowNames(data[SESSION_WINDOW_NAMES_KEY]);
    return buildWindowNameMap(records, includeIncognito, allowedWindowIds);
  } catch {
    return {};
  }
}

export async function getWindowName(
  windowId: number,
  includeIncognito: boolean
): Promise<string | undefined> {
  if (!Number.isInteger(windowId) || windowId < 0 || windowId === WINDOW_ID_NONE) {
    return undefined;
  }
  const map = await getWindowNames(includeIncognito, new Set([windowId]));
  return map[windowId];
}

export async function setWindowName(
  windowId: number,
  rawName: string,
  options?: { incognito?: boolean }
): Promise<SetWindowNameResult> {
  if (!Number.isInteger(windowId) || windowId < 0 || windowId === WINDOW_ID_NONE) {
    return { windowId, name: null };
  }

  const name = normalizeWindowName(rawName);
  let incognito = false;

  if (name) {
    if (options?.incognito !== undefined) {
      incognito = Boolean(options.incognito);
    } else if (chrome.windows?.get) {
      try {
        const win = await chrome.windows.get(windowId);
        if (!win) {
          return { windowId, name: null };
        }
        incognito = Boolean(win.incognito);
      } catch {
        // Fail-closed: do not persist orphan window names when lookup fails.
        return { windowId, name: null };
      }
    } else {
      return { windowId, name: null };
    }
  }

  if (!chrome.storage?.session?.get || !chrome.storage?.session?.set) {
    return { windowId, name: null };
  }

  await withWindowNamesLock(async () => {
    const data = await chrome.storage.session.get(SESSION_WINDOW_NAMES_KEY);
    const existing = normalizeStoredWindowNames(data[SESSION_WINDOW_NAMES_KEY]);
    const filtered = existing.filter((entry) => entry.windowId !== windowId);
    const next = name
      ? [{ windowId, name, incognito, updatedAt: Date.now() }, ...filtered].slice(
          0,
          MAX_STORED_WINDOW_NAMES
        )
      : filtered;
    await chrome.storage.session.set({ [SESSION_WINDOW_NAMES_KEY]: next });
  });

  await invalidatePopupCache();
  return { windowId, name: name || null };
}

export async function removeWindowName(windowId: number): Promise<void> {
  if (!Number.isInteger(windowId) || windowId < 0 || windowId === WINDOW_ID_NONE) {
    return;
  }
  if (!chrome.storage?.session?.get || !chrome.storage?.session?.set) {
    return;
  }

  await withWindowNamesLock(async () => {
    try {
      const data = await chrome.storage.session.get(SESSION_WINDOW_NAMES_KEY);
      const existing = normalizeStoredWindowNames(data[SESSION_WINDOW_NAMES_KEY]);
      const next = existing.filter((entry) => entry.windowId !== windowId);
      if (next.length === existing.length) return;
      await chrome.storage.session.set({ [SESSION_WINDOW_NAMES_KEY]: next });
    } catch {
      // Ignore cleanup errors during window teardown
    }
  });
}
