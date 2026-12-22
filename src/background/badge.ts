import { countTotalExtras, findDuplicateGroups } from '../shared/dedup';
import { countLabelPl } from '../shared/pluralize';
import { loadSettings } from '../shared/settings';
import { getFocusedWindowId, queryTabSnapshots } from './snapshots';

export const SESSION_FLASH_KEY = 'tabecho_badge_flash';
export const BADGE_RESET_ALARM = 'tabecho-reset-badge';

export const BADGE_COLOR_ALERT = '#ff3b30';
export const BADGE_COLOR_NORMAL = '#007aff';
export const BADGE_COLOR_SUCCESS = '#34c759';
export const BADGE_COLOR_MUTED = '#8e8e93';

let badgeRefreshTimer: ReturnType<typeof setTimeout> | undefined;
let badgeInFlight: Promise<void> | null = null;
let pendingRefresh = false;
let pendingForce = false;

async function isFlashActive(): Promise<boolean> {
  try {
    const data = await chrome.storage.session.get(SESSION_FLASH_KEY);
    const expiresAt = typeof data[SESSION_FLASH_KEY] === 'number' ? data[SESSION_FLASH_KEY] : 0;
    return expiresAt > Date.now();
  } catch {
    return false;
  }
}

async function runBadgeRefresh(force: boolean): Promise<void> {
  try {
    if (!force && (await isFlashActive())) return;

    const settings = await loadSettings();
    const currentWindowId = await getFocusedWindowId();
    const allTabs = await queryTabSnapshots({});
    const groups = findDuplicateGroups(allTabs, settings, currentWindowId);
    const extraCount = countTotalExtras(groups);

    if (extraCount === 0) {
      await chrome.action.setBadgeText({ text: '' });
      await chrome.action.setTitle({ title: 'TabEcho — brak duplikatów' });
      return;
    }

    const activeTab = allTabs.find(
      (tab) => tab.active && (currentWindowId === undefined || tab.windowId === currentWindowId)
    );
    const activeHasDuplicate =
      activeTab !== undefined &&
      groups.some((group) => group.tabs.some((tab) => tab.id === activeTab.id));

    await chrome.action.setBadgeText({
      text: extraCount > 99 ? '99+' : String(extraCount),
    });
    await chrome.action.setBadgeBackgroundColor({
      color: activeHasDuplicate ? BADGE_COLOR_ALERT : BADGE_COLOR_NORMAL,
    });
    await chrome.action.setTitle({
      title: activeHasDuplicate
        ? `TabEcho — bieżąca karta ma duplikat (${countLabelPl(extraCount, [
            'nadmiarowa',
            'nadmiarowe',
            'nadmiarowych',
          ])})`
        : `TabEcho — wykryto ${countLabelPl(extraCount, ['duplikat', 'duplikaty', 'duplikatów'])}`,
    });
  } catch (err) {
    console.warn('[TabEcho] refreshBadge error:', err);
  }
}

export function refreshBadge(force = false): Promise<void> {
  if (badgeRefreshTimer !== undefined) {
    clearTimeout(badgeRefreshTimer);
    badgeRefreshTimer = undefined;
  }

  if (badgeInFlight) {
    pendingRefresh = true;
    pendingForce = pendingForce || force;
    return badgeInFlight;
  }

  badgeInFlight = (async () => {
    let nextForce = force;
    try {
      while (true) {
        await runBadgeRefresh(nextForce);
        if (!pendingRefresh) break;
        nextForce = pendingForce;
        pendingRefresh = false;
        pendingForce = false;
      }
    } finally {
      badgeInFlight = null;
      pendingRefresh = false;
      pendingForce = false;
    }
  })();

  return badgeInFlight;
}

export function scheduleBadgeRefresh(delayMs = 50): void {
  if (badgeRefreshTimer !== undefined) {
    clearTimeout(badgeRefreshTimer);
  }
  badgeRefreshTimer = setTimeout(() => {
    badgeRefreshTimer = undefined;
    void refreshBadge();
  }, delayMs);
}

export async function flashBadgeFeedback(
  text: string,
  title: string,
  color = BADGE_COLOR_SUCCESS
): Promise<void> {
  try {
    await chrome.storage.session.set({ [SESSION_FLASH_KEY]: Date.now() + 2500 });
    await chrome.action.setBadgeText({ text });
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setTitle({ title });
    if (chrome.alarms?.create) {
      await chrome.alarms.create(BADGE_RESET_ALARM, { when: Date.now() + 2500 });
    }
  } catch (err) {
    console.warn('[TabEcho] flashBadgeFeedback error:', err);
  }
}
