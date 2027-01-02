export const WINDOW_ID_NONE = -1;
export const SPLIT_VIEW_ID_NONE = -1;
export const SESSION_UNDO_KEY = 'tabecho_undo_batches';
export const SESSION_IGNORED_GROUPS_KEY = 'tabecho_ignored_groups_v1';
export const SESSION_WINDOW_NAMES_KEY = 'tabecho_window_names_v1';
export const SESSION_SORT_UNDO_KEY = 'tabecho_sort_undo_v1';
export const MAX_SORT_UNDO_ENTRIES = 5;
export const MAX_WINDOW_NAME_LEN = 48;
export const MAX_STORED_WINDOW_NAMES = 100;
export const MAX_IGNORED_GROUPS = 100;
export const LOCAL_SAVED_SESSIONS_KEY = 'tabecho_saved_sessions_v1';
export const LOCAL_AUTO_SNAPSHOTS_KEY = 'tabecho_auto_snapshots_v1';
export const SESSION_STARTUP_AT_KEY = 'tabecho_startup_at_v1';
export const AUTO_SNAPSHOT_ALARM = 'tabecho_auto_snapshot';
export const DEFAULT_AUTO_SNAPSHOT_INTERVAL_MINUTES = 30;
export const DEFAULT_MAX_AUTO_SNAPSHOTS = 20;
export const MIN_AUTO_SNAPSHOTS = 5;
export const MAX_AUTO_SNAPSHOTS_LIMIT = 50;
export const MAX_WINDOWS_PER_SNAPSHOT = 30;
export const MAX_TABS_PER_SNAPSHOT = 500;
export const MAX_AUTO_SNAPSHOTS_BYTES = 2 * 1024 * 1024;
export const MAX_SESSION_TITLE_LEN = 80;
export const MAX_GROUP_TITLE_LEN = 64;
export const MAX_TABS_PER_SESSION = 200;
export const MAX_SAVED_SESSIONS = 200;
export const DEFAULT_LAZY_RESTORE_THRESHOLD = 40;
export const POPUP_CACHE_KEY = 'tabecho_popup_cache_v1';
export const MAX_DOMAIN_QUERY_RULES = 50;
export const MAX_KEEP_PARAMS_PER_RULE = 20;

export type DomainQueryPresetId = 'youtube' | 'google' | 'google-docs' | 'notion';

export interface DomainQueryRule {
  domain: string;
  keepParams: string[];
  enabled: boolean;
}

export interface NormalizeUrlOptions {
  domainQueryRules?: readonly DomainQueryRule[];
}

export type TabGroupColor =
  | 'grey'
  | 'blue'
  | 'red'
  | 'yellow'
  | 'green'
  | 'pink'
  | 'purple'
  | 'cyan'
  | 'orange';

export type UrlMatchMode = 'exact' | 'ignore-hash' | 'strip-tracking' | 'ignore-query';

export type DedupScope = 'window' | 'tab-group' | 'all-windows';

export type KeepStrategy =
  | 'active-or-oldest'
  | 'active-or-newest'
  | 'last-accessed'
  | 'oldest'
  | 'newest';

export interface AutoDedupSettings {
  enabled: boolean;
  focusExisting: boolean;
}

export interface DomainGroupingSettings {
  enabled: boolean;
  minTabsPerDomain: number;
  collapseGroups: boolean;
}

export type AutoSnapshotIntervalMinutes = 15 | 30 | 60;

export type AutoSnapshotReason = 'auto' | 'manual';

export interface AutoSnapshotSettings {
  enabled: boolean;
  intervalMinutes: AutoSnapshotIntervalMinutes;
  maxSnapshots: number;
}

export interface AutoSnapshotWindow {
  tabs: SavedSessionTab[];
  groups?: SavedSessionGroup[];
  customName?: string;
}

export interface AutoSnapshot {
  id: string;
  createdAt: number;
  reason: AutoSnapshotReason;
  signature: string;
  windowCount: number;
  tabCount: number;
  windows: AutoSnapshotWindow[];
}

export type CaptureAutoSnapshotStatus =
  | 'saved'
  | 'refreshed'
  | 'unchanged'
  | 'empty'
  | 'skipped_disabled'
  | 'skipped_startup_guard'
  | 'quota_error';

export interface CaptureAutoSnapshotResult {
  status: CaptureAutoSnapshotStatus;
  snapshot?: AutoSnapshot;
}

export interface DeleteAutoSnapshotResult {
  deleted?: AutoSnapshot;
}

export interface RestoreAutoSnapshotResult {
  restoredCount: number;
  skippedCount: number;
  discardedCount: number;
  focusedExisting: boolean;
  windowsCreated: number;
  allAlreadyOpen?: boolean;
  lazyRestored?: boolean;
  error?: string;
}

export interface PromoteAutoSnapshotResult {
  createdSessions: SavedSession[];
  createdCount: number;
  truncatedTabCount: number;
  skipped?: boolean;
  error?: string;
}

export type ThemeMode = 'system' | 'light' | 'dark';

export type LanguageMode = 'system' | 'en' | 'pl';

export type DensityMode = 'comfortable' | 'compact';

export type OpenSurface = 'popup' | 'sidepanel';

export interface TabEchoSettings {
  language: LanguageMode;
  theme: ThemeMode;
  density: DensityMode;
  openSurface: OpenSurface;
  matchMode: UrlMatchMode;
  scope: DedupScope;
  keepStrategy: KeepStrategy;
  protectPinned: boolean;
  protectAudible: boolean;
  protectSplitView: boolean;
  skipAlreadyOpenOnRestore: boolean;
  lazyRestoreOnLargeSessions: boolean;
  whitelistDomains: string[];
  domainQueryRules: DomainQueryRule[];
  autoDedup: AutoDedupSettings;
  domainGrouping: DomainGroupingSettings;
  autoSnapshot: AutoSnapshotSettings;
}

export interface TabEchoSettingsPatch {
  language?: LanguageMode;
  theme?: ThemeMode;
  density?: DensityMode;
  openSurface?: OpenSurface;
  matchMode?: UrlMatchMode;
  scope?: DedupScope;
  keepStrategy?: KeepStrategy;
  protectPinned?: boolean;
  protectAudible?: boolean;
  protectSplitView?: boolean;
  skipAlreadyOpenOnRestore?: boolean;
  lazyRestoreOnLargeSessions?: boolean;
  whitelistDomains?: string[];
  domainQueryRules?: DomainQueryRule[];
  autoDedup?: Partial<AutoDedupSettings>;
  domainGrouping?: Partial<DomainGroupingSettings>;
  autoSnapshot?: Partial<AutoSnapshotSettings>;
}

export interface TabSnapshot {
  id: number;
  windowId: number;
  index: number;
  url: string;
  title: string;
  favIconUrl?: string;
  active: boolean;
  pinned: boolean;
  audible: boolean;
  discarded?: boolean;
  frozen?: boolean;
  incognito?: boolean;
  groupId: number;
  splitViewId?: number;
  lastAccessed?: number;
}

export interface TabGroupSnapshot {
  id: number;
  windowId: number;
  title: string;
  color: TabGroupColor;
  collapsed: boolean;
}

export interface DuplicateGroup {
  key: string;
  displayUrl: string;
  hostname: string;
  tabs: TabSnapshot[];
  keeperId: number;
  closableIds: number[];
  protectedIds: number[];
  windowIds: number[];
}

export type UndoBatchSource = 'duplicates' | 'bulk' | 'single';

export interface SavedSessionGroup {
  id: string;
  title?: string;
  color: TabGroupColor;
  collapsed: boolean;
}

export interface SavedSessionTab {
  id: string;
  url: string;
  title?: string;
  pinned: boolean;
  groupKey?: string;
}

export interface SavedSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  tabs: SavedSessionTab[];
  groups?: SavedSessionGroup[];
  pinned?: boolean;
}

export interface SaveSessionResult {
  session?: SavedSession;
  closedCount: number;
  skippedIncognitoCount: number;
  truncatedTabCount?: number;
  limitReachedPinned?: boolean;
  closedWindow?: boolean;
  replacedWithNewTab?: boolean;
  previousWindowName?: string;
}

export interface UndoReplaceWindowSessionResult {
  restoredCount: number;
  deletedSession: boolean;
  windowsCreated: number;
}

export interface RestoreSavedSessionResult {
  restoredCount: number;
  skippedOpenCount?: number;
  focusedExisting?: boolean;
  allAlreadyOpen?: boolean;
  discardedCount?: number;
  lazyRestored?: boolean;
}

export interface DeleteSavedSessionResult {
  deleted?: SavedSession;
}

export interface ImportSavedSessionsResult {
  importedSessionIds: string[];
  importedCount: number;
  importedTabCount: number;
  skippedDuplicateCount: number;
  truncatedSessionCount: number;
  truncatedTabCount?: number;
}

export interface IgnoredDuplicateGroupRecord {
  key: string;
  displayUrl: string;
  hostname: string;
  createdAt: number;
  incognito?: boolean;
}

export interface CloseDomainTabsResult {
  domain: string;
  closedCount: number;
  protectedCount: number;
  undoBatchId?: string;
}

export interface ProfileWindowSummary {
  id: number;
  tabCount: number;
}

export interface PopupStatePayload {
  settings: TabEchoSettings;
  currentWindowId: number;
  activeTabId: number | null;
  groups: DuplicateGroup[];
  totalDuplicateCount: number;
  allWindowsDuplicateCount: number;
  allTabs: TabSnapshot[];
  undoBatches?: UndoBatch[];
  savedSessions?: SavedSession[];
  autoSnapshots?: AutoSnapshot[];
  ignoredGroups?: IgnoredDuplicateGroupRecord[];
  tabGroups?: TabGroupSnapshot[];
  windowNames?: Record<number, string>;
  profileWindows?: ProfileWindowSummary[];
  profileTabGroups?: TabGroupSnapshot[];
  profileWindowNames?: Record<number, string>;
}

export interface SetWindowNameResult {
  windowId: number;
  name: string | null;
}

export type TabSortBy = 'domain' | 'title' | 'lastAccessed';
export type TabSortDirection = 'asc' | 'desc';

export interface SortTabsResult {
  movedCount: number;
  undoId?: string;
  alreadySorted?: boolean;
}

export interface UndoSortTabsResult {
  restoredCount: number;
}

export interface ClosedTabRecord {
  id: string;
  url: string;
  title?: string;
  windowId: number;
  index: number;
  pinned: boolean;
  groupId: number;
  splitViewId?: number;
  incognito?: boolean;
}

export interface UndoBatch {
  id: string;
  createdAt: number;
  source?: UndoBatchSource;
  tabs: ClosedTabRecord[];
}

export interface RestoreClosedTabsResult {
  restoredCount: number;
}

export interface CloseTabResult {
  closedCount: number;
  undoBatchId?: string;
}

export type CloseTabsResult = CloseTabResult;

export interface GroupTabsResult {
  groupCount: number;
  tabCount: number;
  skippedPinnedCount: number;
}

export interface MoveTabsToWindowResult {
  movedCount: number;
  windowId?: number;
  skippedIncognitoMismatchCount: number;
}

export interface MoveTabsToGroupResult {
  movedCount: number;
  groupId?: number;
  skippedPinnedCount: number;
  skippedIncognitoMismatchCount: number;
}

export interface SetTabsPinnedResult {
  updatedCount: number;
  pinned: boolean;
}

export interface DiscardTabsResult {
  discardedCount: number;
  skippedActiveCount: number;
  skippedAlreadyDiscardedCount: number;
  failedCount: number;
}

export interface CloseDuplicatesResult {
  closedCount: number;
  protectedCount: number;
  undoBatchId?: string;
}

export interface HighlightTabsResult {
  highlightedCount: number;
  windowCount?: number;
}

export interface GroupByDomainResult {
  groupCount: number;
  tabCount: number;
}

export interface UngroupAllResult {
  ungroupedCount: number;
}

export type ExtensionMessage =
  | { type: 'GET_POPUP_STATE'; windowId?: number }
  | {
      type: 'HIGHLIGHT_GROUP_TABS';
      targets: Array<{ windowId: number; tabIds: number[] }>;
      focusWindowId?: number;
    }
  | {
      type: 'CLOSE_DUPLICATES';
      groupKey?: string;
      targetTabId?: number;
      keeperTabId?: number;
      keeperOverrides?: Record<string, number>;
    }
  | { type: 'CLOSE_TAB'; tabId: number }
  | { type: 'CLOSE_TABS'; tabIds: number[] }
  | { type: 'CLOSE_DOMAIN_TABS'; domain: string; windowId?: number }
  | {
      type: 'IGNORE_DUPLICATE_GROUP';
      groupKey: string;
      displayUrl: string;
      hostname: string;
      windowId?: number;
    }
  | { type: 'UNIGNORE_DUPLICATE_GROUP'; groupKey: string; windowId?: number }
  | { type: 'CLEAR_IGNORED_GROUPS'; windowId?: number }
  | { type: 'GROUP_TABS'; tabIds: number[]; title?: string }
  | { type: 'MOVE_TABS_TO_NEW_WINDOW'; tabIds: number[] }
  | { type: 'MOVE_TABS_TO_WINDOW'; tabIds: number[]; targetWindowId: number }
  | { type: 'MOVE_TABS_TO_GROUP'; tabIds: number[]; groupId: number }
  | { type: 'SET_TABS_PINNED'; tabIds: number[]; pinned: boolean }
  | { type: 'DISCARD_TABS'; tabIds: number[] }
  | { type: 'DISCARD_INACTIVE_TABS'; windowId?: number }
  | { type: 'RESTORE_CLOSED_TABS'; batchId: string; recordIds?: string[]; windowId?: number }
  | { type: 'DELETE_UNDO_BATCH'; batchId: string; windowId?: number }
  | { type: 'CLEAR_UNDO_HISTORY'; windowId?: number }
  | { type: 'SAVE_AND_CLOSE_TABS'; tabIds: number[]; title?: string; closeTabs?: boolean }
  | {
      type: 'SAVE_WINDOW_SESSION';
      windowId?: number;
      title?: string;
      closeTabs?: boolean;
      closeWindow?: boolean;
    }
  | {
      type: 'UNDO_REPLACE_WINDOW_SESSION';
      sessionId: string;
      closedWindow: boolean;
      replacedWithNewTab: boolean;
      previousWindowName?: string;
      targetWindowId?: number;
    }
  | {
      type: 'RESTORE_SAVED_SESSION';
      sessionId: string;
      tabIds?: string[];
      openInNewWindow?: boolean;
      windowId?: number;
      skipAlreadyOpen?: boolean;
      lazyRestore?: boolean;
    }
  | { type: 'RENAME_SAVED_SESSION'; sessionId: string; title: string }
  | { type: 'SET_SAVED_SESSION_PINNED'; sessionId: string; pinned: boolean }
  | { type: 'DELETE_SAVED_SESSION'; sessionId: string }
  | { type: 'DELETE_SAVED_SESSIONS'; sessionIds: string[] }
  | { type: 'REINSERT_SAVED_SESSION'; session: SavedSession }
  | { type: 'GET_SAVED_SESSIONS' }
  | { type: 'IMPORT_SAVED_SESSIONS'; sessions: SavedSession[]; preserveIds?: boolean }
  | { type: 'CAPTURE_AUTO_SNAPSHOT' }
  | { type: 'GET_AUTO_SNAPSHOTS' }
  | { type: 'DELETE_AUTO_SNAPSHOT'; snapshotId: string }
  | { type: 'REINSERT_AUTO_SNAPSHOT'; snapshot: AutoSnapshot }
  | { type: 'CLEAR_AUTO_SNAPSHOTS' }
  | {
      type: 'RESTORE_AUTO_SNAPSHOT';
      snapshotId: string;
      windowIndex?: number;
      tabId?: string;
      target?: 'new-window' | 'current-window';
      windowId?: number;
      skipAlreadyOpen?: boolean;
      lazyRestore?: boolean;
    }
  | {
      type: 'PROMOTE_AUTO_SNAPSHOT';
      snapshotId: string;
      windowIndex?: number;
      title?: string;
    }
  | { type: 'GET_EXPORT_DATA'; scope: 'all' | 'duplicates'; windowId?: number }
  | { type: 'SWITCH_TO_TAB'; tabId: number; windowId: number }
  | { type: 'SET_WINDOW_NAME'; windowId: number; name: string }
  | {
      type: 'SORT_TABS';
      windowId: number;
      groupId?: number;
      sortBy: TabSortBy;
      direction?: TabSortDirection;
    }
  | { type: 'UNDO_SORT_TABS'; undoId: string; windowId?: number }
  | { type: 'GROUP_BY_DOMAIN'; windowId?: number }
  | { type: 'UNGROUP_ALL'; windowId?: number }
  | { type: 'UPDATE_SETTINGS'; patch: TabEchoSettingsPatch }
  | { type: 'RESET_SETTINGS' };

export type ExtensionResponse<T = unknown> = { ok: true; data: T } | { ok: false; error: string };
