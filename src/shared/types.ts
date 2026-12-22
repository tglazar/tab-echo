export const WINDOW_ID_NONE = -1;
export const SESSION_UNDO_KEY = 'tabecho_undo_batches';
export const POPUP_CACHE_KEY = 'tabecho_popup_cache_v1';

export type UrlMatchMode = 'exact' | 'ignore-hash' | 'strip-tracking' | 'ignore-query';

export type DedupScope = 'window' | 'tab-group' | 'all-windows';

export type KeepStrategy = 'active-or-oldest' | 'active-or-newest' | 'oldest' | 'newest';

export interface AutoDedupSettings {
  enabled: boolean;
  focusExisting: boolean;
}

export interface DomainGroupingSettings {
  enabled: boolean;
  minTabsPerDomain: number;
  collapseGroups: boolean;
}

export type ThemeMode = 'system' | 'light' | 'dark';

export type DensityMode = 'comfortable' | 'compact';

export type OpenSurface = 'popup' | 'sidepanel';

export interface TabEchoSettings {
  theme: ThemeMode;
  density: DensityMode;
  openSurface: OpenSurface;
  matchMode: UrlMatchMode;
  scope: DedupScope;
  keepStrategy: KeepStrategy;
  protectPinned: boolean;
  protectAudible: boolean;
  whitelistDomains: string[];
  autoDedup: AutoDedupSettings;
  domainGrouping: DomainGroupingSettings;
}

export interface TabEchoSettingsPatch {
  theme?: ThemeMode;
  density?: DensityMode;
  openSurface?: OpenSurface;
  matchMode?: UrlMatchMode;
  scope?: DedupScope;
  keepStrategy?: KeepStrategy;
  protectPinned?: boolean;
  protectAudible?: boolean;
  whitelistDomains?: string[];
  autoDedup?: Partial<AutoDedupSettings>;
  domainGrouping?: Partial<DomainGroupingSettings>;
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
  incognito?: boolean;
  groupId: number;
  lastAccessed?: number;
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

export interface PopupStatePayload {
  settings: TabEchoSettings;
  currentWindowId: number;
  activeTabId: number | null;
  groups: DuplicateGroup[];
  totalDuplicateCount: number;
  allWindowsDuplicateCount: number;
  allTabs: TabSnapshot[];
  undoBatches?: UndoBatch[];
}

export interface ClosedTabRecord {
  id: string;
  url: string;
  title?: string;
  windowId: number;
  index: number;
  pinned: boolean;
  groupId: number;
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

export interface SetTabsPinnedResult {
  updatedCount: number;
  pinned: boolean;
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
  | { type: 'GROUP_TABS'; tabIds: number[]; title?: string }
  | { type: 'SET_TABS_PINNED'; tabIds: number[]; pinned: boolean }
  | { type: 'RESTORE_CLOSED_TABS'; batchId: string; recordIds?: string[]; windowId?: number }
  | { type: 'DELETE_UNDO_BATCH'; batchId: string; windowId?: number }
  | { type: 'CLEAR_UNDO_HISTORY'; windowId?: number }
  | { type: 'GET_EXPORT_DATA'; scope: 'all' | 'duplicates'; windowId?: number }
  | { type: 'SWITCH_TO_TAB'; tabId: number; windowId: number }
  | { type: 'GROUP_BY_DOMAIN'; windowId?: number }
  | { type: 'UNGROUP_ALL'; windowId?: number }
  | { type: 'UPDATE_SETTINGS'; patch: TabEchoSettingsPatch }
  | { type: 'RESET_SETTINGS' };

export type ExtensionResponse<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

export const THEME_MODE_LABELS: Record<ThemeMode, string> = {
  system: 'Systemowy',
  light: 'Jasny',
  dark: 'Ciemny',
};

export const DENSITY_MODE_LABELS: Record<DensityMode, string> = {
  comfortable: 'Wygodny',
  compact: 'Kompaktowy',
};

export const OPEN_SURFACE_LABELS: Record<OpenSurface, string> = {
  popup: 'Popup',
  sidepanel: 'Panel boczny',
};

export const SCOPE_LABELS: Record<DedupScope, string> = {
  window: 'Bieżące okno',
  'tab-group': 'W obrębie grup kart',
  'all-windows': 'Wszystkie okna',
};

export const KEEP_STRATEGY_LABELS: Record<KeepStrategy, string> = {
  'active-or-oldest': 'Aktywna lub najstarsza (z lewej)',
  'active-or-newest': 'Aktywna lub najnowsza (z prawej)',
  oldest: 'Najstarsza (z lewej)',
  newest: 'Najnowsza (z prawej)',
};
