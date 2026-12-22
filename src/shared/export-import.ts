import { getTabDisplayTitle } from './fuzzy';
import { t, tCount, type ResolvedLocale } from './i18n';
import { formatTabMarkdownLine } from './selection';
import { DEFAULT_SETTINGS, mergeSettings } from './settings';
import type {
  DedupScope,
  DensityMode,
  DuplicateGroup,
  KeepStrategy,
  LanguageMode,
  OpenSurface,
  TabEchoSettings,
  TabSnapshot,
  ThemeMode,
  UrlMatchMode,
} from './types';
import { isPlainObject } from './utils';

export const SETTINGS_BACKUP_SCHEMA = 'tabecho-settings';
export const SETTINGS_BACKUP_VERSION = 1;
export const TABS_EXPORT_SCHEMA = 'tabecho-tabs';
export const TABS_EXPORT_VERSION = 1;
export const MAX_IMPORT_FILE_BYTES = 1024 * 1024;
export const MAX_SYNC_SETTINGS_BYTES = 7500;

export type TabExportFormat = 'markdown' | 'urls' | 'json';
export type TabExportScope = 'all' | 'duplicates' | 'selected';
export type ExportFilenamePrefix = 'settings' | 'tabs' | 'duplicates' | 'selected-tabs';

export interface SettingsBackupEnvelope {
  schema: typeof SETTINGS_BACKUP_SCHEMA;
  version: number;
  exportedAt: string;
  settings: TabEchoSettings;
}

export interface ExportedTabItem {
  title: string;
  url: string;
  windowId: number;
  pinned: boolean;
  groupId: number;
}

export interface TabsExportResult {
  content: string;
  count: number;
  mimeType: string;
  extension: 'md' | 'txt' | 'json';
}

export interface FormatTabsExportOptions {
  tabs: readonly TabSnapshot[];
  groups?: readonly DuplicateGroup[];
  format: TabExportFormat;
  scope: TabExportScope;
  exportedAt?: Date;
  locale?: ResolvedLocale;
}

const KNOWN_SETTINGS_KEYS = new Set(Object.keys(DEFAULT_SETTINGS));
const VALID_LANGUAGES = new Set<LanguageMode>(['system', 'en', 'pl']);
const VALID_THEMES = new Set<ThemeMode>(['system', 'light', 'dark']);
const VALID_DENSITIES = new Set<DensityMode>(['comfortable', 'compact']);
const VALID_OPEN_SURFACES = new Set<OpenSurface>(['popup', 'sidepanel']);
const VALID_MATCH_MODES = new Set<UrlMatchMode>([
  'exact',
  'ignore-hash',
  'strip-tracking',
  'ignore-query',
]);
const VALID_SCOPES = new Set<DedupScope>(['window', 'tab-group', 'all-windows']);
const VALID_KEEP_STRATEGIES = new Set<KeepStrategy>([
  'active-or-oldest',
  'active-or-newest',
  'last-accessed',
  'oldest',
  'newest',
]);

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function hasValidRawSettingsFields(candidate: Record<string, unknown>): boolean {
  if (
    'language' in candidate &&
    (typeof candidate.language !== 'string' ||
      !VALID_LANGUAGES.has(candidate.language as LanguageMode))
  ) {
    return false;
  }
  if (
    'theme' in candidate &&
    (typeof candidate.theme !== 'string' || !VALID_THEMES.has(candidate.theme as ThemeMode))
  ) {
    return false;
  }
  if (
    'density' in candidate &&
    (typeof candidate.density !== 'string' ||
      !VALID_DENSITIES.has(candidate.density as DensityMode))
  ) {
    return false;
  }
  if (
    'openSurface' in candidate &&
    (typeof candidate.openSurface !== 'string' ||
      !VALID_OPEN_SURFACES.has(candidate.openSurface as OpenSurface))
  ) {
    return false;
  }
  if (
    'matchMode' in candidate &&
    (typeof candidate.matchMode !== 'string' ||
      !VALID_MATCH_MODES.has(candidate.matchMode as UrlMatchMode))
  ) {
    return false;
  }
  if (
    'scope' in candidate &&
    (typeof candidate.scope !== 'string' || !VALID_SCOPES.has(candidate.scope as DedupScope))
  ) {
    return false;
  }
  if (
    'keepStrategy' in candidate &&
    (typeof candidate.keepStrategy !== 'string' ||
      !VALID_KEEP_STRATEGIES.has(candidate.keepStrategy as KeepStrategy))
  ) {
    return false;
  }
  if ('protectPinned' in candidate && typeof candidate.protectPinned !== 'boolean') {
    return false;
  }
  if ('protectAudible' in candidate && typeof candidate.protectAudible !== 'boolean') {
    return false;
  }
  if ('protectSplitView' in candidate && typeof candidate.protectSplitView !== 'boolean') {
    return false;
  }
  if (
    'whitelistDomains' in candidate &&
    (!Array.isArray(candidate.whitelistDomains) ||
      !candidate.whitelistDomains.every((item) => typeof item === 'string'))
  ) {
    return false;
  }
  if ('autoDedup' in candidate) {
    if (!isPlainObject(candidate.autoDedup)) return false;
    if ('enabled' in candidate.autoDedup && typeof candidate.autoDedup.enabled !== 'boolean') {
      return false;
    }
    if (
      'focusExisting' in candidate.autoDedup &&
      typeof candidate.autoDedup.focusExisting !== 'boolean'
    ) {
      return false;
    }
  }
  if ('domainGrouping' in candidate) {
    if (!isPlainObject(candidate.domainGrouping)) return false;
    if (
      'enabled' in candidate.domainGrouping &&
      typeof candidate.domainGrouping.enabled !== 'boolean'
    ) {
      return false;
    }
    if (
      'collapseGroups' in candidate.domainGrouping &&
      typeof candidate.domainGrouping.collapseGroups !== 'boolean'
    ) {
      return false;
    }
    if (
      'minTabsPerDomain' in candidate.domainGrouping &&
      (typeof candidate.domainGrouping.minTabsPerDomain !== 'number' ||
        !Number.isFinite(candidate.domainGrouping.minTabsPerDomain))
    ) {
      return false;
    }
  }
  return true;
}

function toExportedTabItem(tab: TabSnapshot, locale?: ResolvedLocale): ExportedTabItem {
  return {
    title: getTabDisplayTitle(tab, locale),
    url: tab.url.trim(),
    windowId: tab.windowId,
    pinned: tab.pinned,
    groupId: tab.groupId,
  };
}

function formatMarkdownLine(tab: TabSnapshot, locale?: ResolvedLocale): string {
  return formatTabMarkdownLine({ title: getTabDisplayTitle(tab, locale), url: tab.url }, locale);
}

export function serializeSettingsBackup(
  settings: TabEchoSettings,
  exportedAt: Date = new Date()
): string {
  const payload: SettingsBackupEnvelope = {
    schema: SETTINGS_BACKUP_SCHEMA,
    version: SETTINGS_BACKUP_VERSION,
    exportedAt: exportedAt.toISOString(),
    settings: mergeSettings(settings, DEFAULT_SETTINGS),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function parseSettingsBackup(
  rawText: string,
  locale?: ResolvedLocale
): { ok: true; settings: TabEchoSettings } | { ok: false; error: string } {
  if (utf8ByteLength(rawText) > MAX_IMPORT_FILE_BYTES) {
    return { ok: false, error: t('export.error.fileTooLarge', undefined, locale) };
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: t('export.error.empty', undefined, locale) };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: t('export.error.invalidJson', undefined, locale) };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: t('export.error.mustBeObject', undefined, locale) };
  }

  let candidate: Record<string, unknown>;
  const hasEnvelope = 'schema' in parsed;
  if (hasEnvelope) {
    if (parsed.schema !== SETTINGS_BACKUP_SCHEMA) {
      return {
        ok: false,
        error: t('export.error.notTabEchoBackup', undefined, locale),
      };
    }
    if (
      typeof parsed.version !== 'number' ||
      !Number.isInteger(parsed.version) ||
      parsed.version < 1 ||
      parsed.version > SETTINGS_BACKUP_VERSION
    ) {
      return {
        ok: false,
        error: t('export.error.unsupportedVersion', undefined, locale),
      };
    }
    if (!isPlainObject(parsed.settings)) {
      return {
        ok: false,
        error: t('export.error.missingSettings', undefined, locale),
      };
    }
    candidate = parsed.settings;
  } else {
    candidate = parsed;
  }

  const hasKnownKey = Object.keys(candidate).some((key) => KNOWN_SETTINGS_KEYS.has(key));
  if (!hasKnownKey) {
    return {
      ok: false,
      error: t('export.error.noRecognizedSettings', undefined, locale),
    };
  }

  if (!hasEnvelope && !hasValidRawSettingsFields(candidate)) {
    return {
      ok: false,
      error: t('export.error.invalidConfig', undefined, locale),
    };
  }

  const merged = mergeSettings(candidate, DEFAULT_SETTINGS);
  if (utf8ByteLength(JSON.stringify(merged)) > MAX_SYNC_SETTINGS_BYTES) {
    return {
      ok: false,
      error: t('export.error.exceedsSyncQuota', undefined, locale),
    };
  }

  return {
    ok: true,
    settings: merged,
  };
}

export function formatTabsExport(options: FormatTabsExportOptions): TabsExportResult {
  const { format, scope, exportedAt = new Date(), locale } = options;
  const groups = options.groups ?? [];
  const validTabs = options.tabs.filter((tab) => tab.url.trim().length > 0);
  const validGroups = groups
    .map((group) => ({
      ...group,
      tabs: group.tabs.filter((tab) => tab.url.trim().length > 0),
    }))
    .filter((group) => group.tabs.length > 0);

  if (format === 'urls') {
    const sourceTabs = scope === 'duplicates' ? validGroups.flatMap((g) => g.tabs) : validTabs;
    const text = sourceTabs.map((tab) => tab.url.trim()).join('\n');
    return {
      content: text ? `${text}\n` : '',
      count: sourceTabs.length,
      mimeType: 'text/plain;charset=utf-8',
      extension: 'txt',
    };
  }

  if (format === 'markdown') {
    if (scope === 'duplicates') {
      const totalTabs = validGroups.reduce((sum, group) => sum + group.tabs.length, 0);
      if (totalTabs === 0) {
        return {
          content: '',
          count: 0,
          mimeType: 'text/markdown;charset=utf-8',
          extension: 'md',
        };
      }
      const sections = validGroups.map((group) => {
        const heading = group.hostname || t('common.page', undefined, locale);
        const lines = group.tabs.map((tab) => formatMarkdownLine(tab, locale));
        return `## ${heading} (${group.tabs.length}×)\n\n${lines.join('\n')}`;
      });
      const title = t(
        'export.md.duplicatesTitle',
        {
          groups: tCount(validGroups.length, 'group', locale),
          tabs: tCount(totalTabs, 'tabNom', locale),
        },
        locale
      );
      return {
        content: `${title}\n\n${sections.join('\n\n')}\n`,
        count: totalTabs,
        mimeType: 'text/markdown;charset=utf-8',
        extension: 'md',
      };
    }

    if (validTabs.length === 0) {
      return {
        content: '',
        count: 0,
        mimeType: 'text/markdown;charset=utf-8',
        extension: 'md',
      };
    }
    const title = t(
      scope === 'selected' ? 'export.md.selectedTitle' : 'export.md.openTitle',
      { count: validTabs.length },
      locale
    );
    const lines = validTabs.map((tab) => formatMarkdownLine(tab, locale));
    return {
      content: `${title}\n\n${lines.join('\n')}\n`,
      count: validTabs.length,
      mimeType: 'text/markdown;charset=utf-8',
      extension: 'md',
    };
  }

  const sourceTabs = scope === 'duplicates' ? validGroups.flatMap((g) => g.tabs) : validTabs;
  if (sourceTabs.length === 0) {
    return {
      content: '',
      count: 0,
      mimeType: 'application/json;charset=utf-8',
      extension: 'json',
    };
  }

  const payload: Record<string, unknown> = {
    schema: TABS_EXPORT_SCHEMA,
    version: TABS_EXPORT_VERSION,
    exportedAt: exportedAt.toISOString(),
    scope,
    tabCount: sourceTabs.length,
    tabs: sourceTabs.map((tab) => toExportedTabItem(tab, locale)),
  };

  if (scope === 'duplicates') {
    payload.duplicateGroups = validGroups.map((group) => ({
      key: group.key,
      hostname: group.hostname,
      displayUrl: group.displayUrl,
      tabs: group.tabs.map((tab) => toExportedTabItem(tab, locale)),
    }));
  }

  return {
    content: `${JSON.stringify(payload, null, 2)}\n`,
    count: sourceTabs.length,
    mimeType: 'application/json;charset=utf-8',
    extension: 'json',
  };
}

export function buildExportFilename(
  prefix: ExportFilenamePrefix,
  extension: 'json' | 'md' | 'txt',
  now: Date = new Date()
): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `tabecho-${prefix}-${year}-${month}-${day}.${extension}`;
}
