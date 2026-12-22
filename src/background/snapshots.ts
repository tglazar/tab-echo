import type { TabSnapshot } from '../shared/types';

export function toTabSnapshot(tab: chrome.tabs.Tab): TabSnapshot | null {
  if (tab.id === undefined || tab.windowId === undefined) return null;
  return {
    id: tab.id,
    windowId: tab.windowId,
    index: tab.index ?? 0,
    url: tab.url || tab.pendingUrl || '',
    title: tab.title ?? '',
    favIconUrl: tab.favIconUrl,
    active: Boolean(tab.active),
    pinned: Boolean(tab.pinned),
    audible: Boolean(tab.audible),
    incognito: Boolean(tab.incognito),
    groupId: tab.groupId ?? chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1,
    lastAccessed: tab.lastAccessed,
  };
}

export async function queryTabSnapshots(query: chrome.tabs.QueryInfo = {}): Promise<TabSnapshot[]> {
  const tabs = await chrome.tabs.query(query);
  const snapshots: TabSnapshot[] = [];
  for (const tab of tabs) {
    const snap = toTabSnapshot(tab);
    if (snap) snapshots.push(snap);
  }
  return snapshots;
}

export async function getFocusedWindowId(): Promise<number | undefined> {
  try {
    const win = await chrome.windows.getLastFocused({
      populate: false,
      windowTypes: ['normal'],
    });
    return win.id;
  } catch {
    try {
      const win = await chrome.windows.getLastFocused({ populate: false });
      return win.id;
    } catch {
      return undefined;
    }
  }
}
