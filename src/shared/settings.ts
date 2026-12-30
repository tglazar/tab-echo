import {
  getDefaultDomainQueryRules,
  normalizeDomainQueryRules,
  stripWwwPrefix,
} from './domain-rules';
import {
  DEFAULT_AUTO_SNAPSHOT_INTERVAL_MINUTES,
  DEFAULT_MAX_AUTO_SNAPSHOTS,
  MAX_AUTO_SNAPSHOTS_LIMIT,
  MIN_AUTO_SNAPSHOTS,
  type AutoSnapshotIntervalMinutes,
  type DedupScope,
  type DensityMode,
  type KeepStrategy,
  type LanguageMode,
  type OpenSurface,
  type TabEchoSettings,
  type TabEchoSettingsPatch,
  type ThemeMode,
  type UrlMatchMode,
} from './types';

export const STORAGE_KEY = 'tabecho_settings';

export const DEFAULT_SETTINGS: TabEchoSettings = {
  language: 'system',
  theme: 'system',
  density: 'comfortable',
  openSurface: 'popup',
  matchMode: 'exact',
  scope: 'window',
  keepStrategy: 'active-or-oldest',
  protectPinned: true,
  protectAudible: true,
  protectSplitView: true,
  skipAlreadyOpenOnRestore: true,
  lazyRestoreOnLargeSessions: true,
  whitelistDomains: [],
  domainQueryRules: getDefaultDomainQueryRules(),
  autoDedup: {
    enabled: false,
    focusExisting: true,
  },
  domainGrouping: {
    enabled: false,
    minTabsPerDomain: 2,
    collapseGroups: false,
  },
  autoSnapshot: {
    enabled: false,
    intervalMinutes: DEFAULT_AUTO_SNAPSHOT_INTERVAL_MINUTES,
    maxSnapshots: DEFAULT_MAX_AUTO_SNAPSHOTS,
  },
};

export const VALID_LANGUAGES: ReadonlySet<LanguageMode> = new Set<LanguageMode>([
  'system',
  'en',
  'pl',
]);

export const VALID_THEMES: ReadonlySet<ThemeMode> = new Set<ThemeMode>(['system', 'light', 'dark']);

export const VALID_DENSITIES: ReadonlySet<DensityMode> = new Set<DensityMode>([
  'comfortable',
  'compact',
]);

export const VALID_OPEN_SURFACES: ReadonlySet<OpenSurface> = new Set<OpenSurface>([
  'popup',
  'sidepanel',
]);

export const VALID_MATCH_MODES: ReadonlySet<UrlMatchMode> = new Set<UrlMatchMode>([
  'exact',
  'ignore-hash',
  'strip-tracking',
  'ignore-query',
]);

export const VALID_SCOPES: ReadonlySet<DedupScope> = new Set<DedupScope>([
  'window',
  'tab-group',
  'all-windows',
]);

export const VALID_KEEP_STRATEGIES: ReadonlySet<KeepStrategy> = new Set<KeepStrategy>([
  'active-or-oldest',
  'active-or-newest',
  'last-accessed',
  'oldest',
  'newest',
]);

export const VALID_AUTO_SNAPSHOT_INTERVALS: ReadonlySet<AutoSnapshotIntervalMinutes> =
  new Set<AutoSnapshotIntervalMinutes>([15, 30, 60]);

export function clampMinTabs(value: unknown): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 2;
  return Math.min(Math.max(num, 2), 20);
}

export function clampMaxAutoSnapshots(value: unknown): number {
  const num =
    typeof value === 'number' && Number.isFinite(value)
      ? Math.round(value)
      : DEFAULT_MAX_AUTO_SNAPSHOTS;
  return Math.min(Math.max(num, MIN_AUTO_SNAPSHOTS), MAX_AUTO_SNAPSHOTS_LIMIT);
}

export function normalizeDomainEntry(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  const candidate = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    const host = stripWwwPrefix(parsed.hostname.toLowerCase().replace(/\.$/, ''));
    return host || null;
  } catch {
    const fallback = stripWwwPrefix(
      trimmed.split('/')[0].split('?')[0].split('#')[0].split(':')[0].trim().replace(/\.$/, '')
    );
    return fallback || null;
  }
}

export function parseWhitelistInput(raw: string): string[] {
  const parts = raw.split(/[\s,;]+/);
  const unique = new Set<string>();
  for (const part of parts) {
    const normalized = normalizeDomainEntry(part);
    if (normalized) {
      unique.add(normalized);
    }
  }
  return Array.from(unique);
}

export function mergeSettings(
  raw?: TabEchoSettingsPatch | Partial<Record<string, unknown>> | null,
  base: TabEchoSettings = DEFAULT_SETTINGS
): TabEchoSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...base,
      whitelistDomains: [...base.whitelistDomains],
      domainQueryRules: base.domainQueryRules.map((rule) => ({
        ...rule,
        keepParams: [...rule.keepParams],
      })),
      autoDedup: { ...base.autoDedup },
      domainGrouping: { ...base.domainGrouping },
      autoSnapshot: { ...base.autoSnapshot },
    };
  }

  const record = raw as Record<string, unknown>;
  const rawLanguage = record.language;
  const rawTheme = record.theme;
  const rawDensity = record.density;
  const rawOpenSurface = record.openSurface;
  const rawMatchMode = record.matchMode;
  const rawScope = record.scope;
  const rawKeepStrategy = record.keepStrategy;
  const rawAuto =
    record.autoDedup && typeof record.autoDedup === 'object'
      ? (record.autoDedup as Record<string, unknown>)
      : {};
  const rawGrouping =
    record.domainGrouping && typeof record.domainGrouping === 'object'
      ? (record.domainGrouping as Record<string, unknown>)
      : {};
  const rawAutoSnapshot =
    record.autoSnapshot && typeof record.autoSnapshot === 'object'
      ? (record.autoSnapshot as Record<string, unknown>)
      : {};

  const whitelist = Array.isArray(record.whitelistDomains)
    ? Array.from(
        new Set(
          record.whitelistDomains
            .filter((item): item is string => typeof item === 'string')
            .map((item) => normalizeDomainEntry(item))
            .filter((item): item is string => item !== null)
        )
      )
    : [...base.whitelistDomains];

  const domainQueryRules = Array.isArray(record.domainQueryRules)
    ? normalizeDomainQueryRules(record.domainQueryRules)
    : base.domainQueryRules.map((rule) => ({
        ...rule,
        keepParams: [...rule.keepParams],
      }));

  return {
    language:
      typeof rawLanguage === 'string' && VALID_LANGUAGES.has(rawLanguage as LanguageMode)
        ? (rawLanguage as LanguageMode)
        : base.language,
    theme:
      typeof rawTheme === 'string' && VALID_THEMES.has(rawTheme as ThemeMode)
        ? (rawTheme as ThemeMode)
        : base.theme,
    density:
      typeof rawDensity === 'string' && VALID_DENSITIES.has(rawDensity as DensityMode)
        ? (rawDensity as DensityMode)
        : base.density,
    openSurface:
      typeof rawOpenSurface === 'string' && VALID_OPEN_SURFACES.has(rawOpenSurface as OpenSurface)
        ? (rawOpenSurface as OpenSurface)
        : base.openSurface,
    matchMode:
      typeof rawMatchMode === 'string' && VALID_MATCH_MODES.has(rawMatchMode as UrlMatchMode)
        ? (rawMatchMode as UrlMatchMode)
        : base.matchMode,
    scope:
      typeof rawScope === 'string' && VALID_SCOPES.has(rawScope as DedupScope)
        ? (rawScope as DedupScope)
        : base.scope,
    keepStrategy:
      typeof rawKeepStrategy === 'string' &&
      VALID_KEEP_STRATEGIES.has(rawKeepStrategy as KeepStrategy)
        ? (rawKeepStrategy as KeepStrategy)
        : base.keepStrategy,
    protectPinned:
      typeof record.protectPinned === 'boolean' ? record.protectPinned : base.protectPinned,
    protectAudible:
      typeof record.protectAudible === 'boolean' ? record.protectAudible : base.protectAudible,
    protectSplitView:
      typeof record.protectSplitView === 'boolean'
        ? record.protectSplitView
        : base.protectSplitView,
    skipAlreadyOpenOnRestore:
      typeof record.skipAlreadyOpenOnRestore === 'boolean'
        ? record.skipAlreadyOpenOnRestore
        : base.skipAlreadyOpenOnRestore,
    lazyRestoreOnLargeSessions:
      typeof record.lazyRestoreOnLargeSessions === 'boolean'
        ? record.lazyRestoreOnLargeSessions
        : base.lazyRestoreOnLargeSessions,
    whitelistDomains: whitelist,
    domainQueryRules,
    autoDedup: {
      enabled: typeof rawAuto.enabled === 'boolean' ? rawAuto.enabled : base.autoDedup.enabled,
      focusExisting:
        typeof rawAuto.focusExisting === 'boolean'
          ? rawAuto.focusExisting
          : base.autoDedup.focusExisting,
    },
    domainGrouping: {
      enabled:
        typeof rawGrouping.enabled === 'boolean'
          ? rawGrouping.enabled
          : base.domainGrouping.enabled,
      minTabsPerDomain:
        rawGrouping.minTabsPerDomain !== undefined
          ? clampMinTabs(rawGrouping.minTabsPerDomain)
          : base.domainGrouping.minTabsPerDomain,
      collapseGroups:
        typeof rawGrouping.collapseGroups === 'boolean'
          ? rawGrouping.collapseGroups
          : base.domainGrouping.collapseGroups,
    },
    autoSnapshot: {
      enabled:
        typeof rawAutoSnapshot.enabled === 'boolean'
          ? rawAutoSnapshot.enabled
          : base.autoSnapshot.enabled,
      intervalMinutes:
        typeof rawAutoSnapshot.intervalMinutes === 'number' &&
        VALID_AUTO_SNAPSHOT_INTERVALS.has(
          rawAutoSnapshot.intervalMinutes as AutoSnapshotIntervalMinutes
        )
          ? (rawAutoSnapshot.intervalMinutes as AutoSnapshotIntervalMinutes)
          : base.autoSnapshot.intervalMinutes,
      maxSnapshots:
        rawAutoSnapshot.maxSnapshots !== undefined
          ? clampMaxAutoSnapshots(rawAutoSnapshot.maxSnapshots)
          : base.autoSnapshot.maxSnapshots,
    },
  };
}

export async function loadSettings(): Promise<TabEchoSettings> {
  const result = await chrome.storage.sync.get(STORAGE_KEY);
  return mergeSettings(result[STORAGE_KEY] as TabEchoSettingsPatch | undefined);
}

export async function saveSettings(settings: TabEchoSettings): Promise<TabEchoSettings> {
  const normalized = mergeSettings(settings);
  await chrome.storage.sync.set({ [STORAGE_KEY]: normalized });
  return normalized;
}
