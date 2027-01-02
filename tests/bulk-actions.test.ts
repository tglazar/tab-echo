import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { createBulkActionHandlers } from '../src/popup/bulk-actions';
import { createInitialUiState } from '../src/popup/state';
import type { PopupShell } from '../src/popup/views';
import { setLocale } from '../src/shared/i18n';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import type {
  DiscardTabsResult,
  MoveTabsToGroupResult,
  MoveTabsToWindowResult,
  SaveSessionResult,
  TabSnapshot,
} from '../src/shared/types';
import type { ToastController } from '../src/ui/components/toast';

function makeTab(id: number, overrides?: Partial<TabSnapshot>): TabSnapshot {
  return {
    id,
    windowId: 1,
    index: id,
    url: `https://site${id}.example/`,
    title: `Site ${id}`,
    active: false,
    pinned: false,
    audible: false,
    groupId: -1,
    ...overrides,
  };
}

function setupHarness(
  response: DiscardTabsResult | SaveSessionResult | MoveTabsToWindowResult | MoveTabsToGroupResult,
  selectedIds: number[]
) {
  const show = vi.fn();
  const sendMessage = vi.fn(async () => ({ ok: true, data: response }));
  vi.stubGlobal('chrome', {
    runtime: {
      sendMessage,
    },
  });

  const ui = createInitialUiState();
  ui.data = {
    settings: structuredClone(DEFAULT_SETTINGS),
    currentWindowId: 1,
    activeTabId: 1,
    groups: [],
    totalDuplicateCount: 0,
    allWindowsDuplicateCount: 0,
    allTabs: selectedIds.map((id) => makeTab(id)),
  };
  ui.selectedTabIds = new Set(selectedIds);
  ui.selectionAnchorId = selectedIds[0] ?? null;

  const toast = { show } as unknown as ToastController;
  const runAction = async <T>(fn: () => Promise<T>, onSuccess: (res: T) => void) => {
    const res = await fn();
    onSuccess(res);
  };

  const handlers = createBulkActionHandlers({
    ui,
    getShell: () => ({}) as PopupShell,
    toast,
    runAction,
    onRestoreBatch: async () => {},
    onViewSaved: () => {},
  });

  return { ui, show, sendMessage, handlers };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('bulk-actions discardSelected', () => {
  beforeEach(() => {
    setLocale('en');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clears selection and shows active-skipped toast on clean discard', async () => {
    const { ui, show, sendMessage, handlers } = setupHarness(
      {
        discardedCount: 2,
        skippedActiveCount: 1,
        skippedAlreadyDiscardedCount: 0,
        failedCount: 0,
      },
      [1, 2, 3]
    );

    handlers.onDiscardSelected();
    await flushMicrotasks();

    expect(sendMessage).toHaveBeenCalledWith({ type: 'DISCARD_TABS', tabIds: [1, 2, 3] });
    expect(ui.selectedTabIds.size).toBe(0);
    expect(ui.selectionAnchorId).toBeNull();
    expect(show).toHaveBeenCalledWith('Put 2 tabs to sleep (skipped 1 active)', 'success');
  });

  it('preserves selection for pruneSelection when partial discard has failures', async () => {
    const { ui, show, handlers } = setupHarness(
      {
        discardedCount: 2,
        skippedActiveCount: 0,
        skippedAlreadyDiscardedCount: 0,
        failedCount: 1,
      },
      [1, 2, 3]
    );

    handlers.onDiscardSelected();
    await flushMicrotasks();

    expect(Array.from(ui.selectedTabIds)).toEqual([1, 2, 3]);
    expect(ui.selectionAnchorId).toBe(1);
    expect(show).toHaveBeenCalledWith('Put 2 tabs to sleep', 'success');
  });

  it('shows accurate info toasts when nothing is discarded', async () => {
    const already = setupHarness(
      {
        discardedCount: 0,
        skippedActiveCount: 0,
        skippedAlreadyDiscardedCount: 2,
        failedCount: 0,
      },
      [1, 2]
    );
    already.handlers.onDiscardSelected();
    await flushMicrotasks();
    expect(already.show).toHaveBeenCalledWith('Selected tabs are already sleeping', 'info');

    const activeOnly = setupHarness(
      {
        discardedCount: 0,
        skippedActiveCount: 1,
        skippedAlreadyDiscardedCount: 0,
        failedCount: 0,
      },
      [1]
    );
    activeOnly.handlers.onDiscardSelected();
    await flushMicrotasks();
    expect(activeOnly.show).toHaveBeenCalledWith('Active tabs cannot be put to sleep', 'info');

    const failed = setupHarness(
      {
        discardedCount: 0,
        skippedActiveCount: 0,
        skippedAlreadyDiscardedCount: 0,
        failedCount: 1,
      },
      [1]
    );
    failed.handlers.onDiscardSelected();
    await flushMicrotasks();
    expect(failed.show).toHaveBeenCalledWith('Could not put tabs to sleep', 'info');
  });

  it('keeps selection and shows error toast when saveAndCloseSelected hits pinned limit', async () => {
    const { ui, show, sendMessage, handlers } = setupHarness(
      {
        closedCount: 0,
        skippedIncognitoCount: 0,
        limitReachedPinned: true,
      },
      [1, 2]
    );

    handlers.onSaveAndCloseSelected();
    await flushMicrotasks();

    expect(sendMessage).toHaveBeenCalledWith({
      type: 'SAVE_AND_CLOSE_TABS',
      tabIds: [1, 2],
      closeTabs: true,
    });
    expect(Array.from(ui.selectedTabIds)).toEqual([1, 2]);
    expect(ui.selectionAnchorId).toBe(1);
    expect(show).toHaveBeenCalledWith(
      'All 200 saved session slots are pinned. Unpin or delete a session first.',
      'error',
      3600
    );
  });

  it('handles move to new window, existing window, and group with skipped-pinned feedback', async () => {
    const newWin = setupHarness(
      { movedCount: 2, windowId: 99, skippedIncognitoMismatchCount: 0 },
      [1, 2]
    );
    newWin.handlers.onMoveSelectedToNewWindow();
    await flushMicrotasks();
    expect(newWin.sendMessage).toHaveBeenCalledWith({
      type: 'MOVE_TABS_TO_NEW_WINDOW',
      tabIds: [1, 2],
    });
    expect(newWin.ui.selectedTabIds.size).toBe(0);
    expect(newWin.show).toHaveBeenCalledWith('Moved 2 tabs to a new window', 'success');

    const toWin = setupHarness(
      { movedCount: 1, windowId: 2, skippedIncognitoMismatchCount: 0 },
      [1]
    );
    toWin.handlers.onMoveSelectedToWindow(2, 'Window 2');
    await flushMicrotasks();
    expect(toWin.sendMessage).toHaveBeenCalledWith({
      type: 'MOVE_TABS_TO_WINDOW',
      tabIds: [1],
      targetWindowId: 2,
    });
    expect(toWin.show).toHaveBeenCalledWith('Moved 1 tab to Window 2', 'success');

    const toGroup = setupHarness(
      { movedCount: 1, groupId: 7, skippedPinnedCount: 1, skippedIncognitoMismatchCount: 0 },
      [1, 2]
    );
    toGroup.handlers.onMoveSelectedToGroup(7, 'Docs');
    await flushMicrotasks();
    expect(toGroup.sendMessage).toHaveBeenCalledWith({
      type: 'MOVE_TABS_TO_GROUP',
      tabIds: [1, 2],
      groupId: 7,
    });
    expect(toGroup.show).toHaveBeenCalledWith(
      'Added 1 tab to group “Docs” (skipped 1 pinned)',
      'success'
    );

    const pinnedOnly = setupHarness(
      { movedCount: 0, groupId: 7, skippedPinnedCount: 1, skippedIncognitoMismatchCount: 0 },
      [1]
    );
    pinnedOnly.handlers.onMoveSelectedToGroup(7, 'Docs');
    await flushMicrotasks();
    expect(pinnedOnly.show).toHaveBeenCalledWith('Pinned tabs cannot be grouped in Chrome', 'info');
  });
});
