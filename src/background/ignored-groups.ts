import {
  MAX_IGNORED_GROUPS,
  SESSION_IGNORED_GROUPS_KEY,
  type IgnoredDuplicateGroupRecord,
} from '../shared/types';
import { isPlainObject } from '../shared/utils';

export { MAX_IGNORED_GROUPS, SESSION_IGNORED_GROUPS_KEY };

let ignoredGroupsQueue: Promise<void> = Promise.resolve();

function withIgnoredGroupsLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = ignoredGroupsQueue.then(fn, fn);
  ignoredGroupsQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export function normalizeIgnoredGroups(raw: unknown): IgnoredDuplicateGroupRecord[] {
  if (!Array.isArray(raw)) return [];
  const records: IgnoredDuplicateGroupRecord[] = [];

  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const key = typeof item.key === 'string' ? item.key.trim() : '';
    const displayUrl = typeof item.displayUrl === 'string' ? item.displayUrl.trim() : '';
    if (
      !key ||
      !displayUrl ||
      typeof item.hostname !== 'string' ||
      typeof item.createdAt !== 'number' ||
      !Number.isFinite(item.createdAt)
    ) {
      continue;
    }

    const record: IgnoredDuplicateGroupRecord = {
      key,
      displayUrl,
      hostname: item.hostname,
      createdAt: item.createdAt,
    };
    if (item.incognito === true) {
      record.incognito = true;
    }
    records.push(record);
  }

  return records;
}

export async function getIgnoredGroups(
  includeIncognito = false
): Promise<IgnoredDuplicateGroupRecord[]> {
  try {
    const data = await chrome.storage.session.get(SESSION_IGNORED_GROUPS_KEY);
    const normalized = normalizeIgnoredGroups(data[SESSION_IGNORED_GROUPS_KEY]);
    return normalized.filter((rec) => includeIncognito || rec.incognito !== true).reverse();
  } catch {
    return [];
  }
}

export async function getIgnoredGroupKeys(includeIncognito = false): Promise<Set<string>> {
  const groups = await getIgnoredGroups(includeIncognito);
  return new Set(groups.map((rec) => rec.key));
}

export async function ignoreDuplicateGroup(input: {
  key: string;
  displayUrl: string;
  hostname: string;
  incognito?: boolean;
}): Promise<IgnoredDuplicateGroupRecord | null> {
  const key = input.key.trim();
  const displayUrl = input.displayUrl.trim();
  if (!key || !displayUrl) return null;

  const record: IgnoredDuplicateGroupRecord = {
    key,
    displayUrl,
    hostname: input.hostname,
    createdAt: Date.now(),
  };
  if (input.incognito === true) {
    record.incognito = true;
  }

  return withIgnoredGroupsLock(async () => {
    try {
      const data = await chrome.storage.session.get(SESSION_IGNORED_GROUPS_KEY);
      const existing = normalizeIgnoredGroups(data[SESSION_IGNORED_GROUPS_KEY]);
      // Deduplicate by (key, incognito) so Incognito and normal entries never clobber each other.
      const filtered = existing.filter(
        (rec) => !(rec.key === record.key && Boolean(rec.incognito) === Boolean(record.incognito))
      );
      const next = [...filtered, record].slice(-MAX_IGNORED_GROUPS);
      await chrome.storage.session.set({ [SESSION_IGNORED_GROUPS_KEY]: next });
      return record;
    } catch (err) {
      console.warn('[TabEcho] ignoreDuplicateGroup error:', err);
      return null;
    }
  });
}

export async function unignoreDuplicateGroup(
  groupKey: string,
  includeIncognito = false
): Promise<boolean> {
  const trimmedKey = groupKey.trim();
  if (!trimmedKey) return false;

  return withIgnoredGroupsLock(async () => {
    try {
      const data = await chrome.storage.session.get(SESSION_IGNORED_GROUPS_KEY);
      const existing = normalizeIgnoredGroups(data[SESSION_IGNORED_GROUPS_KEY]);
      const next = existing.filter(
        (rec) => !(rec.key === trimmedKey && (includeIncognito || rec.incognito !== true))
      );
      if (next.length === existing.length) return false;
      await chrome.storage.session.set({ [SESSION_IGNORED_GROUPS_KEY]: next });
      return true;
    } catch (err) {
      console.warn('[TabEcho] unignoreDuplicateGroup error:', err);
      return false;
    }
  });
}

export async function clearIgnoredGroups(includeIncognito = false): Promise<number> {
  return withIgnoredGroupsLock(async () => {
    try {
      const data = await chrome.storage.session.get(SESSION_IGNORED_GROUPS_KEY);
      const existing = normalizeIgnoredGroups(data[SESSION_IGNORED_GROUPS_KEY]);
      if (existing.length === 0) return 0;

      if (includeIncognito) {
        await chrome.storage.session.set({ [SESSION_IGNORED_GROUPS_KEY]: [] });
        return existing.length;
      }

      const remaining = existing.filter((rec) => rec.incognito === true);
      const removedCount = existing.length - remaining.length;
      if (removedCount > 0) {
        await chrome.storage.session.set({ [SESSION_IGNORED_GROUPS_KEY]: remaining });
      }
      return removedCount;
    } catch (err) {
      console.warn('[TabEcho] clearIgnoredGroups error:', err);
      return 0;
    }
  });
}
