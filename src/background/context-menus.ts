import { resolveLocale, t } from '../shared/i18n';
import { loadSettings } from '../shared/settings';
import type { TabEchoSettings } from '../shared/types';

export const MENU_OPEN_SIDE_PANEL = 'tabecho-open-side-panel';
export const MENU_CLOSE_CURRENT = 'tabecho-close-current';
export const MENU_CLOSE_ALL = 'tabecho-close-all';
export const MENU_HIGHLIGHT_CURRENT = 'tabecho-highlight-current';
export const MENU_GROUP_DOMAIN = 'tabecho-group-domain';

export async function registerContextMenus(settings?: TabEchoSettings): Promise<void> {
  const currentSettings = settings ?? (await loadSettings());
  const locale = resolveLocale(currentSettings.language);
  await chrome.contextMenus.removeAll();

  const items: chrome.contextMenus.CreateProperties[] = [
    {
      id: MENU_OPEN_SIDE_PANEL,
      title: t('menu.openSidePanel', undefined, locale),
      contexts: ['action', 'page'],
    },
    {
      id: MENU_CLOSE_CURRENT,
      title: t('menu.closeCurrent', undefined, locale),
      contexts: ['page', 'action'],
    },
    {
      id: MENU_HIGHLIGHT_CURRENT,
      title: t('menu.highlightCurrent', undefined, locale),
      contexts: ['page', 'action'],
    },
    {
      id: MENU_CLOSE_ALL,
      title: t('menu.closeAll', undefined, locale),
      contexts: ['page', 'action'],
    },
  ];

  if (currentSettings.domainGrouping.enabled) {
    items.push({
      id: MENU_GROUP_DOMAIN,
      title: t('menu.groupDomain', undefined, locale),
      contexts: ['page', 'action'],
    });
  }

  for (const item of items) {
    chrome.contextMenus.create(item, () => {
      if (chrome.runtime.lastError) return;
    });
  }
}
