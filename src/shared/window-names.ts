import { MAX_STORED_WINDOW_NAMES, MAX_WINDOW_NAME_LEN, WINDOW_ID_NONE } from './types';
import { isPlainObject } from './utils';

export interface StoredWindowNameRecord {
  windowId: number;
  name: string;
  incognito: boolean;
  updatedAt: number;
}

export function normalizeWindowName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_WINDOW_NAME_LEN);
}

export function normalizeStoredWindowNames(raw: unknown): StoredWindowNameRecord[] {
  if (!Array.isArray(raw)) return [];

  const valid: StoredWindowNameRecord[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const windowId = item.windowId;
    if (
      typeof windowId !== 'number' ||
      !Number.isInteger(windowId) ||
      windowId < 0 ||
      windowId === WINDOW_ID_NONE
    ) {
      continue;
    }

    const name = normalizeWindowName(item.name);
    if (!name) continue;

    const updatedAt =
      typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) ? item.updatedAt : 0;

    valid.push({
      windowId,
      name,
      incognito: Boolean(item.incognito),
      updatedAt,
    });
  }

  valid.sort((a, b) => b.updatedAt - a.updatedAt);

  const seen = new Set<number>();
  const deduped: StoredWindowNameRecord[] = [];
  for (const record of valid) {
    if (seen.has(record.windowId)) continue;
    seen.add(record.windowId);
    deduped.push(record);
    if (deduped.length >= MAX_STORED_WINDOW_NAMES) break;
  }

  return deduped;
}

export function buildWindowNameMap(
  records: readonly StoredWindowNameRecord[],
  includeIncognito: boolean,
  allowedWindowIds?: ReadonlySet<number>
): Record<number, string> {
  const map: Record<number, string> = {};
  for (const entry of records) {
    if (Boolean(entry.incognito) !== includeIncognito) continue;
    if (allowedWindowIds && !allowedWindowIds.has(entry.windowId)) continue;
    map[entry.windowId] = entry.name;
  }
  return map;
}
