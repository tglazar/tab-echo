import { autoSnapshotToSavedSessions } from './auto-snapshots';
import { getTabDisplayTitle } from './fuzzy';
import { t, tCount, type ResolvedLocale } from './i18n';
import { formatTabMarkdownLine } from './selection';
import {
  normalizeSavedSessionGroups,
  normalizeSessionTitle,
  pruneUnusedSessionGroups,
  suggestSessionTitle,
} from './sessions';
import {
  DEFAULT_SETTINGS,
  VALID_AUTO_SNAPSHOT_INTERVALS,
  VALID_DENSITIES,
  VALID_KEEP_STRATEGIES,
  VALID_LANGUAGES,
  VALID_MATCH_MODES,
  VALID_OPEN_SURFACES,
  VALID_SCOPES,
  VALID_THEMES,
  mergeSettings,
} from './settings';
import {
  MAX_SAVED_SESSIONS,
  MAX_SESSION_TITLE_LEN,
  MAX_TABS_PER_SESSION,
  type AutoSnapshot,
  type AutoSnapshotIntervalMinutes,
  type DedupScope,
  type DensityMode,
  type DuplicateGroup,
  type KeepStrategy,
  type LanguageMode,
  type OpenSurface,
  type SavedSession,
  type SavedSessionTab,
  type TabEchoSettings,
  type TabSnapshot,
  type ThemeMode,
  type UrlMatchMode,
} from './types';
import { isSavableTabUrl } from './url-normalizer';
import { isPlainObject } from './utils';

export const SETTINGS_BACKUP_SCHEMA = 'tabecho-settings';
export const SETTINGS_BACKUP_VERSION = 1;
export const TABS_EXPORT_SCHEMA = 'tabecho-tabs';
export const TABS_EXPORT_VERSION = 1;
export const SESSIONS_EXPORT_SCHEMA = 'tabecho-sessions';
export const SESSIONS_EXPORT_VERSION = 1;
export const MAX_IMPORT_FILE_BYTES = 1024 * 1024;
export const MAX_SYNC_SETTINGS_BYTES = 7500;

export type TabExportFormat = 'markdown' | 'urls' | 'json';
export type TabExportScope = 'all' | 'duplicates' | 'selected';
export type SessionExportFormat = 'json' | 'onetab' | 'urls';
export type ExportFilenamePrefix =
  | 'settings'
  | 'tabs'
  | 'duplicates'
  | 'selected-tabs'
  | 'sessions'
  | 'snapshot';

export interface SessionsExportEnvelope {
  schema: typeof SESSIONS_EXPORT_SCHEMA;
  version: number;
  exportedAt: string;
  sessionCount: number;
  tabCount: number;
  sessions: SavedSession[];
}

export interface SessionsExportResult {
  content: string;
  sessionCount: number;
  tabCount: number;
  mimeType: string;
  extension: 'json' | 'txt';
}

export interface FormatSavedSessionsExportOptions {
  sessions: readonly SavedSession[];
  format: SessionExportFormat;
  exportedAt?: Date;
}

export interface ParseSavedSessionsImportOptions {
  fallbackTitle?: string;
  locale?: ResolvedLocale;
  now?: number;
}

export type ParseSavedSessionsImportResult =
  | {
      ok: true;
      sessions: SavedSession[];
      format: SessionExportFormat;
      preserveIds: boolean;
      skippedLines: number;
    }
  | { ok: false; error: string };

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
    'skipAlreadyOpenOnRestore' in candidate &&
    typeof candidate.skipAlreadyOpenOnRestore !== 'boolean'
  ) {
    return false;
  }
  if (
    'lazyRestoreOnLargeSessions' in candidate &&
    typeof candidate.lazyRestoreOnLargeSessions !== 'boolean'
  ) {
    return false;
  }
  if (
    'whitelistDomains' in candidate &&
    (!Array.isArray(candidate.whitelistDomains) ||
      !candidate.whitelistDomains.every((item) => typeof item === 'string'))
  ) {
    return false;
  }
  if ('domainQueryRules' in candidate) {
    if (!Array.isArray(candidate.domainQueryRules)) return false;
    for (const rule of candidate.domainQueryRules) {
      if (!isPlainObject(rule)) return false;
      if (typeof rule.domain !== 'string') return false;
      if (typeof rule.enabled !== 'boolean') return false;
      if (
        !Array.isArray(rule.keepParams) ||
        !rule.keepParams.every((item) => typeof item === 'string')
      ) {
        return false;
      }
    }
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
  if ('autoSnapshot' in candidate) {
    if (!isPlainObject(candidate.autoSnapshot)) return false;
    if (
      'enabled' in candidate.autoSnapshot &&
      typeof candidate.autoSnapshot.enabled !== 'boolean'
    ) {
      return false;
    }
    if (
      'intervalMinutes' in candidate.autoSnapshot &&
      (typeof candidate.autoSnapshot.intervalMinutes !== 'number' ||
        !VALID_AUTO_SNAPSHOT_INTERVALS.has(
          candidate.autoSnapshot.intervalMinutes as AutoSnapshotIntervalMinutes
        ))
    ) {
      return false;
    }
    if (
      'maxSnapshots' in candidate.autoSnapshot &&
      (typeof candidate.autoSnapshot.maxSnapshots !== 'number' ||
        !Number.isFinite(candidate.autoSnapshot.maxSnapshots))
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

function sanitizeSingleLineTitle(raw: string): string {
  return raw.replace(/[\r\n\t]+/g, ' ').trim();
}

export function formatSavedSessionsExport(
  options: FormatSavedSessionsExportOptions
): SessionsExportResult {
  const { format, exportedAt = new Date() } = options;
  const cleanSessions: SavedSession[] = [];

  for (const session of options.sessions) {
    const cleanGroups = normalizeSavedSessionGroups(session.groups);
    const validGroupIds = new Set(cleanGroups.map((group) => group.id));
    const tabs = session.tabs
      .map((tab) => {
        const url = tab.url.trim();
        if (!url) return null;
        const pinned = Boolean(tab.pinned);
        const clean: SavedSessionTab = {
          id: tab.id,
          url,
          pinned,
        };
        if (typeof tab.title === 'string') {
          const singleLine = sanitizeSingleLineTitle(tab.title);
          if (singleLine) clean.title = singleLine;
        }
        if (!pinned && typeof tab.groupKey === 'string') {
          const groupKey = tab.groupKey.trim();
          if (groupKey && validGroupIds.has(groupKey)) {
            clean.groupKey = groupKey;
          }
        }
        return clean;
      })
      .filter((tab): tab is SavedSessionTab => tab !== null);

    if (tabs.length === 0) continue;
    const prunedGroups = pruneUnusedSessionGroups(tabs, cleanGroups);
    cleanSessions.push({
      id: session.id,
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      tabs,
      ...(prunedGroups ? { groups: prunedGroups } : {}),
    });
  }

  const sessionCount = cleanSessions.length;
  const tabCount = cleanSessions.reduce((sum, session) => sum + session.tabs.length, 0);

  if (format === 'json') {
    if (sessionCount === 0) {
      return {
        content: '',
        sessionCount: 0,
        tabCount: 0,
        mimeType: 'application/json;charset=utf-8',
        extension: 'json',
      };
    }
    const payload: SessionsExportEnvelope = {
      schema: SESSIONS_EXPORT_SCHEMA,
      version: SESSIONS_EXPORT_VERSION,
      exportedAt: exportedAt.toISOString(),
      sessionCount,
      tabCount,
      sessions: cleanSessions,
    };
    return {
      content: `${JSON.stringify(payload, null, 2)}\n`,
      sessionCount,
      tabCount,
      mimeType: 'application/json;charset=utf-8',
      extension: 'json',
    };
  }

  if (sessionCount === 0) {
    return {
      content: '',
      sessionCount: 0,
      tabCount: 0,
      mimeType: 'text/plain;charset=utf-8',
      extension: 'txt',
    };
  }

  const blocks = cleanSessions.map((session) =>
    session.tabs
      .map((tab) => {
        if (format === 'onetab' && tab.title) {
          return `${tab.url} | ${sanitizeSingleLineTitle(tab.title)}`;
        }
        return tab.url;
      })
      .join('\n')
  );

  return {
    content: `${blocks.join('\n\n')}\n`,
    sessionCount,
    tabCount,
    mimeType: 'text/plain;charset=utf-8',
    extension: 'txt',
  };
}

export interface FormatAutoSnapshotExportOptions {
  snapshot: AutoSnapshot;
  format: Extract<SessionExportFormat, 'json' | 'urls'>;
  label?: string;
  exportedAt?: Date;
}

function splitSessionByTabLimit(session: SavedSession): SavedSession[] {
  if (session.tabs.length <= MAX_TABS_PER_SESSION) {
    return [session];
  }
  const chunkCount = Math.ceil(session.tabs.length / MAX_TABS_PER_SESSION);
  const chunks: SavedSession[] = [];
  for (let i = 0; i < chunkCount; i += 1) {
    const start = i * MAX_TABS_PER_SESSION;
    const chunkTabs = session.tabs.slice(start, start + MAX_TABS_PER_SESSION);
    const prunedGroups = pruneUnusedSessionGroups(chunkTabs, session.groups ?? []);
    const partSuffix = ` [${i + 1}/${chunkCount}]`;
    const maxBaseLen = Math.max(0, MAX_SESSION_TITLE_LEN - partSuffix.length);
    const truncatedBase = session.title.slice(0, maxBaseLen).trimEnd();
    chunks.push({
      id: `${session.id}-p${i + 1}`,
      title: truncatedBase ? `${truncatedBase}${partSuffix}` : `Part ${i + 1}`,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      tabs: chunkTabs,
      ...(prunedGroups ? { groups: prunedGroups } : {}),
    });
  }
  return chunks;
}

export function formatAutoSnapshotExport(
  options: FormatAutoSnapshotExportOptions
): SessionsExportResult {
  const { snapshot, format, label, exportedAt } = options;
  const sessions = autoSnapshotToSavedSessions(snapshot, label).flatMap(splitSessionByTabLimit);
  return formatSavedSessionsExport({ sessions, format, exportedAt });
}

const MARKDOWN_LINK_RE = /^(?:[-*+]\s+|\d+\.\s+)?\[((?:\\.|[^\]\\])*)\]\((.+)\)$/;

function unescapeMarkdownTitle(raw: string): string {
  return raw.replace(/\\([\\[\]])/g, '$1').trim();
}

function normalizeImportedSessionRecord(
  item: unknown,
  fallbackId: string,
  fallbackTitle: string,
  now: number
): { session: SavedSession | null; skippedLines: number } {
  if (!isPlainObject(item) || !Array.isArray(item.tabs)) {
    return { session: null, skippedLines: 1 };
  }

  const sessionId =
    typeof item.id === 'string' && item.id.trim().length > 0 ? item.id.trim() : fallbackId;
  const rawGroups = normalizeSavedSessionGroups(item.groups);
  const validGroupIds = new Set(rawGroups.map((group) => group.id));
  const tabs: SavedSessionTab[] = [];
  const seenTabIds = new Set<string>();
  let skippedLines = 0;

  for (let i = 0; i < item.tabs.length; i += 1) {
    const rec = item.tabs[i];
    if (!isPlainObject(rec) || typeof rec.url !== 'string') {
      skippedLines += 1;
      continue;
    }
    const url = rec.url.trim();
    if (!isSavableTabUrl(url)) {
      skippedLines += 1;
      continue;
    }
    if (tabs.length >= MAX_TABS_PER_SESSION) {
      skippedLines += 1;
      continue;
    }

    let id =
      typeof rec.id === 'string' && rec.id.trim().length > 0 ? rec.id.trim() : `${sessionId}:${i}`;
    if (seenTabIds.has(id)) {
      id = `${sessionId}:${i}`;
      if (seenTabIds.has(id)) {
        id = `${sessionId}:${tabs.length}:${i}`;
      }
    }
    seenTabIds.add(id);

    const pinned = Boolean(rec.pinned);
    const savedTab: SavedSessionTab = {
      id,
      url,
      pinned,
    };
    if (typeof rec.title === 'string') {
      const cleanTitle = sanitizeSingleLineTitle(rec.title);
      if (cleanTitle) savedTab.title = cleanTitle;
    }
    if (!pinned && typeof rec.groupKey === 'string') {
      const groupKey = rec.groupKey.trim();
      if (groupKey && validGroupIds.has(groupKey)) {
        savedTab.groupKey = groupKey;
      }
    }
    tabs.push(savedTab);
  }

  if (tabs.length === 0) {
    return { session: null, skippedLines };
  }

  const prunedGroups = pruneUnusedSessionGroups(tabs, rawGroups);
  const rawTitle = typeof item.title === 'string' ? normalizeSessionTitle(item.title) : '';
  const title = rawTitle || suggestSessionTitle(tabs, fallbackTitle);
  const createdAt =
    typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : now;
  const updatedAt =
    typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
      ? item.updatedAt
      : createdAt;

  return {
    session: {
      id: sessionId,
      title,
      createdAt,
      updatedAt,
      tabs,
      ...(prunedGroups ? { groups: prunedGroups } : {}),
    },
    skippedLines,
  };
}

function parseJsonSessionsImport(
  parsed: unknown,
  fallbackTitle: string,
  locale: ResolvedLocale | undefined,
  now: number
): ParseSavedSessionsImportResult {
  if (isPlainObject(parsed)) {
    const schema = parsed.schema;
    if (schema === SESSIONS_EXPORT_SCHEMA) {
      if (
        typeof parsed.version !== 'number' ||
        !Number.isInteger(parsed.version) ||
        parsed.version < 1 ||
        parsed.version > SESSIONS_EXPORT_VERSION
      ) {
        return { ok: false, error: t('export.error.unsupportedVersion', undefined, locale) };
      }
      if (!Array.isArray(parsed.sessions)) {
        return { ok: false, error: t('export.sessionsError.invalidFormat', undefined, locale) };
      }

      const sessions: SavedSession[] = [];
      const seenSessionIds = new Set<string>();
      let skippedLines = 0;

      for (let i = 0; i < parsed.sessions.length; i += 1) {
        const { session, skippedLines: skipped } = normalizeImportedSessionRecord(
          parsed.sessions[i],
          `import-${now}-${i}`,
          fallbackTitle,
          now - i
        );
        skippedLines += skipped;
        if (!session) continue;
        if (seenSessionIds.has(session.id)) {
          skippedLines += 1;
          continue;
        }
        seenSessionIds.add(session.id);
        sessions.push(session);
      }

      if (sessions.length === 0) {
        return { ok: false, error: t('export.sessionsError.noValidUrls', undefined, locale) };
      }

      const sorted = sessions
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, MAX_SAVED_SESSIONS);

      return { ok: true, sessions: sorted, format: 'json', preserveIds: true, skippedLines };
    }

    if (schema === TABS_EXPORT_SCHEMA) {
      if (
        typeof parsed.version !== 'number' ||
        !Number.isInteger(parsed.version) ||
        parsed.version < 1 ||
        parsed.version > TABS_EXPORT_VERSION
      ) {
        return { ok: false, error: t('export.error.unsupportedVersion', undefined, locale) };
      }
      if (!Array.isArray(parsed.tabs)) {
        return { ok: false, error: t('export.sessionsError.invalidFormat', undefined, locale) };
      }
      const { session, skippedLines } = normalizeImportedSessionRecord(
        { id: `import-tabs-${now}`, createdAt: now, updatedAt: now, tabs: parsed.tabs },
        `import-tabs-${now}`,
        fallbackTitle,
        now
      );
      if (!session) {
        return { ok: false, error: t('export.sessionsError.noValidUrls', undefined, locale) };
      }
      return { ok: true, sessions: [session], format: 'json', preserveIds: false, skippedLines };
    }

    return { ok: false, error: t('export.sessionsError.wrongSchema', undefined, locale) };
  }

  if (Array.isArray(parsed)) {
    const sessions: SavedSession[] = [];
    const seenSessionIds = new Set<string>();
    let allHadIds = parsed.length > 0;
    let skippedLines = 0;

    for (let i = 0; i < parsed.length; i += 1) {
      const raw = parsed[i];
      if (!isPlainObject(raw) || !Array.isArray(raw.tabs)) {
        skippedLines += 1;
        continue;
      }
      if (typeof raw.id !== 'string' || !raw.id.trim()) {
        allHadIds = false;
      }
      const { session, skippedLines: skipped } = normalizeImportedSessionRecord(
        raw,
        `import-${now}-${i}`,
        fallbackTitle,
        now - i
      );
      skippedLines += skipped;
      if (!session) continue;
      if (seenSessionIds.has(session.id)) {
        skippedLines += 1;
        continue;
      }
      seenSessionIds.add(session.id);
      sessions.push(session);
    }

    if (sessions.length === 0) {
      return { ok: false, error: t('export.sessionsError.noValidUrls', undefined, locale) };
    }

    const sorted = sessions.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_SAVED_SESSIONS);

    return { ok: true, sessions: sorted, format: 'json', preserveIds: allHadIds, skippedLines };
  }

  return { ok: false, error: t('export.sessionsError.invalidFormat', undefined, locale) };
}

function parseTextSessionsImport(
  text: string,
  fallbackTitle: string,
  locale: ResolvedLocale | undefined,
  now: number
): ParseSavedSessionsImportResult {
  const normalizedText = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawBlocks = normalizedText.split(/\n[ \t]*\n+/);
  const sessions: SavedSession[] = [];
  let sawOneTab = false;
  let skippedLines = 0;

  for (let b = 0; b < rawBlocks.length; b += 1) {
    const lines = rawBlocks[b]!.split('\n');
    const tabs: SavedSessionTab[] = [];
    const sessionId = `import-${now}-${b}`;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^#{1,6}\s/.test(line)) continue;

      const mdMatch = MARKDOWN_LINK_RE.exec(line);
      if (mdMatch) {
        const rawTitle = unescapeMarkdownTitle(mdMatch[1] ?? '');
        let rawUrl = (mdMatch[2] ?? '').trim();
        if (rawUrl.startsWith('<') && rawUrl.endsWith('>')) {
          rawUrl = rawUrl.slice(1, -1).trim();
        }
        if (!isSavableTabUrl(rawUrl)) {
          skippedLines += 1;
          continue;
        }
        if (tabs.length >= MAX_TABS_PER_SESSION) {
          skippedLines += 1;
          continue;
        }
        const tab: SavedSessionTab = {
          id: `${sessionId}:${tabs.length}`,
          url: rawUrl,
          pinned: false,
        };
        const cleanTitle = sanitizeSingleLineTitle(rawTitle);
        if (cleanTitle) tab.title = cleanTitle;
        tabs.push(tab);
        continue;
      }

      const pipeMatch = /\s+\|(?:\s|$)/.exec(line);
      if (pipeMatch) {
        const pipeIdx = pipeMatch.index;
        const pipeEnd = pipeIdx + pipeMatch[0].length;
        const rawUrl = line.slice(0, pipeIdx).trim();
        const rawTitle = sanitizeSingleLineTitle(line.slice(pipeEnd));
        if (!isSavableTabUrl(rawUrl)) {
          skippedLines += 1;
          continue;
        }
        if (tabs.length >= MAX_TABS_PER_SESSION) {
          skippedLines += 1;
          continue;
        }
        sawOneTab = true;
        const tab: SavedSessionTab = {
          id: `${sessionId}:${tabs.length}`,
          url: rawUrl,
          pinned: false,
        };
        if (rawTitle) tab.title = rawTitle;
        tabs.push(tab);
        continue;
      }

      if (!isSavableTabUrl(line)) {
        skippedLines += 1;
        continue;
      }
      if (tabs.length >= MAX_TABS_PER_SESSION) {
        skippedLines += 1;
        continue;
      }
      tabs.push({
        id: `${sessionId}:${tabs.length}`,
        url: line,
        pinned: false,
      });
    }

    if (tabs.length === 0) continue;
    if (sessions.length >= MAX_SAVED_SESSIONS) {
      skippedLines += tabs.length;
      continue;
    }

    const createdAt = now - sessions.length;
    sessions.push({
      id: sessionId,
      title: suggestSessionTitle(tabs, fallbackTitle),
      createdAt,
      updatedAt: createdAt,
      tabs,
    });
  }

  if (sessions.length === 0) {
    return { ok: false, error: t('export.sessionsError.noValidUrls', undefined, locale) };
  }

  return {
    ok: true,
    sessions,
    format: sawOneTab ? 'onetab' : 'urls',
    preserveIds: false,
    skippedLines,
  };
}

export function parseSavedSessionsImport(
  rawText: string,
  options?: ParseSavedSessionsImportOptions
): ParseSavedSessionsImportResult {
  const locale = options?.locale;
  if (utf8ByteLength(rawText) > MAX_IMPORT_FILE_BYTES) {
    return { ok: false, error: t('export.error.fileTooLarge', undefined, locale) };
  }

  const stripped = rawText.replace(/^\uFEFF/, '');
  const trimmed = stripped.trim();
  if (!trimmed) {
    return { ok: false, error: t('export.sessionsError.empty', undefined, locale) };
  }

  const fallbackTitle = options?.fallbackTitle ?? t('saved.defaultTitle', undefined, locale);
  const now = options?.now ?? Date.now();

  if (trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: t('export.error.invalidJson', undefined, locale) };
    }
    return parseJsonSessionsImport(parsed, fallbackTitle, locale, now);
  }

  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return parseJsonSessionsImport(parsed, fallbackTitle, locale, now);
    } catch {
      // Allow Markdown link lists that begin with `[Title](https://...)`
      if (!trimmed.includes('](')) {
        return { ok: false, error: t('export.error.invalidJson', undefined, locale) };
      }
    }
  }

  return parseTextSessionsImport(trimmed, fallbackTitle, locale, now);
}
