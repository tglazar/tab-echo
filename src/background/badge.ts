import { countTotalExtras, findDuplicateGroups } from '../shared/dedup';
import { resolveLocale, t, tCount } from '../shared/i18n';
import { loadSettings } from '../shared/settings';
import { getIgnoredGroupKeys } from './ignored-groups';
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
    const locale = resolveLocale(settings.language);
    const currentWindowId = await getFocusedWindowId();
    const allTabs = await queryTabSnapshots({});
    const currentWindowTabs =
      currentWindowId !== undefined
        ? allTabs.filter((tab) => tab.windowId === currentWindowId)
        : [];
    let isIncognitoWindow = currentWindowTabs.some((tab) => tab.incognito === true);
    if (
      currentWindowTabs.length === 0 &&
      currentWindowId !== undefined &&
      currentWindowId !== chrome.windows.WINDOW_ID_NONE
    ) {
      try {
        const windows = await chrome.windows.getAll({ populate: false });
        const win = windows.find((item) => item.id === currentWindowId);
        isIncognitoWindow = win?.incognito === true;
      } catch {
        isIncognitoWindow = false;
      }
    }
    const profileTabs = allTabs.filter((tab) => Boolean(tab.incognito) === isIncognitoWindow);
    const ignoredGroupKeys = await getIgnoredGroupKeys(isIncognitoWindow);
    const groups = findDuplicateGroups(profileTabs, settings, currentWindowId, ignoredGroupKeys);
    const extraCount = countTotalExtras(groups);

    if (extraCount === 0) {
      await chrome.action.setBadgeText({ text: '' });
      await chrome.action.setTitle({ title: t('badge.clean', undefined, locale) });
      return;
    }

    const activeTab = profileTabs.find(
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
        ? t('badge.activeDuplicate', { count: tCount(extraCount, 'extraCopy', locale) }, locale)
        : t('badge.duplicatesDetected', { count: tCount(extraCount, 'duplicate', locale) }, locale),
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
