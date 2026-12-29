import { POPUP_CACHE_KEY } from '../shared/types';

export async function invalidatePopupCache(): Promise<void> {
  if (!chrome.storage?.local?.remove) return;
  try {
    await chrome.storage.local.remove(POPUP_CACHE_KEY);
  } catch {
    // Ignore storage restriction errors for ephemeral cache
  }
}
