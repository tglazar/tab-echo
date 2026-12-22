import { SPLIT_VIEW_ID_NONE, type TabSnapshot } from '../shared/types';

export function toTabSnapshot(tab: chrome.tabs.Tab): TabSnapshot | null {
  if (tab.id === undefined || tab.windowId === undefined) return null;
  const splitViewNone = globalThis.chrome?.tabs?.SPLIT_VIEW_ID_NONE ?? SPLIT_VIEW_ID_NONE;
  const splitViewId =
    typeof tab.splitViewId === 'number' &&
    Number.isFinite(tab.splitViewId) &&
    tab.splitViewId !== splitViewNone &&
    tab.splitViewId >= 0
      ? tab.splitViewId
      : undefined;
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
    discarded: Boolean(tab.discarded),
    frozen: Boolean(tab.frozen),
    incognito: Boolean(tab.incognito),
    groupId: tab.groupId ?? chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1,
    ...(splitViewId !== undefined ? { splitViewId } : {}),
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
