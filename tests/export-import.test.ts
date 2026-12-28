import { describe, expect, it } from 'vite-plus/test';
import {
  MAX_IMPORT_FILE_BYTES,
  MAX_SYNC_SETTINGS_BYTES,
  SETTINGS_BACKUP_SCHEMA,
  TABS_EXPORT_SCHEMA,
  buildExportFilename,
  formatTabsExport,
  parseSettingsBackup,
  serializeSettingsBackup,
} from '../src/shared/export-import';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import type { DuplicateGroup, TabEchoSettings, TabSnapshot } from '../src/shared/types';

function makeTab(overrides: Partial<TabSnapshot> & { id: number; url: string }): TabSnapshot {
  return {
    windowId: 1,
    index: overrides.id,
    title: `Tab ${overrides.id}`,
    active: false,
    pinned: false,
    audible: false,
    groupId: -1,
    ...overrides,
  };
}

describe('settings backup serialization & parsing', () => {
  it('round-trips a full settings backup envelope', () => {
    const custom: TabEchoSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      language: 'en',
      theme: 'dark',
      density: 'compact',
      matchMode: 'strip-tracking',
      keepStrategy: 'last-accessed',
      protectSplitView: false,
      skipAlreadyOpenOnRestore: false,
      whitelistDomains: ['mail.google.com', 'localhost'],
      domainGrouping: {
        enabled: true,
        minTabsPerDomain: 3,
        collapseGroups: true,
      },
    };
    const json = serializeSettingsBackup(custom, new Date('2026-12-22T09:00:00.000Z'));
    const envelope = JSON.parse(json) as { schema: string; version: number; exportedAt: string };
    expect(envelope.schema).toBe(SETTINGS_BACKUP_SCHEMA);
    expect(envelope.version).toBe(1);
    expect(envelope.exportedAt).toBe('2026-12-22T09:00:00.000Z');

    const parsed = parseSettingsBackup(json);
    expect(parsed).toEqual({ ok: true, settings: custom });
  });

  it('accepts raw partial settings objects and normalizes whitelist and minTabsPerDomain', () => {
    const raw = JSON.stringify({
      theme: 'light',
      whitelistDomains: ['https://WWW.Example.org/path', 'example.org', '   '],
      domainGrouping: { minTabsPerDomain: 99 },
    });
    const parsed = parseSettingsBackup(raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.settings.theme).toBe('light');
      expect(parsed.settings.whitelistDomains).toEqual(['example.org']);
      expect(parsed.settings.domainGrouping.minTabsPerDomain).toBe(20);
      expect(parsed.settings.scope).toBe(DEFAULT_SETTINGS.scope);
    }
  });

  it('rejects empty, malformed, wrong-schema, unsupported-version, and unrelated JSON payloads', () => {
    expect(parseSettingsBackup('').ok).toBe(false);
    expect(parseSettingsBackup('   ').ok).toBe(false);
    expect(parseSettingsBackup('{broken').ok).toBe(false);
    expect(parseSettingsBackup('[]').ok).toBe(false);
    expect(parseSettingsBackup(JSON.stringify({ schema: TABS_EXPORT_SCHEMA, version: 1 })).ok).toBe(
      false
    );
    expect(
      parseSettingsBackup(
        JSON.stringify({ schema: SETTINGS_BACKUP_SCHEMA, version: 99, settings: { theme: 'dark' } })
      ).ok
    ).toBe(false);
    expect(
      parseSettingsBackup(
        JSON.stringify({ schema: SETTINGS_BACKUP_SCHEMA, version: 1, settings: null })
      ).ok
    ).toBe(false);
    expect(parseSettingsBackup(JSON.stringify({ foo: 'bar', count: 1 })).ok).toBe(false);
    expect(parseSettingsBackup(JSON.stringify({ name: 'PWA', scope: '/' })).ok).toBe(false);
    expect(parseSettingsBackup(JSON.stringify({ theme: { colors: {} } })).ok).toBe(false);
    expect(parseSettingsBackup(JSON.stringify({ language: 'de' })).ok).toBe(false);
    expect(parseSettingsBackup(JSON.stringify({ protectSplitView: 'nope' })).ok).toBe(false);
    expect(parseSettingsBackup(JSON.stringify({ skipAlreadyOpenOnRestore: 'nope' })).ok).toBe(
      false
    );
    expect(parseSettingsBackup(' '.repeat(MAX_IMPORT_FILE_BYTES + 1)).ok).toBe(false);
    expect(parseSettingsBackup('', 'en')).toEqual({ ok: false, error: 'Backup file is empty' });
    expect(parseSettingsBackup('', 'pl')).toEqual({
      ok: false,
      error: 'Plik kopii zapasowej jest pusty',
    });

    const oversizedWhitelist = Array.from(
      { length: 400 },
      (_, i) => `subdomain-${i}.example-domain-name.org`
    );
    const oversizedPayload = serializeSettingsBackup({
      ...DEFAULT_SETTINGS,
      whitelistDomains: oversizedWhitelist,
    });
    expect(new TextEncoder().encode(oversizedPayload).byteLength).toBeGreaterThan(
      MAX_SYNC_SETTINGS_BYTES
    );
    expect(parseSettingsBackup(oversizedPayload).ok).toBe(false);
  });
});

describe('tabs & duplicates export formatting', () => {
  const tabs: TabSnapshot[] = [
    makeTab({
      id: 1,
      title: 'Pull [Draft]',
      url: 'https://github.com/a(1)/pulls?x=1',
      favIconUrl: 'data:image/png;base64,AAA',
      incognito: true,
    }),
    makeTab({
      id: 2,
      title: 'Pull [Draft]',
      url: 'https://github.com/a(1)/pulls?x=1',
    }),
  ];
  const group: DuplicateGroup = {
    key: 'w:1|https://github.com/a(1)/pulls?x=1',
    displayUrl: 'https://github.com/a(1)/pulls?x=1',
    hostname: 'github.com',
    tabs,
    keeperId: 1,
    closableIds: [2],
    protectedIds: [],
    windowIds: [1],
  };

  it('exports URL lists, Markdown (with escaping), and sanitized JSON for open tabs and duplicates', () => {
    const urlsAll = formatTabsExport({ tabs, format: 'urls', scope: 'all' });
    expect(urlsAll.count).toBe(2);
    expect(urlsAll.extension).toBe('txt');
    expect(urlsAll.content).toBe(
      'https://github.com/a(1)/pulls?x=1\nhttps://github.com/a(1)/pulls?x=1\n'
    );

    const mdSelected = formatTabsExport({
      tabs: [tabs[0]!],
      format: 'markdown',
      scope: 'selected',
      locale: 'pl',
    });
    expect(mdSelected.extension).toBe('md');
    expect(mdSelected.content).toContain('# TabEcho — Zaznaczone karty (1)');
    expect(mdSelected.content).toContain(
      '- [Pull \\[Draft\\]](https://github.com/a%281%29/pulls?x=1)'
    );

    const mdSelectedEn = formatTabsExport({
      tabs: [tabs[0]!],
      format: 'markdown',
      scope: 'selected',
      locale: 'en',
    });
    expect(mdSelectedEn.content).toContain('# TabEcho — Selected tabs (1)');

    const mdDup = formatTabsExport({
      tabs,
      groups: [group],
      format: 'markdown',
      scope: 'duplicates',
      locale: 'en',
    });
    expect(mdDup.count).toBe(2);
    expect(mdDup.content).toContain('# TabEcho — Duplicates (1 group, 2 tabs)');
    expect(mdDup.content).toContain('## github.com (2×)');

    const jsonDup = formatTabsExport({
      tabs,
      groups: [group],
      format: 'json',
      scope: 'duplicates',
      exportedAt: new Date('2026-12-22T09:00:00.000Z'),
    });
    expect(jsonDup.extension).toBe('json');
    const parsed = JSON.parse(jsonDup.content) as {
      schema: string;
      tabCount: number;
      tabs: Array<Record<string, unknown>>;
      duplicateGroups: Array<Record<string, unknown>>;
    };
    expect(parsed.schema).toBe(TABS_EXPORT_SCHEMA);
    expect(parsed.tabCount).toBe(2);
    expect(parsed.duplicateGroups).toHaveLength(1);
    expect(parsed.tabs[0]).not.toHaveProperty('favIconUrl');
    expect(parsed.tabs[0]).not.toHaveProperty('incognito');
  });

  it('returns empty content and zero count when there are no valid tabs to export', () => {
    const blankTab = makeTab({ id: 9, url: '   ' });
    expect(formatTabsExport({ tabs: [blankTab], format: 'urls', scope: 'all' }).count).toBe(0);
    expect(formatTabsExport({ tabs: [], format: 'markdown', scope: 'all' }).count).toBe(0);
    expect(
      formatTabsExport({ tabs: [], groups: [], format: 'markdown', scope: 'duplicates' }).count
    ).toBe(0);
    expect(
      formatTabsExport({ tabs: [], groups: [], format: 'json', scope: 'duplicates' }).count
    ).toBe(0);
  });

  it('builds local date export filenames', () => {
    const localDate = new Date(2026, 11, 22, 9, 30);
    expect(buildExportFilename('settings', 'json', localDate)).toBe(
      'tabecho-settings-2026-12-22.json'
    );
    expect(buildExportFilename('duplicates', 'md', localDate)).toBe(
      'tabecho-duplicates-2026-12-22.md'
    );
    expect(buildExportFilename('selected-tabs', 'txt', localDate)).toBe(
      'tabecho-selected-tabs-2026-12-22.txt'
    );
  });
});
