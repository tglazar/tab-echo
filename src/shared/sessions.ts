import {
  MAX_SAVED_SESSIONS,
  MAX_SESSION_TITLE_LEN,
  MAX_TABS_PER_SESSION,
  type SavedSession,
  type SavedSessionTab,
} from './types';
import { extractHostname, isGroupableHttpUrl, isSavableTabUrl } from './url-normalizer';
import { isPlainObject } from './utils';

export function normalizeSessionTitle(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, MAX_SESSION_TITLE_LEN);
}

export function suggestSessionTitle(
  tabs: readonly { url: string; title?: string }[],
  fallback: string
): string {
  if (tabs.length === 1) {
    const single = tabs[0]!;
    const trimmed = single.title?.trim().replace(/\s+/g, ' ');
    if (trimmed) return trimmed.slice(0, 48);
    const host = extractHostname(single.url);
    return host || fallback;
  }

  const httpHosts: string[] = [];
  const seenHttp = new Set<string>();
  const otherHosts: string[] = [];
  const seenOther = new Set<string>();

  for (const tab of tabs) {
    const host = extractHostname(tab.url);
    if (!host) continue;
    if (isGroupableHttpUrl(tab.url)) {
      if (!seenHttp.has(host)) {
        seenHttp.add(host);
        httpHosts.push(host);
      }
    } else if (!seenOther.has(host)) {
      seenOther.add(host);
      otherHosts.push(host);
    }
  }

  const hosts = httpHosts.length > 0 ? httpHosts : otherHosts;
  if (hosts.length === 1) return hosts[0]!;
  if (hosts.length > 1) return `${hosts[0]!} + ${hosts.length - 1}`;
  return fallback;
}

export function normalizeSavedSessions(raw: unknown): SavedSession[] {
  if (!Array.isArray(raw)) return [];
  const sessions: SavedSession[] = [];
  const seenSessionIds = new Set<string>();

  for (const item of raw) {
    if (
      !isPlainObject(item) ||
      typeof item.id !== 'string' ||
      !item.id ||
      seenSessionIds.has(item.id) ||
      typeof item.title !== 'string' ||
      typeof item.createdAt !== 'number' ||
      !Number.isFinite(item.createdAt) ||
      !Array.isArray(item.tabs)
    ) {
      continue;
    }

    const title = normalizeSessionTitle(item.title);
    if (!title) continue;

    const tabs: SavedSessionTab[] = [];
    const seenTabIds = new Set<string>();
    for (let i = 0; i < item.tabs.length && tabs.length < MAX_TABS_PER_SESSION; i += 1) {
      const rec = item.tabs[i];
      if (!isPlainObject(rec) || typeof rec.url !== 'string') continue;
      const url = rec.url.trim();
      if (!isSavableTabUrl(url)) continue;

      let id = typeof rec.id === 'string' && rec.id ? rec.id : `${item.id}:${i}`;
      if (seenTabIds.has(id)) {
        id = `${item.id}:${i}`;
        if (seenTabIds.has(id)) continue;
      }
      seenTabIds.add(id);

      const savedTab: SavedSessionTab = {
        id,
        url,
        pinned: Boolean(rec.pinned),
      };
      if (typeof rec.title === 'string' && rec.title.trim()) {
        savedTab.title = rec.title.trim();
      }
      tabs.push(savedTab);
    }

    if (tabs.length === 0) continue;

    const updatedAt =
      typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
        ? item.updatedAt
        : item.createdAt;

    seenSessionIds.add(item.id);
    sessions.push({
      id: item.id,
      title,
      createdAt: item.createdAt,
      updatedAt,
      tabs,
    });
  }

  return sessions.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_SAVED_SESSIONS);
}
