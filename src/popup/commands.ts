import { countTotalClosable, getDomainCloseSummary, isProtectedTab } from '../shared/dedup';
import { planDomainGroups } from '../shared/domain-grouping';
import type { SessionExportFormat, TabExportFormat, TabExportScope } from '../shared/export-import';
import { fuzzyMatchFields, prepareFuzzyQuery } from '../shared/fuzzy';
import {
  getDensityModeLabel,
  getLanguageModeLabel,
  getScopeLabel,
  getThemeModeLabel,
  t,
  tCount,
} from '../shared/i18n';
import { getSelectionSummary, isTabDiscardable } from '../shared/selection';
import {
  DEFAULT_STALE_THRESHOLD_DAYS,
  getStaleActionSummary,
  getStaleTabs,
  isTabStale,
  type StaleThresholdDays,
} from '../shared/stale-tabs';
import {
  DEFAULT_LAZY_RESTORE_THRESHOLD,
  WINDOW_ID_NONE,
  type DedupScope,
  type DensityMode,
  type DuplicateGroup,
  type LanguageMode,
  type PopupStatePayload,
  type TabSortBy,
  type TabSortDirection,
  type ThemeMode,
} from '../shared/types';
import {
  extractHostname,
  isGroupableHttpUrl,
  isOptionsPageUrl,
  isSavableTabUrl,
} from '../shared/url-normalizer';
import { formatRelativeTime } from '../ui/time';
import type { IconName } from '../ui/components/dom';
import type { ActiveView, SavedSubView } from './state';

export interface CommandItem {
  id: string;
  label: string;
  description: string;
  keywords: string[];
  icon: IconName;
  shortcutHint?: string;
  badge?: string;
  badgeTone?: 'brand' | 'danger' | 'neutral';
  tone?: 'default' | 'danger';
  disabled?: boolean;
  disabledReason?: string;
  run: () => void;
}

export interface FilteredCommandItem {
  command: CommandItem;
  score: number;
  labelIndices: number[];
  descIndices: number[];
}

export interface CommandActions {
  onCloseAll: () => void;
  onHighlightActiveDuplicates: () => void;
  onRestoreIgnoredGroups: () => void;
  onCloseDomain: (domain: string) => void;
  onRestoreUndo: (batchId: string, recordIds?: string[]) => void;
  onGroupByDomain: (windowId?: number) => void;
  onUngroupAll: (windowId?: number) => void;
  onToggleAutoDedup: (enabled: boolean) => void;
  onToggleSkipAlreadyOpen: (enabled: boolean) => void;
  onToggleLazyRestore: (enabled: boolean) => void;
  onSetScope: (scope: DedupScope) => void;
  onSwitchView: (view: ActiveView) => void;
  onViewSavedSessions: () => void;
  onCaptureSnapshot: () => void;
  onViewSnapshots: () => void;
  onRestoreLatestSnapshot: () => void;
  onToggleAutoSnapshots: (enabled: boolean) => void;
  onApplySearchFilter: (filterQuery: string) => void;
  onSidePanelAction: () => void;
  onSetLanguage: (language: LanguageMode) => void;
  onSetTheme: (theme: ThemeMode) => void;
  onSetDensity: (density: DensityMode) => void;
  onOpenOptions: () => void;
  onToggleSelectAllVisible: () => void;
  onClearSelection: () => void;
  onCloseSelected: () => void;
  onSaveAndCloseSelected: () => void;
  onSaveWindowSession: (windowId?: number) => void;
  onReplaceWindowWithSession: (windowId?: number) => void;
  onTogglePinSavedSession: (sessionId: string, pinned: boolean) => void;
  onStartRenameWindow: (windowId: number) => void;
  onClearWindowName: (windowId: number) => void;
  onSortWindowTabs: (windowId: number, sortBy: TabSortBy, direction: TabSortDirection) => void;
  onDiscardSelected: () => void;
  onDiscardInactiveTabs: (windowId?: number) => void;
  onOpenStalePreset: (days?: StaleThresholdDays) => void;
  onSleepStaleTabs: (tabIds: number[]) => void;
  onSaveAndCloseStaleTabs: (
    tabIds: number[],
    thresholdDays: StaleThresholdDays,
    customTitle?: string
  ) => void;
  onCloseStaleTabs: (tabIds: number[]) => void;
  onGroupSelected: () => void;
  onMoveSelectedToNewWindow: () => void;
  onTogglePinSelected: () => void;
  onCopySelectedUrls: () => void;
  onCopySelectedMarkdown: () => void;
  onExportTabs: (scope: TabExportScope, format: TabExportFormat) => void;
  onExportSessions: (format: SessionExportFormat) => void;
  onImportSessions: () => void;
  onClearUndoHistory: () => void;
}

export interface CommandContext extends CommandActions {
  data: PopupStatePayload;
  effectiveGroups: DuplicateGroup[];
  selectedTabIds: ReadonlySet<number>;
  visibleTabIds: readonly number[];
  isSidePanel: boolean;
  view: ActiveView;
  savedSubView?: SavedSubView;
  staleThresholdDays?: StaleThresholdDays;
  hasActiveStalePreset?: boolean;
  busy: boolean;
}

export function isCommandQuery(raw: string): boolean {
  return raw.trimStart().startsWith('>');
}

export function extractCommandQuery(raw: string): string {
  const trimmed = raw.trimStart();
  if (trimmed.startsWith('>')) {
    return trimmed.slice(1).trim();
  }
  return trimmed.trim();
}

export function buildCommands(ctx: CommandContext): CommandItem[] {
  const { data, effectiveGroups, isSidePanel, view, busy } = ctx;
  const closableTotal = countTotalClosable(effectiveGroups);
  const activeGroup =
    data.activeTabId !== null
      ? effectiveGroups.find((group) => group.tabs.some((tab) => tab.id === data.activeTabId))
      : undefined;

  const hasCurrentWindow = data.currentWindowId !== WINDOW_ID_NONE;
  const windowTabs = hasCurrentWindow
    ? data.allTabs.filter((tab) => tab.windowId === data.currentWindowId)
    : [];
  const plannedDomainGroups = hasCurrentWindow
    ? planDomainGroups(windowTabs, data.settings.domainGrouping)
    : [];
  const domainCount = plannedDomainGroups.length;
  const groupedTabCount = windowTabs.filter((tab) => tab.groupId > -1).length;
  const targetWindowId = hasCurrentWindow ? data.currentWindowId : undefined;

  const latestUndoBatch = data.undoBatches?.[0];
  const latestUndo = latestUndoBatch
    ? { id: latestUndoBatch.id, tabCount: latestUndoBatch.tabs.length }
    : undefined;
  const historyTabCount = data.undoBatches
    ? data.undoBatches.reduce((sum, batch) => sum + batch.tabs.length, 0)
    : 0;
  const ignoredGroupCount = data.ignoredGroups?.length ?? 0;
  const activeTab =
    data.activeTabId !== null ? data.allTabs.find((tab) => tab.id === data.activeTabId) : undefined;
  const activeDomain =
    activeTab && isGroupableHttpUrl(activeTab.url) ? extractHostname(activeTab.url) : '';
  const isIncognitoWindow = windowTabs.some((tab) => tab.incognito === true);
  const activeDomainSummary = activeDomain
    ? getDomainCloseSummary(
        data.allTabs,
        activeDomain,
        data.settings,
        targetWindowId,
        isIncognitoWindow
      )
    : null;
  const activeDomainClosable = activeDomainSummary?.closableIds.length ?? 0;
  const activeDomainProtected = activeDomainSummary?.protectedIds.length ?? 0;
  const savedSessions = data.savedSessions ?? [];
  const savedSessionCount = savedSessions.length;
  const latestSavedSession = savedSessions.reduce<(typeof savedSessions)[number] | undefined>(
    (latest, session) => (!latest || session.createdAt > latest.createdAt ? session : latest),
    undefined
  );
  const autoSnapshots = data.autoSnapshots ?? [];
  const snapshotCount = autoSnapshots.length;
  const latestSnapshot = autoSnapshots[0];
  const autoSnapshotEnabled = data.settings.autoSnapshot.enabled;
  const autoSnapshotInterval = data.settings.autoSnapshot.intervalMinutes;
  const canAssessAllNormalTabs = data.settings.scope === 'all-windows' && !isIncognitoWindow;
  const normalWindowIds = new Set<number>();
  let saveableAllTabsCount = 0;
  if (canAssessAllNormalTabs) {
    for (const tab of data.allTabs) {
      if (tab.incognito !== true && !isOptionsPageUrl(tab.url) && isSavableTabUrl(tab.url)) {
        saveableAllTabsCount += 1;
        normalWindowIds.add(tab.windowId);
      }
    }
  }
  const saveableAllWindowsCount = normalWindowIds.size;
  const saveableWindowTabCount = windowTabs.filter(
    (tab) => tab.incognito !== true && !isOptionsPageUrl(tab.url) && isSavableTabUrl(tab.url)
  ).length;
  const currentWindowCustomName =
    targetWindowId !== undefined ? data.windowNames?.[targetWindowId] : undefined;
  const sortableWindowTabCount = windowTabs.filter((tab) => !tab.pinned).length;
  const canSortWindow = targetWindowId !== undefined && sortableWindowTabCount >= 2;
  const now = Date.now();
  const staleThresholdDays = ctx.staleThresholdDays ?? DEFAULT_STALE_THRESHOLD_DAYS;
  const staleTabsForThreshold = getStaleTabs(data.allTabs, staleThresholdDays, now);
  const staleSummary = getStaleActionSummary(staleTabsForThreshold, data.settings);
  let pinnedCount = 0;
  let audibleCount = 0;
  let discardedCount = 0;
  let staleCount = 0;
  let inactiveDiscardableCount = 0;
  for (const tab of data.allTabs) {
    if (tab.pinned) pinnedCount += 1;
    if (tab.audible) audibleCount += 1;
    if (tab.discarded) discardedCount += 1;
    if (isTabStale(tab, DEFAULT_STALE_THRESHOLD_DAYS, now)) {
      staleCount += 1;
    }
    if (isTabDiscardable(tab) && !isProtectedTab(tab, data.settings)) {
      inactiveDiscardableCount += 1;
    }
  }
  const autoEnabled = data.settings.autoDedup.enabled;
  const skipOpenEnabled = data.settings.skipAlreadyOpenOnRestore;
  const lazyRestoreEnabled = data.settings.lazyRestoreOnLargeSessions;
  const isPinnedSidePanel = isSidePanel && data.settings.openSurface === 'sidepanel';
  const selection = getSelectionSummary(ctx.selectedTabIds, ctx.visibleTabIds, data.allTabs);
  const uniqueVisibleCount = new Set(ctx.visibleTabIds).size;
  const hasSelection = selection.selectedCount > 0;
  const busyReason = t('cmd.reason.busy');
  const noSelectionReason = t('cmd.reason.noSelection');
  const activeBadge = t('common.active');
  const discardUnavailableReason = selection.selectedTabs.every((tab) => tab.discarded)
    ? t('toast.alreadyDiscarded')
    : selection.selectedTabs.every((tab) => tab.active && !tab.discarded)
      ? t('toast.cannotDiscardActive')
      : t('bulk.discardDisabledTitle');

  return [
    {
      id: 'close-duplicates',
      label: t('cmd.closeDuplicates.label'),
      description:
        closableTotal > 0
          ? t('cmd.closeDuplicates.desc', { count: tCount(closableTotal, 'extraTab') })
          : t('cmd.closeDuplicates.empty'),
      keywords: [
        'close',
        'dedup',
        'cleanup',
        'clean',
        'trash',
        'remove',
        'duplikaty',
        'zamknij',
        'wyczysc',
        'usun',
      ],
      icon: 'trash',
      shortcutHint: 'Alt+Shift+D',
      badge: closableTotal > 0 ? String(closableTotal) : undefined,
      badgeTone: closableTotal > 0 ? 'danger' : undefined,
      tone: 'danger',
      disabled: closableTotal === 0 || busy,
      disabledReason: busy ? busyReason : t('toast.noDuplicatesToClose'),
      run: () => ctx.onCloseAll(),
    },
    {
      id: 'highlight-current-duplicates',
      label: t('cmd.highlightCurrent.label'),
      description: activeGroup
        ? t('cmd.highlightCurrent.desc', { count: tCount(activeGroup.tabs.length, 'copy') })
        : t('cmd.highlightCurrent.empty'),
      keywords: [
        'highlight',
        'find',
        'show',
        'podswietl',
        'zaznacz',
        'pokaz',
        'biezaca',
        'duplikaty',
      ],
      icon: 'highlight',
      shortcutHint: 'Alt+Shift+H',
      disabled: !activeGroup,
      disabledReason: t('toast.activeNoDuplicates'),
      run: () => ctx.onHighlightActiveDuplicates(),
    },
    {
      id: 'restore-ignored-groups',
      label: t('cmd.restoreIgnored.label'),
      description:
        ignoredGroupCount > 0
          ? t('cmd.restoreIgnored.desc', { count: tCount(ignoredGroupCount, 'ignoredGroup') })
          : t('cmd.restoreIgnored.empty'),
      keywords: [
        'restore',
        'unignore',
        'ignored',
        'hidden',
        'duplicate',
        'group',
        'session',
        'przywroc',
        'odkryj',
        'ignorowane',
        'ukryte',
        'duplikaty',
        'grupy',
      ],
      icon: 'undo',
      badge: ignoredGroupCount > 0 ? String(ignoredGroupCount) : undefined,
      disabled: ignoredGroupCount === 0 || busy,
      disabledReason: busy ? busyReason : t('cmd.restoreIgnored.empty'),
      run: () => ctx.onRestoreIgnoredGroups(),
    },
    {
      id: 'close-active-domain',
      label: activeDomain
        ? t('cmd.closeActiveDomain.labelWithDomain', { domain: activeDomain })
        : t('cmd.closeActiveDomain.label'),
      description: !activeDomain
        ? t('cmd.closeActiveDomain.empty')
        : activeDomainClosable === 0
          ? t('cmd.closeActiveDomain.allProtected', {
              domain: activeDomain,
              protected: activeDomainProtected,
            })
          : activeDomainProtected > 0
            ? t('cmd.closeActiveDomain.descProtected', {
                count: tCount(activeDomainClosable, 'tab'),
                protected: activeDomainProtected,
              })
            : t('cmd.closeActiveDomain.desc', {
                count: tCount(activeDomainClosable, 'tab'),
              }),
      keywords: [
        'close',
        'domain',
        'site',
        'host',
        'all',
        'tabs',
        'zamknij',
        'domena',
        'strona',
        'wszystkie',
        'karty',
      ],
      icon: 'globe-x',
      badge: activeDomainClosable > 0 ? String(activeDomainClosable) : undefined,
      badgeTone: activeDomainClosable > 0 ? 'danger' : undefined,
      tone: 'danger',
      disabled: !activeDomain || activeDomainClosable === 0 || busy,
      disabledReason: busy
        ? busyReason
        : !activeDomain
          ? t('cmd.closeActiveDomain.empty')
          : t('cmd.closeActiveDomain.allProtected', {
              domain: activeDomain,
              protected: activeDomainProtected,
            }),
      run: () => {
        if (activeDomain) ctx.onCloseDomain(activeDomain);
      },
    },
    {
      id: 'undo-last-close',
      label: t('cmd.undoLast.label'),
      description: latestUndo
        ? t('cmd.undoLast.desc', { count: tCount(latestUndo.tabCount, 'recentClosedTab') })
        : t('cmd.undoLast.empty'),
      keywords: ['undo', 'restore', 'reopen', 'cofnij', 'przywroc', 'ostatnie', 'zamkniete'],
      icon: 'undo',
      badge: latestUndo ? tCount(latestUndo.tabCount, 'tabNom') : undefined,
      disabled: !latestUndo || busy,
      disabledReason: busy ? busyReason : t('cmd.undoLast.empty'),
      run: () => {
        if (latestUndo) ctx.onRestoreUndo(latestUndo.id);
      },
    },
    {
      id: 'group-by-domain',
      label: t('cmd.groupByDomain.label'),
      description:
        domainCount > 0
          ? t('cmd.groupByDomain.desc', { count: tCount(domainCount, 'groupAcc') })
          : t('cmd.groupByDomain.empty', { min: data.settings.domainGrouping.minTabsPerDomain }),
      keywords: [
        'group',
        'domain',
        'organize',
        'sort',
        'grupuj',
        'domena',
        'domeny',
        'grupy',
        'porzadkuj',
      ],
      icon: 'folder',
      badge: domainCount > 0 ? String(domainCount) : undefined,
      disabled: domainCount === 0 || busy,
      disabledReason: busy
        ? busyReason
        : t('cmd.groupByDomain.empty', { min: data.settings.domainGrouping.minTabsPerDomain }),
      run: () => ctx.onGroupByDomain(targetWindowId),
    },
    {
      id: 'ungroup-all',
      label: t('cmd.ungroupAll.label'),
      description:
        groupedTabCount > 0
          ? t('cmd.ungroupAll.desc', { count: tCount(groupedTabCount, 'tab') })
          : t('cmd.ungroupAll.empty'),
      keywords: ['ungroup', 'flatten', 'rozgrupuj', 'odgrupuj', 'usun grupy'],
      icon: 'ungroup',
      disabled: groupedTabCount === 0 || busy,
      disabledReason: busy ? busyReason : t('cmd.ungroupAll.disabled'),
      run: () => ctx.onUngroupAll(targetWindowId),
    },
    {
      id: 'discard-inactive-tabs',
      label: t('cmd.discardInactive.label'),
      description:
        inactiveDiscardableCount > 0
          ? t('cmd.discardInactive.desc', { count: tCount(inactiveDiscardableCount, 'tab') })
          : t('cmd.discardInactive.empty'),
      keywords: [
        'sleep',
        'discard',
        'suspend',
        'unload',
        'inactive',
        'background',
        'ram',
        'memory',
        'free',
        'hibernate',
        'uspij',
        'nieaktywne',
        'pamiec',
        'zwolnij',
        'hibernuj',
        'w tle',
      ],
      icon: 'moon',
      badge: inactiveDiscardableCount > 0 ? String(inactiveDiscardableCount) : undefined,
      disabled: inactiveDiscardableCount === 0 || busy,
      disabledReason: busy ? busyReason : t('cmd.discardInactive.empty'),
      run: () => ctx.onDiscardInactiveTabs(targetWindowId),
    },
    {
      id: 'toggle-auto-dedup',
      label: autoEnabled ? t('cmd.toggleAutoDedup.disable') : t('cmd.toggleAutoDedup.enable'),
      description: autoEnabled
        ? t('cmd.toggleAutoDedup.disableDesc')
        : t('cmd.toggleAutoDedup.enableDesc'),
      keywords: ['auto', 'dedup', 'toggle', 'automatycznie', 'auto-zamykanie', 'wlacz', 'wylacz'],
      icon: 'sparkles',
      badge: autoEnabled ? t('common.on') : t('common.off'),
      badgeTone: autoEnabled ? 'brand' : 'neutral',
      run: () => ctx.onToggleAutoDedup(!autoEnabled),
    },
    {
      id: 'toggle-skip-open-on-restore',
      label: skipOpenEnabled ? t('cmd.toggleSkipOpen.disable') : t('cmd.toggleSkipOpen.enable'),
      description: skipOpenEnabled
        ? t('cmd.toggleSkipOpen.disableDesc')
        : t('cmd.toggleSkipOpen.enableDesc'),
      keywords: [
        'skip',
        'open',
        'already',
        'dedup',
        'duplicate',
        'restore',
        'session',
        'saved',
        'pomin',
        'otwarte',
        'przywroc',
        'sesja',
        'duplikaty',
        'toggle',
      ],
      icon: 'copy',
      badge: skipOpenEnabled ? t('common.on') : t('common.off'),
      badgeTone: skipOpenEnabled ? 'brand' : 'neutral',
      run: () => ctx.onToggleSkipAlreadyOpen(!skipOpenEnabled),
    },
    {
      id: 'toggle-lazy-restore',
      label: lazyRestoreEnabled
        ? t('cmd.toggleLazyRestore.disable', { threshold: DEFAULT_LAZY_RESTORE_THRESHOLD })
        : t('cmd.toggleLazyRestore.enable', { threshold: DEFAULT_LAZY_RESTORE_THRESHOLD }),
      description: lazyRestoreEnabled
        ? t('cmd.toggleLazyRestore.disableDesc')
        : t('cmd.toggleLazyRestore.enableDesc', { threshold: DEFAULT_LAZY_RESTORE_THRESHOLD }),
      keywords: [
        'lazy',
        'sleep',
        'discard',
        'restore',
        'large',
        'session',
        'saved',
        'memory',
        'ram',
        'leniwe',
        'uspione',
        'sesja',
        'toggle',
      ],
      icon: 'moon',
      badge: lazyRestoreEnabled ? t('common.on') : t('common.off'),
      badgeTone: lazyRestoreEnabled ? 'brand' : 'neutral',
      run: () => ctx.onToggleLazyRestore(!lazyRestoreEnabled),
    },
    {
      id: 'side-panel-action',
      label: isSidePanel
        ? isPinnedSidePanel
          ? t('cmd.sidePanel.restorePopup')
          : t('cmd.sidePanel.pinSidePanel')
        : t('cmd.sidePanel.open'),
      description: isSidePanel ? t('cmd.sidePanel.sidePanelDesc') : t('cmd.sidePanel.popupDesc'),
      keywords: ['sidepanel', 'side panel', 'sidebar', 'panel', 'boczny', 'popup', 'przypnij'],
      icon: 'side-panel',
      run: () => ctx.onSidePanelAction(),
    },
    {
      id: 'view-duplicates',
      label: t('cmd.viewDuplicates.label'),
      description: t('cmd.viewDuplicates.desc', { count: effectiveGroups.length }),
      keywords: ['view', 'duplicates', 'widok', 'duplikaty', 'pokaz'],
      icon: 'copy',
      badge: view === 'duplicates' ? activeBadge : undefined,
      badgeTone: view === 'duplicates' ? 'brand' : undefined,
      run: () => ctx.onSwitchView('duplicates'),
    },
    {
      id: 'view-all',
      label: t('cmd.viewAll.label'),
      description: t('cmd.viewAll.desc', { count: data.allTabs.length }),
      keywords: ['view', 'all', 'tabs', 'widok', 'wszystkie', 'karty', 'lista'],
      icon: 'list',
      badge: view === 'all' ? activeBadge : undefined,
      badgeTone: view === 'all' ? 'brand' : undefined,
      run: () => ctx.onSwitchView('all'),
    },
    {
      id: 'view-stale',
      label: t('cmd.viewStale.label'),
      description:
        staleTabsForThreshold.length > 0
          ? t('cmd.viewStale.desc', {
              days: staleThresholdDays,
              count: tCount(staleTabsForThreshold.length, 'tabNom'),
            })
          : t('cmd.viewStale.empty', { days: staleThresholdDays }),
      keywords: [
        'stale',
        'old',
        'inactive',
        'unused',
        'view',
        'stare',
        'nieaktywne',
        'nieuzywane',
        'widok',
      ],
      icon: 'clock',
      badge: ctx.hasActiveStalePreset
        ? activeBadge
        : staleTabsForThreshold.length > 0
          ? String(staleTabsForThreshold.length)
          : undefined,
      badgeTone: ctx.hasActiveStalePreset ? 'brand' : undefined,
      run: () => ctx.onOpenStalePreset(staleThresholdDays),
    },
    {
      id: 'stale-sleep',
      label: t('cmd.staleSleep.label', { days: staleThresholdDays }),
      description:
        staleSummary.sleepableIds.length > 0
          ? t('cmd.staleSleep.desc', {
              days: staleThresholdDays,
              count: tCount(staleSummary.sleepableIds.length, 'tab'),
            })
          : t('cmd.staleSleep.empty', { days: staleThresholdDays }),
      keywords: [
        'stale',
        'sleep',
        'discard',
        'suspend',
        'old',
        'stare',
        'uspij',
        'nieaktywne',
        'pamiec',
      ],
      icon: 'moon',
      badge:
        staleSummary.sleepableIds.length > 0 ? String(staleSummary.sleepableIds.length) : undefined,
      disabled: staleSummary.sleepableIds.length === 0 || busy,
      disabledReason: busy ? busyReason : t('cmd.staleSleep.empty', { days: staleThresholdDays }),
      run: () => ctx.onSleepStaleTabs(staleSummary.sleepableIds),
    },
    {
      id: 'stale-save-close',
      label: t('cmd.staleSaveClose.label', { days: staleThresholdDays }),
      description:
        staleSummary.saveableIds.length > 0
          ? t('cmd.staleSaveClose.desc', {
              count: tCount(staleSummary.saveableIds.length, 'tab'),
            })
          : t('cmd.staleSaveClose.empty', { days: staleThresholdDays }),
      keywords: ['stale', 'save', 'session', 'close', 'old', 'stare', 'zapisz', 'zamknij', 'sesja'],
      icon: 'bookmark-plus',
      badge:
        staleSummary.saveableIds.length > 0 ? String(staleSummary.saveableIds.length) : undefined,
      disabled: staleSummary.saveableIds.length === 0 || busy,
      disabledReason: busy
        ? busyReason
        : staleSummary.incognitoCount === staleTabsForThreshold.length &&
            staleTabsForThreshold.length > 0
          ? t('stale.saveCloseDisabledIncognito')
          : t('cmd.staleSaveClose.empty', { days: staleThresholdDays }),
      run: () => ctx.onSaveAndCloseStaleTabs(staleSummary.saveableIds, staleThresholdDays),
    },
    {
      id: 'stale-close',
      label: t('cmd.staleClose.label', { days: staleThresholdDays }),
      description:
        staleSummary.closableIds.length > 0
          ? t('cmd.staleClose.desc', {
              days: staleThresholdDays,
              count: tCount(staleSummary.closableIds.length, 'tab'),
            })
          : t('cmd.staleClose.empty', { days: staleThresholdDays }),
      keywords: [
        'stale',
        'close',
        'remove',
        'cleanup',
        'old',
        'stare',
        'zamknij',
        'usun',
        'nieaktywne',
      ],
      icon: 'trash',
      tone: 'danger',
      badge:
        staleSummary.closableIds.length > 0 ? String(staleSummary.closableIds.length) : undefined,
      badgeTone: staleSummary.closableIds.length > 0 ? 'danger' : undefined,
      disabled: staleSummary.closableIds.length === 0 || busy,
      disabledReason: busy ? busyReason : t('cmd.staleClose.empty', { days: staleThresholdDays }),
      run: () => ctx.onCloseStaleTabs(staleSummary.closableIds),
    },
    {
      id: 'view-saved',
      label: t('cmd.viewSaved.label'),
      description:
        savedSessionCount > 0
          ? t('cmd.viewSaved.desc', { count: tCount(savedSessionCount, 'savedSession') })
          : t('cmd.viewSaved.empty'),
      keywords: ['saved', 'sessions', 'bookmarks', 'later', 'zapisane', 'sesje', 'odlozone'],
      icon: 'bookmark',
      badge:
        view === 'saved' && ctx.savedSubView !== 'snapshots'
          ? activeBadge
          : savedSessionCount > 0
            ? String(savedSessionCount)
            : undefined,
      badgeTone: view === 'saved' && ctx.savedSubView !== 'snapshots' ? 'brand' : undefined,
      run: () => ctx.onViewSavedSessions(),
    },
    {
      id: 'take-snapshot',
      label: t('cmd.takeSnapshot.label'),
      description: canAssessAllNormalTabs
        ? saveableAllTabsCount > 0
          ? t('cmd.takeSnapshot.desc', {
              tabs: tCount(saveableAllTabsCount, 'tab'),
              windows: tCount(saveableAllWindowsCount, 'window'),
            })
          : t('cmd.takeSnapshot.empty')
        : t('snapshots.captureBtnTitle'),
      keywords: [
        'snapshot',
        'backup',
        'crash',
        'recovery',
        'kopia',
        'awaria',
        'migawka',
        'take',
        'capture',
        'save',
        'zrob',
        'zapisz',
      ],
      icon: 'shield',
      badge:
        canAssessAllNormalTabs && saveableAllTabsCount > 0
          ? String(saveableAllTabsCount)
          : undefined,
      disabled: busy || (canAssessAllNormalTabs && saveableAllTabsCount === 0),
      disabledReason: busy ? busyReason : t('cmd.takeSnapshot.empty'),
      run: () => ctx.onCaptureSnapshot(),
    },
    {
      id: 'view-snapshots',
      label: t('cmd.viewSnapshots.label'),
      description:
        snapshotCount > 0
          ? t('cmd.viewSnapshots.desc', { count: tCount(snapshotCount, 'snapshot') })
          : t('cmd.viewSnapshots.empty'),
      keywords: [
        'snapshot',
        'backup',
        'crash',
        'recovery',
        'kopia',
        'awaria',
        'migawka',
        'view',
        'widok',
        'przejdz',
        'show',
      ],
      icon: 'history',
      badge:
        view === 'saved' && ctx.savedSubView === 'snapshots'
          ? activeBadge
          : snapshotCount > 0
            ? String(snapshotCount)
            : undefined,
      badgeTone: view === 'saved' && ctx.savedSubView === 'snapshots' ? 'brand' : undefined,
      run: () => ctx.onViewSnapshots(),
    },
    {
      id: 'restore-latest-snapshot',
      label: t('cmd.restoreLatestSnapshot.label'),
      description: latestSnapshot
        ? t('cmd.restoreLatestSnapshot.desc', {
            meta: t('snapshots.meta', {
              windows: tCount(latestSnapshot.windowCount, 'window'),
              tabs: tCount(latestSnapshot.tabCount, 'tabNom'),
            }),
            time: formatRelativeTime(latestSnapshot.createdAt),
          })
        : t('cmd.restoreLatestSnapshot.empty'),
      keywords: [
        'snapshot',
        'backup',
        'crash',
        'recovery',
        'kopia',
        'awaria',
        'migawka',
        'restore',
        'przywroc',
        'latest',
        'najnowszy',
      ],
      icon: 'undo',
      badge: latestSnapshot ? String(latestSnapshot.tabCount) : undefined,
      disabled: !latestSnapshot || busy,
      disabledReason: busy ? busyReason : t('cmd.restoreLatestSnapshot.empty'),
      run: () => ctx.onRestoreLatestSnapshot(),
    },
    {
      id: 'toggle-auto-snapshots',
      label: autoSnapshotEnabled
        ? t('cmd.toggleAutoSnapshots.disable')
        : t('cmd.toggleAutoSnapshots.enable'),
      description: autoSnapshotEnabled
        ? t('cmd.toggleAutoSnapshots.disableDesc')
        : t('cmd.toggleAutoSnapshots.enableDesc', { interval: autoSnapshotInterval }),
      keywords: [
        'snapshot',
        'backup',
        'crash',
        'recovery',
        'kopia',
        'awaria',
        'migawka',
        'auto',
        'toggle',
        'wlacz',
        'wylacz',
        'enable',
        'disable',
        'schedule',
      ],
      icon: 'clock',
      badge: autoSnapshotEnabled ? t('common.on') : t('common.off'),
      badgeTone: autoSnapshotEnabled ? 'brand' : 'neutral',
      run: () => ctx.onToggleAutoSnapshots(!autoSnapshotEnabled),
    },
    {
      id: 'view-history',
      label: t('cmd.viewHistory.label'),
      description:
        historyTabCount > 0
          ? t('cmd.viewHistory.desc', { count: tCount(historyTabCount, 'recentClosedTab') })
          : t('cmd.viewHistory.empty'),
      keywords: ['history', 'recent', 'recently closed', 'undo', 'historia', 'zamkniete', 'cofnij'],
      icon: 'history',
      badge:
        view === 'history'
          ? activeBadge
          : historyTabCount > 0
            ? String(historyTabCount)
            : undefined,
      badgeTone: view === 'history' ? 'brand' : undefined,
      run: () => ctx.onSwitchView('history'),
    },
    {
      id: 'filter-pinned',
      label: t('cmd.filterPinned.label'),
      description:
        pinnedCount > 0
          ? t('cmd.filterPinned.desc', { count: tCount(pinnedCount, 'tabNom') })
          : t('cmd.filterPinned.empty'),
      keywords: ['filter', 'is:pinned', 'pinned', 'pin', 'filtr', 'przypiete', 'szukaj'],
      icon: 'pin',
      badge: pinnedCount > 0 ? String(pinnedCount) : undefined,
      disabled: pinnedCount === 0,
      disabledReason: t('cmd.filterPinned.empty'),
      run: () => ctx.onApplySearchFilter('is:pinned'),
    },
    {
      id: 'filter-audible',
      label: t('cmd.filterAudible.label'),
      description:
        audibleCount > 0
          ? t('cmd.filterAudible.desc', { count: tCount(audibleCount, 'tabNom') })
          : t('cmd.filterAudible.empty'),
      keywords: ['filter', 'is:audible', 'audio', 'sound', 'music', 'filtr', 'dzwiek', 'muzyka'],
      icon: 'volume',
      badge: audibleCount > 0 ? String(audibleCount) : undefined,
      disabled: audibleCount === 0,
      disabledReason: t('cmd.filterAudible.empty'),
      run: () => ctx.onApplySearchFilter('is:audible'),
    },
    {
      id: 'filter-discarded',
      label: t('cmd.filterDiscarded.label'),
      description:
        discardedCount > 0
          ? t('cmd.filterDiscarded.desc', { count: tCount(discardedCount, 'tabNom') })
          : t('cmd.filterDiscarded.empty'),
      keywords: ['filter', 'is:discarded', 'sleeping', 'discarded', 'ram', 'filtr', 'uspione'],
      icon: 'moon',
      badge: discardedCount > 0 ? String(discardedCount) : undefined,
      disabled: discardedCount === 0,
      disabledReason: t('cmd.filterDiscarded.empty'),
      run: () => ctx.onApplySearchFilter('is:discarded'),
    },
    {
      id: 'filter-stale',
      label: t('cmd.filterStale.label'),
      description:
        staleCount > 0
          ? t('cmd.filterStale.desc', { count: tCount(staleCount, 'tabNom') })
          : t('cmd.filterStale.empty'),
      keywords: ['filter', 'older:7d', 'older', 'stale', 'inactive', 'old', 'filtr', 'nieaktywne'],
      icon: 'clock',
      badge: staleCount > 0 ? String(staleCount) : undefined,
      disabled: staleCount === 0,
      disabledReason: t('cmd.filterStale.empty'),
      run: () => ctx.onApplySearchFilter('older:7d'),
    },
    {
      id: 'clear-undo-history',
      label: t('cmd.clearHistory.label'),
      description:
        historyTabCount > 0
          ? t('cmd.clearHistory.desc', { count: tCount(historyTabCount, 'tabNom') })
          : t('cmd.clearHistory.empty'),
      keywords: ['clear', 'history', 'undo', 'delete', 'wyczysc', 'historia', 'usun'],
      icon: 'trash',
      tone: 'danger',
      disabled: historyTabCount === 0 || busy,
      disabledReason: busy ? busyReason : t('cmd.clearHistory.disabled'),
      run: () => ctx.onClearUndoHistory(),
    },
    {
      id: 'scope-window',
      label: t('cmd.scope.label', { scope: getScopeLabel('window') }),
      description: t('cmd.scope.windowDesc'),
      keywords: ['scope', 'window', 'zakres', 'biezace', 'okno'],
      icon: 'popup-window',
      badge: data.settings.scope === 'window' ? activeBadge : undefined,
      badgeTone: data.settings.scope === 'window' ? 'brand' : undefined,
      run: () => ctx.onSetScope('window'),
    },
    {
      id: 'scope-tab-group',
      label: t('cmd.scope.label', { scope: getScopeLabel('tab-group') }),
      description: t('cmd.scope.tabGroupDesc'),
      keywords: ['scope', 'tab group', 'groups', 'zakres', 'grupy', 'grupach'],
      icon: 'layers',
      badge: data.settings.scope === 'tab-group' ? activeBadge : undefined,
      badgeTone: data.settings.scope === 'tab-group' ? 'brand' : undefined,
      run: () => ctx.onSetScope('tab-group'),
    },
    {
      id: 'scope-all-windows',
      label: t('cmd.scope.label', { scope: getScopeLabel('all-windows') }),
      description: t('cmd.scope.allWindowsDesc'),
      keywords: ['scope', 'all windows', 'zakres', 'wszystkie', 'okna'],
      icon: 'globe',
      badge: data.settings.scope === 'all-windows' ? activeBadge : undefined,
      badgeTone: data.settings.scope === 'all-windows' ? 'brand' : undefined,
      run: () => ctx.onSetScope('all-windows'),
    },
    {
      id: 'language-system',
      label: t('cmd.language.label', { language: getLanguageModeLabel('system') }),
      description: t('cmd.language.systemDesc'),
      keywords: ['language', 'locale', 'system', 'jezyk', 'systemowy', 'auto', 'i18n'],
      icon: 'globe',
      badge: data.settings.language === 'system' ? activeBadge : undefined,
      badgeTone: data.settings.language === 'system' ? 'brand' : undefined,
      run: () => ctx.onSetLanguage('system'),
    },
    {
      id: 'language-en',
      label: t('cmd.language.label', { language: getLanguageModeLabel('en') }),
      description: t('cmd.language.enDesc'),
      keywords: ['language', 'english', 'en', 'jezyk', 'angielski', 'i18n'],
      icon: 'globe',
      badge: data.settings.language === 'en' ? activeBadge : undefined,
      badgeTone: data.settings.language === 'en' ? 'brand' : undefined,
      run: () => ctx.onSetLanguage('en'),
    },
    {
      id: 'language-pl',
      label: t('cmd.language.label', { language: getLanguageModeLabel('pl') }),
      description: t('cmd.language.plDesc'),
      keywords: ['language', 'polish', 'polski', 'pl', 'jezyk', 'i18n'],
      icon: 'globe',
      badge: data.settings.language === 'pl' ? activeBadge : undefined,
      badgeTone: data.settings.language === 'pl' ? 'brand' : undefined,
      run: () => ctx.onSetLanguage('pl'),
    },
    {
      id: 'theme-system',
      label: t('cmd.theme.label', { theme: getThemeModeLabel('system') }),
      description: t('cmd.theme.systemDesc'),
      keywords: ['theme', 'system', 'auto', 'motyw', 'systemowy', 'wyglad'],
      icon: 'monitor',
      badge: data.settings.theme === 'system' ? activeBadge : undefined,
      badgeTone: data.settings.theme === 'system' ? 'brand' : undefined,
      run: () => ctx.onSetTheme('system'),
    },
    {
      id: 'theme-light',
      label: t('cmd.theme.label', { theme: getThemeModeLabel('light') }),
      description: t('cmd.theme.lightDesc'),
      keywords: ['theme', 'light', 'jasny', 'motyw', 'wyglad'],
      icon: 'sun',
      badge: data.settings.theme === 'light' ? activeBadge : undefined,
      badgeTone: data.settings.theme === 'light' ? 'brand' : undefined,
      run: () => ctx.onSetTheme('light'),
    },
    {
      id: 'theme-dark',
      label: t('cmd.theme.label', { theme: getThemeModeLabel('dark') }),
      description: t('cmd.theme.darkDesc'),
      keywords: ['theme', 'dark', 'ciemny', 'motyw', 'wyglad', 'night'],
      icon: 'moon',
      badge: data.settings.theme === 'dark' ? activeBadge : undefined,
      badgeTone: data.settings.theme === 'dark' ? 'brand' : undefined,
      run: () => ctx.onSetTheme('dark'),
    },
    {
      id: 'density-comfortable',
      label: t('cmd.density.label', { density: getDensityModeLabel('comfortable') }),
      description: t('cmd.density.comfortableDesc'),
      keywords: ['density', 'comfortable', 'gestosc', 'wygodny', 'widok', 'spacing'],
      icon: 'density-comfortable',
      badge: data.settings.density === 'comfortable' ? activeBadge : undefined,
      badgeTone: data.settings.density === 'comfortable' ? 'brand' : undefined,
      run: () => ctx.onSetDensity('comfortable'),
    },
    {
      id: 'density-compact',
      label: t('cmd.density.label', { density: getDensityModeLabel('compact') }),
      description: t('cmd.density.compactDesc'),
      keywords: ['density', 'compact', 'gestosc', 'kompaktowy', 'ciasny', 'widok'],
      icon: 'density-compact',
      badge: data.settings.density === 'compact' ? activeBadge : undefined,
      badgeTone: data.settings.density === 'compact' ? 'brand' : undefined,
      run: () => ctx.onSetDensity('compact'),
    },
    {
      id: 'select-all-visible',
      label: selection.allVisibleSelected
        ? t('cmd.selectAll.deselectLabel')
        : t('cmd.selectAll.selectLabel'),
      description:
        uniqueVisibleCount > 0
          ? selection.allVisibleSelected
            ? t('cmd.selectAll.deselectDesc', {
                count: tCount(uniqueVisibleCount, 'visibleTabGen'),
              })
            : t('cmd.selectAll.selectDesc', { count: tCount(uniqueVisibleCount, 'visibleTab') })
          : t('cmd.selectAll.empty'),
      keywords: ['select', 'all', 'check', 'zaznacz', 'wszystkie', 'odznacz', 'bulk'],
      icon: 'check-square',
      shortcutHint: /mac/i.test(navigator.userAgent) ? '⌘A' : 'Ctrl+A',
      disabled: uniqueVisibleCount === 0,
      disabledReason: t('cmd.selectAll.empty'),
      run: () => ctx.onToggleSelectAllVisible(),
    },
    {
      id: 'clear-selection',
      label: t('cmd.clearSelection.label'),
      description: hasSelection
        ? t('cmd.clearSelection.desc', { count: tCount(selection.selectedCount, 'selectedTab') })
        : t('cmd.clearSelection.empty'),
      keywords: ['clear', 'deselect', 'unselect', 'wyczysc', 'odznacz', 'zaznaczenie'],
      icon: 'x',
      disabled: !hasSelection,
      disabledReason: noSelectionReason,
      run: () => ctx.onClearSelection(),
    },
    {
      id: 'bulk-close-selected',
      label: t('cmd.bulkClose.label'),
      description: hasSelection
        ? t('cmd.bulkClose.desc', { count: tCount(selection.selectedCount, 'selectedTab') })
        : noSelectionReason,
      keywords: ['close', 'selected', 'bulk', 'remove', 'zamknij', 'zaznaczone', 'usun', 'masowe'],
      icon: 'trash',
      badge: hasSelection ? String(selection.selectedCount) : undefined,
      badgeTone: hasSelection ? 'danger' : undefined,
      tone: 'danger',
      disabled: !hasSelection || busy,
      disabledReason: busy ? busyReason : noSelectionReason,
      run: () => ctx.onCloseSelected(),
    },
    {
      id: 'bulk-discard-selected',
      label: t('cmd.bulkDiscard.label'),
      description: !hasSelection
        ? noSelectionReason
        : selection.discardableCount === 0
          ? discardUnavailableReason
          : t('cmd.bulkDiscard.desc', { count: tCount(selection.discardableCount, 'tab') }),
      keywords: [
        'sleep',
        'discard',
        'suspend',
        'unload',
        'ram',
        'memory',
        'free',
        'hibernate',
        'selected',
        'bulk',
        'uspij',
        'pamiec',
        'zwolnij',
        'hibernuj',
        'zaznaczone',
      ],
      icon: 'moon',
      badge: selection.discardableCount > 0 ? String(selection.discardableCount) : undefined,
      disabled: !hasSelection || selection.discardableCount === 0 || busy,
      disabledReason: busy
        ? busyReason
        : !hasSelection
          ? noSelectionReason
          : discardUnavailableReason,
      run: () => ctx.onDiscardSelected(),
    },
    {
      id: 'bulk-group-selected',
      label: t('cmd.bulkGroup.label'),
      description: !hasSelection
        ? noSelectionReason
        : selection.groupableCount === 0
          ? t('toast.cannotGroupPinned')
          : t('cmd.bulkGroup.desc', { count: tCount(selection.groupableCount, 'tabNom') }),
      keywords: ['group', 'selected', 'bulk', 'grupuj', 'zaznaczone', 'grupa'],
      icon: 'folder',
      badge: selection.groupableCount > 0 ? String(selection.groupableCount) : undefined,
      disabled: !hasSelection || selection.groupableCount === 0 || busy,
      disabledReason: busy
        ? busyReason
        : !hasSelection
          ? noSelectionReason
          : t('toast.cannotGroupPinned'),
      run: () => ctx.onGroupSelected(),
    },
    {
      id: 'bulk-move-new-window',
      label: t('cmd.bulkMoveNewWindow.label'),
      description: hasSelection
        ? t('cmd.bulkMoveNewWindow.desc', { count: tCount(selection.selectedCount, 'tab') })
        : noSelectionReason,
      keywords: [
        'move',
        'detach',
        'new',
        'window',
        'selected',
        'bulk',
        'przenieś',
        'nowe',
        'okno',
        'zaznaczone',
      ],
      icon: 'external',
      disabled: !hasSelection || busy,
      disabledReason: busy ? busyReason : noSelectionReason,
      run: () => ctx.onMoveSelectedToNewWindow(),
    },
    {
      id: 'save-close-selected',
      label: t('cmd.saveCloseSelected.label'),
      description: !hasSelection
        ? noSelectionReason
        : selection.saveableCount === 0
          ? t('toast.incognitoCannotSave')
          : t('cmd.saveCloseSelected.desc', {
              count: tCount(selection.saveableCount, 'selectedTab'),
            }),
      keywords: [
        'save',
        'close',
        'session',
        'stash',
        'zapisz',
        'odloz',
        'zamknij',
        'sesja',
        'zaznaczone',
      ],
      icon: 'bookmark-plus',
      disabled: !hasSelection || selection.saveableCount === 0 || busy,
      disabledReason: busy
        ? busyReason
        : !hasSelection
          ? noSelectionReason
          : t('toast.incognitoCannotSave'),
      run: () => ctx.onSaveAndCloseSelected(),
    },
    {
      id: 'save-window-session',
      label: t('cmd.saveWindowSession.label'),
      description:
        saveableWindowTabCount > 0
          ? t('cmd.saveWindowSession.desc', { count: tCount(saveableWindowTabCount, 'tab') })
          : t('cmd.saveWindowSession.empty'),
      keywords: ['save', 'window', 'session', 'snapshot', 'zapisz', 'okno', 'sesja'],
      icon: 'bookmark-plus',
      disabled: saveableWindowTabCount === 0 || busy,
      disabledReason: busy ? busyReason : t('cmd.saveWindowSession.empty'),
      run: () => ctx.onSaveWindowSession(targetWindowId),
    },
    {
      id: 'replace-window-with-session',
      label: t('cmd.replaceWindow.label'),
      description:
        saveableWindowTabCount > 0 && !isIncognitoWindow
          ? t('cmd.replaceWindow.desc', { count: tCount(saveableWindowTabCount, 'tab') })
          : t('cmd.replaceWindow.empty'),
      keywords: [
        'replace',
        'archive',
        'stash',
        'window',
        'session',
        'close',
        'zamień',
        'archiwizuj',
        'okno',
        'sesja',
        'zamknij',
      ],
      icon: 'archive',
      disabled: saveableWindowTabCount === 0 || isIncognitoWindow || busy,
      disabledReason: busy
        ? busyReason
        : isIncognitoWindow
          ? t('toast.incognitoCannotSave')
          : t('cmd.replaceWindow.empty'),
      run: () => ctx.onReplaceWindowWithSession(targetWindowId),
    },
    {
      id: 'rename-current-window',
      label: t('cmd.renameWindow.label'),
      description: currentWindowCustomName
        ? t('cmd.renameWindow.descNamed', { name: currentWindowCustomName })
        : t('cmd.renameWindow.desc'),
      keywords: [
        'window',
        'name',
        'rename',
        'label',
        'title',
        'okno',
        'nazwa',
        'nazwij',
        'zmień',
        'etykieta',
      ],
      icon: 'pencil',
      disabled: targetWindowId === undefined || busy,
      disabledReason: busy ? busyReason : t('cmd.reason.noWindow'),
      run: () => {
        if (targetWindowId !== undefined) {
          ctx.onStartRenameWindow(targetWindowId);
        }
      },
    },
    {
      id: 'clear-window-name',
      label: t('cmd.clearWindowName.label'),
      description: currentWindowCustomName
        ? t('cmd.clearWindowName.desc', { name: currentWindowCustomName })
        : t('cmd.clearWindowName.empty'),
      keywords: ['window', 'name', 'clear', 'remove', 'reset', 'okno', 'nazwa', 'usuń', 'wyczyść'],
      icon: 'x',
      disabled: targetWindowId === undefined || !currentWindowCustomName || busy,
      disabledReason: busy ? busyReason : t('cmd.clearWindowName.empty'),
      run: () => {
        if (targetWindowId !== undefined && currentWindowCustomName) {
          ctx.onClearWindowName(targetWindowId);
        }
      },
    },
    {
      id: 'sort-window-domain',
      label: t('cmd.sortDomain.label'),
      description: canSortWindow
        ? t('cmd.sortDomain.desc', { count: tCount(sortableWindowTabCount, 'tab') })
        : t('cmd.sort.empty'),
      keywords: [
        'sort',
        'order',
        'domain',
        'site',
        'url',
        'window',
        'sortuj',
        'kolejność',
        'domena',
        'strona',
        'okno',
      ],
      icon: 'globe',
      disabled: !canSortWindow || busy,
      disabledReason: busy ? busyReason : t('cmd.sort.empty'),
      run: () => {
        if (targetWindowId !== undefined) {
          ctx.onSortWindowTabs(targetWindowId, 'domain', 'asc');
        }
      },
    },
    {
      id: 'sort-window-title',
      label: t('cmd.sortTitle.label'),
      description: canSortWindow
        ? t('cmd.sortTitle.desc', { count: tCount(sortableWindowTabCount, 'tab') })
        : t('cmd.sort.empty'),
      keywords: [
        'sort',
        'order',
        'title',
        'alpha',
        'alphabetical',
        'window',
        'sortuj',
        'kolejność',
        'tytuł',
        'alfabetycznie',
        'okno',
      ],
      icon: 'list',
      disabled: !canSortWindow || busy,
      disabledReason: busy ? busyReason : t('cmd.sort.empty'),
      run: () => {
        if (targetWindowId !== undefined) {
          ctx.onSortWindowTabs(targetWindowId, 'title', 'asc');
        }
      },
    },
    {
      id: 'sort-window-recent',
      label: t('cmd.sortRecent.label'),
      description: canSortWindow ? t('cmd.sortRecent.desc') : t('cmd.sort.empty'),
      keywords: [
        'sort',
        'order',
        'recent',
        'mru',
        'last',
        'accessed',
        'used',
        'sortuj',
        'kolejność',
        'ostatnie',
        'ostatnio',
        'używane',
      ],
      icon: 'clock',
      disabled: !canSortWindow || busy,
      disabledReason: busy ? busyReason : t('cmd.sort.empty'),
      run: () => {
        if (targetWindowId !== undefined) {
          ctx.onSortWindowTabs(targetWindowId, 'lastAccessed', 'desc');
        }
      },
    },
    {
      id: 'sort-window-oldest',
      label: t('cmd.sortOldest.label'),
      description: canSortWindow ? t('cmd.sortOldest.desc') : t('cmd.sort.empty'),
      keywords: [
        'sort',
        'order',
        'oldest',
        'lru',
        'stale',
        'unused',
        'sortuj',
        'kolejność',
        'najstarsze',
        'najdawniej',
        'nieużywane',
      ],
      icon: 'history',
      disabled: !canSortWindow || busy,
      disabledReason: busy ? busyReason : t('cmd.sort.empty'),
      run: () => {
        if (targetWindowId !== undefined) {
          ctx.onSortWindowTabs(targetWindowId, 'lastAccessed', 'asc');
        }
      },
    },
    {
      id: 'pin-latest-session',
      label: latestSavedSession?.pinned
        ? t('cmd.pinLatestSession.unpinLabel')
        : t('cmd.pinLatestSession.pinLabel'),
      description: latestSavedSession
        ? latestSavedSession.pinned
          ? t('cmd.pinLatestSession.unpinDesc', { title: latestSavedSession.title })
          : t('cmd.pinLatestSession.pinDesc', { title: latestSavedSession.title })
        : t('cmd.pinLatestSession.empty'),
      keywords: [
        'pin',
        'unpin',
        'session',
        'saved',
        'latest',
        'keep',
        'przypnij',
        'odepnij',
        'sesja',
        'zapisana',
        'ostatnia',
      ],
      icon: latestSavedSession?.pinned ? 'pin-off' : 'pin',
      disabled: !latestSavedSession || busy,
      disabledReason: busy ? busyReason : t('cmd.pinLatestSession.empty'),
      run: () => {
        if (latestSavedSession) {
          ctx.onTogglePinSavedSession(latestSavedSession.id, !latestSavedSession.pinned);
        }
      },
    },
    {
      id: 'bulk-pin-selected',
      label: selection.allSelectedPinned ? t('cmd.bulkPin.unpinLabel') : t('cmd.bulkPin.pinLabel'),
      description: hasSelection
        ? selection.allSelectedPinned
          ? t('cmd.bulkPin.unpinDesc', { count: tCount(selection.selectedCount, 'tab') })
          : t('cmd.bulkPin.pinDesc', { count: tCount(selection.selectedCount, 'tab') })
        : noSelectionReason,
      keywords: ['pin', 'unpin', 'selected', 'bulk', 'przypnij', 'odepnij', 'zaznaczone'],
      icon: selection.allSelectedPinned ? 'pin-off' : 'pin',
      disabled: !hasSelection || busy,
      disabledReason: busy ? busyReason : noSelectionReason,
      run: () => ctx.onTogglePinSelected(),
    },
    {
      id: 'bulk-copy-urls',
      label: t('cmd.bulkCopyUrls.label'),
      description: hasSelection
        ? t('cmd.bulkCopyUrls.desc', { count: tCount(selection.selectedCount, 'url') })
        : noSelectionReason,
      keywords: ['copy', 'url', 'links', 'clipboard', 'kopiuj', 'adresy', 'linki', 'schowek'],
      icon: 'link',
      disabled: !hasSelection,
      disabledReason: noSelectionReason,
      run: () => ctx.onCopySelectedUrls(),
    },
    {
      id: 'bulk-copy-markdown',
      label: t('cmd.bulkCopyMd.label'),
      description: hasSelection
        ? t('cmd.bulkCopyMd.desc', { count: tCount(selection.selectedCount, 'tab') })
        : noSelectionReason,
      keywords: ['copy', 'markdown', 'md', 'export', 'kopiuj', 'lista', 'schowek'],
      icon: 'file-text',
      disabled: !hasSelection,
      disabledReason: noSelectionReason,
      run: () => ctx.onCopySelectedMarkdown(),
    },
    {
      id: 'bulk-export-json',
      label: t('cmd.bulkExportJson.label'),
      description: hasSelection
        ? t('cmd.bulkExportJson.desc', { count: tCount(selection.selectedCount, 'selectedTab') })
        : noSelectionReason,
      keywords: ['export', 'selected', 'json', 'download', 'eksportuj', 'zaznaczone', 'pobierz'],
      icon: 'file-json',
      disabled: !hasSelection,
      disabledReason: noSelectionReason,
      run: () => ctx.onExportTabs('selected', 'json'),
    },
    {
      id: 'export-tabs-markdown',
      label: t('cmd.exportTabsMd.label'),
      description:
        data.allTabs.length > 0
          ? t('cmd.exportTabsMd.desc', { count: tCount(data.allTabs.length, 'openTab') })
          : t('cmd.exportTabs.empty'),
      keywords: ['export', 'markdown', 'md', 'tabs', 'download', 'eksportuj', 'karty', 'pobierz'],
      icon: 'download',
      disabled: data.allTabs.length === 0,
      disabledReason: t('cmd.exportTabs.empty'),
      run: () => ctx.onExportTabs('all', 'markdown'),
    },
    {
      id: 'export-tabs-urls',
      label: t('cmd.exportTabsUrls.label'),
      description:
        data.allTabs.length > 0
          ? t('cmd.exportTabsUrls.desc', { count: tCount(data.allTabs.length, 'url') })
          : t('cmd.exportTabs.empty'),
      keywords: ['export', 'url', 'txt', 'links', 'download', 'eksportuj', 'adresy', 'pobierz'],
      icon: 'download',
      disabled: data.allTabs.length === 0,
      disabledReason: t('cmd.exportTabs.empty'),
      run: () => ctx.onExportTabs('all', 'urls'),
    },
    {
      id: 'export-tabs-json',
      label: t('cmd.exportTabsJson.label'),
      description:
        data.allTabs.length > 0
          ? t('cmd.exportTabsJson.desc', { count: tCount(data.allTabs.length, 'openTab') })
          : t('cmd.exportTabs.empty'),
      keywords: ['export', 'json', 'tabs', 'download', 'backup', 'eksportuj', 'karty', 'pobierz'],
      icon: 'file-json',
      disabled: data.allTabs.length === 0,
      disabledReason: t('cmd.exportTabs.empty'),
      run: () => ctx.onExportTabs('all', 'json'),
    },
    {
      id: 'export-duplicates-markdown',
      label: t('cmd.exportDupMd.label'),
      description:
        effectiveGroups.length > 0
          ? t('cmd.exportDupMd.desc', {
              count: tCount(effectiveGroups.length, 'duplicateGroup'),
            })
          : t('cmd.exportDup.empty'),
      keywords: ['export', 'duplicates', 'markdown', 'md', 'eksportuj', 'duplikaty', 'pobierz'],
      icon: 'download',
      disabled: effectiveGroups.length === 0,
      disabledReason: t('cmd.exportDup.empty'),
      run: () => ctx.onExportTabs('duplicates', 'markdown'),
    },
    {
      id: 'export-duplicates-json',
      label: t('cmd.exportDupJson.label'),
      description:
        effectiveGroups.length > 0
          ? t('cmd.exportDupJson.desc', {
              count: tCount(effectiveGroups.length, 'duplicateGroup'),
            })
          : t('cmd.exportDup.empty'),
      keywords: ['export', 'duplicates', 'json', 'eksportuj', 'duplikaty', 'pobierz'],
      icon: 'file-json',
      disabled: effectiveGroups.length === 0,
      disabledReason: t('cmd.exportDup.empty'),
      run: () => ctx.onExportTabs('duplicates', 'json'),
    },
    {
      id: 'export-sessions-json',
      label: t('cmd.exportSessionsJson.label'),
      description:
        savedSessionCount > 0
          ? t('cmd.exportSessionsJson.desc', {
              count: tCount(savedSessionCount, 'savedSession'),
            })
          : t('cmd.exportSessions.empty'),
      keywords: [
        'export',
        'sessions',
        'saved',
        'json',
        'backup',
        'download',
        'eksportuj',
        'sesje',
        'zapisane',
        'kopia',
        'pobierz',
      ],
      icon: 'file-json',
      disabled: savedSessionCount === 0,
      disabledReason: t('cmd.exportSessions.empty'),
      run: () => ctx.onExportSessions('json'),
    },
    {
      id: 'export-sessions-onetab',
      label: t('cmd.exportSessionsOneTab.label'),
      description:
        savedSessionCount > 0
          ? t('cmd.exportSessionsOneTab.desc', {
              count: tCount(savedSessionCount, 'savedSession'),
            })
          : t('cmd.exportSessions.empty'),
      keywords: [
        'export',
        'sessions',
        'saved',
        'onetab',
        'txt',
        'download',
        'eksportuj',
        'sesje',
        'zapisane',
        'pobierz',
      ],
      icon: 'download',
      disabled: savedSessionCount === 0,
      disabledReason: t('cmd.exportSessions.empty'),
      run: () => ctx.onExportSessions('onetab'),
    },
    {
      id: 'export-sessions-urls',
      label: t('cmd.exportSessionsUrls.label'),
      description:
        savedSessionCount > 0
          ? t('cmd.exportSessionsUrls.desc', {
              count: tCount(savedSessionCount, 'savedSessionGen'),
            })
          : t('cmd.exportSessions.empty'),
      keywords: [
        'export',
        'sessions',
        'saved',
        'urls',
        'links',
        'txt',
        'download',
        'eksportuj',
        'sesje',
        'zapisane',
        'adresy',
        'linki',
        'pobierz',
      ],
      icon: 'download',
      disabled: savedSessionCount === 0,
      disabledReason: t('cmd.exportSessions.empty'),
      run: () => ctx.onExportSessions('urls'),
    },
    {
      id: 'import-sessions',
      label: t('cmd.importSessions.label'),
      description: isSidePanel
        ? t('cmd.importSessions.sidePanelDesc')
        : t('cmd.importSessions.popupDesc'),
      keywords: [
        'import',
        'sessions',
        'saved',
        'onetab',
        'json',
        'urls',
        'markdown',
        'restore',
        'backup',
        'importuj',
        'wczytaj',
        'sesje',
        'zapisane',
        'kopia',
      ],
      icon: 'upload',
      disabled: busy,
      disabledReason: busy ? busyReason : undefined,
      run: () => ctx.onImportSessions(),
    },
    {
      id: 'open-options',
      label: t('cmd.openOptions.label'),
      description: t('cmd.openOptions.desc'),
      keywords: [
        'settings',
        'options',
        'preferences',
        'ustawienia',
        'opcje',
        'konfiguracja',
        'whitelist',
      ],
      icon: 'settings',
      run: () => ctx.onOpenOptions(),
    },
  ];
}

export function filterCommands(commands: CommandItem[], rawQuery: string): FilteredCommandItem[] {
  const trimmedStart = rawQuery.trimStart();
  const query = trimmedStart.startsWith('>') ? trimmedStart.slice(1).trimStart() : trimmedStart;
  const prepared = prepareFuzzyQuery(query);

  if (prepared.tokens.length === 0) {
    const enabled = commands.filter((c) => !c.disabled);
    const disabled = commands.filter((c) => c.disabled);
    return [...enabled, ...disabled].map((command) => ({
      command,
      score: 0,
      labelIndices: [],
      descIndices: [],
    }));
  }

  const results: FilteredCommandItem[] = [];
  for (const command of commands) {
    const match = fuzzyMatchFields(prepared, [
      { text: command.label, weight: 1.4 },
      { text: command.keywords.join(' '), weight: 1.1 },
      { text: command.description, weight: 0.9 },
    ]);
    if (!match) continue;

    results.push({
      command,
      score: match.score,
      labelIndices: match.fieldIndices[0] ?? [],
      descIndices: match.fieldIndices[2] ?? [],
    });
  }

  // Always keep actionable commands above disabled ones, then rank by score.
  results.sort((a, b) => {
    const aDisabled = Boolean(a.command.disabled);
    const bDisabled = Boolean(b.command.disabled);
    if (aDisabled !== bDisabled) {
      return aDisabled ? 1 : -1;
    }
    return b.score - a.score;
  });

  return results;
}

export function getDefaultCommandIndex(items: CommandItem[]): number {
  if (items.length === 0) return -1;
  const firstEnabled = items.findIndex((item) => !item.disabled);
  return firstEnabled >= 0 ? firstEnabled : 0;
}

export function getNextCommandIndex(
  items: CommandItem[],
  currentIndex: number,
  direction: 'down' | 'up'
): number {
  if (items.length === 0) return -1;
  const base = currentIndex >= 0 ? currentIndex : getDefaultCommandIndex(items);
  if (direction === 'down') {
    return Math.min(items.length - 1, base + 1);
  }
  return Math.max(0, base - 1);
}
