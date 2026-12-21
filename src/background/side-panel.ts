import type { TabEchoSettings } from '../shared/types';

export async function syncActionSurface(settings: TabEchoSettings): Promise<void> {
  if (!chrome.sidePanel?.setPanelBehavior) return;
  const useSidePanel = settings.openSurface === 'sidepanel';
  try {
    await chrome.action.setPopup({ popup: useSidePanel ? '' : 'popup.html' });
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: useSidePanel });
  } catch (err) {
    console.warn('[TabEcho] syncActionSurface error:', err);
  }
}
