import { describe, expect, it } from 'vite-plus/test';
import {
  MAX_IMPORT_FILE_BYTES,
  MAX_SYNC_SETTINGS_BYTES,
  SESSIONS_EXPORT_SCHEMA,
  SESSIONS_EXPORT_VERSION,
  SETTINGS_BACKUP_SCHEMA,
  TABS_EXPORT_SCHEMA,
  buildExportFilename,
  formatAutoSnapshotExport,
  formatSavedSessionsExport,
  formatTabsExport,
  parseSavedSessionsImport,
  parseSettingsBackup,
  serializeSettingsBackup,
} from '../src/shared/export-import';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import {
  MAX_SAVED_SESSIONS,
  MAX_SESSION_TITLE_LEN,
  MAX_TABS_PER_SESSION,
  type AutoSnapshot,
  type DuplicateGroup,
  type SavedSession,
  type TabEchoSettings,
  type TabSnapshot,
} from '../src/shared/types';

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
      lazyRestoreOnLargeSessions: false,
      whitelistDomains: ['mail.google.com', 'localhost'],
      domainGrouping: {
        enabled: true,
        minTabsPerDomain: 3,
        collapseGroups: true,
      },
      autoSnapshot: {
        enabled: true,
        intervalMinutes: 15,
        maxSnapshots: 35,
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
      expect(parsed.settings.autoSnapshot).toEqual(DEFAULT_SETTINGS.autoSnapshot);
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
    expect(parseSettingsBackup(JSON.stringify({ domainQueryRules: 'nope' })).ok).toBe(false);
    expect(
      parseSettingsBackup(
        JSON.stringify({ domainQueryRules: [{ domain: 'example.com', keepParams: ['a'] }] })
      ).ok
    ).toBe(false);
    expect(
      parseSettingsBackup(
        JSON.stringify({
          domainQueryRules: [{ domain: 'example.com', keepParams: [123], enabled: true }],
        })
      ).ok
    ).toBe(false);
    expect(parseSettingsBackup(JSON.stringify({ lazyRestoreOnLargeSessions: 'nope' })).ok).toBe(
      false
    );
    expect(parseSettingsBackup(JSON.stringify({ autoSnapshot: 'nope' })).ok).toBe(false);
    expect(parseSettingsBackup(JSON.stringify({ autoSnapshot: { enabled: 'yes' } })).ok).toBe(
      false
    );
    expect(parseSettingsBackup(JSON.stringify({ autoSnapshot: { intervalMinutes: 45 } })).ok).toBe(
      false
    );
    expect(parseSettingsBackup(JSON.stringify({ autoSnapshot: { maxSnapshots: '20' } })).ok).toBe(
      false
    );
    expect(parseSettingsBackup(JSON.stringify({ autoSnapshot: { maxSnapshots: null } })).ok).toBe(
      false
    );
    expect(
      parseSettingsBackup(
        JSON.stringify({ autoSnapshot: { enabled: true, intervalMinutes: 60, maxSnapshots: 99 } })
      )
    ).toEqual({
      ok: true,
      settings: {
        ...DEFAULT_SETTINGS,
        autoSnapshot: { enabled: true, intervalMinutes: 60, maxSnapshots: 50 },
      },
    });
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
    expect(buildExportFilename('sessions', 'json', localDate)).toBe(
      'tabecho-sessions-2026-12-22.json'
    );
    expect(buildExportFilename('snapshot', 'json', localDate)).toBe(
      'tabecho-snapshot-2026-12-22.json'
    );
  });
});

describe('saved sessions export & import', () => {
  const sampleSessions: SavedSession[] = [
    {
      id: 's-1',
      title: 'Research',
      createdAt: 2000,
      updatedAt: 2500,
      tabs: [
        {
          id: 's-1:0',
          url: 'https://github.com/tglazar/tab-echo',
          title: 'TabEcho | Repo\nLine 2\tTab',
          pinned: true,
        },
        {
          id: 's-1:1',
          url: 'https://developer.chrome.com/docs/extensions',
          pinned: false,
        },
      ],
    },
    {
      id: 's-2',
      title: 'Reading',
      createdAt: 1000,
      updatedAt: 1000,
      tabs: [
        {
          id: 's-2:0',
          url: 'https://example.org/article',
          title: 'Article | Example | Blog',
          pinned: false,
        },
      ],
    },
  ];

  it('round-trips JSON backup envelope preserving ids, titles, timestamps, and pinned state', () => {
    const exported = formatSavedSessionsExport({
      sessions: sampleSessions,
      format: 'json',
      exportedAt: new Date('2026-12-28T10:00:00.000Z'),
    });
    expect(exported.extension).toBe('json');
    expect(exported.mimeType).toBe('application/json;charset=utf-8');
    expect(exported.sessionCount).toBe(2);
    expect(exported.tabCount).toBe(3);

    const envelope = JSON.parse(exported.content) as {
      schema: string;
      version: number;
      exportedAt: string;
      sessionCount: number;
      tabCount: number;
      sessions: SavedSession[];
    };
    expect(envelope.schema).toBe(SESSIONS_EXPORT_SCHEMA);
    expect(envelope.version).toBe(SESSIONS_EXPORT_VERSION);
    expect(envelope.exportedAt).toBe('2026-12-28T10:00:00.000Z');
    expect(envelope.sessions[0]!.tabs[0]!.title).toBe('TabEcho | Repo Line 2 Tab');

    const parsed = parseSavedSessionsImport(exported.content);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.format).toBe('json');
      expect(parsed.preserveIds).toBe(true);
      expect(parsed.skippedLines).toBe(0);
      expect(parsed.sessions).toHaveLength(2);
      expect(parsed.sessions[0]!.id).toBe('s-1');
      expect(parsed.sessions[0]!.tabs[0]!.pinned).toBe(true);
    }
  });

  it('exports empty content cleanly for 0 sessions across all formats', () => {
    expect(formatSavedSessionsExport({ sessions: [], format: 'json' })).toEqual({
      content: '',
      sessionCount: 0,
      tabCount: 0,
      mimeType: 'application/json;charset=utf-8',
      extension: 'json',
    });
    expect(formatSavedSessionsExport({ sessions: [], format: 'onetab' })).toEqual({
      content: '',
      sessionCount: 0,
      tabCount: 0,
      mimeType: 'text/plain;charset=utf-8',
      extension: 'txt',
    });
    expect(formatSavedSessionsExport({ sessions: [], format: 'urls' })).toEqual({
      content: '',
      sessionCount: 0,
      tabCount: 0,
      mimeType: 'text/plain;charset=utf-8',
      extension: 'txt',
    });
  });

  it('exports and re-imports OneTab multi-group text preserving titles containing |', () => {
    const exported = formatSavedSessionsExport({
      sessions: sampleSessions,
      format: 'onetab',
    });
    expect(exported.extension).toBe('txt');
    expect(exported.content).toBe(
      'https://github.com/tglazar/tab-echo | TabEcho | Repo Line 2 Tab\n' +
        'https://developer.chrome.com/docs/extensions\n\n' +
        'https://example.org/article | Article | Example | Blog\n'
    );

    const parsed = parseSavedSessionsImport(exported.content, { now: 5000 });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.format).toBe('onetab');
      expect(parsed.preserveIds).toBe(false);
      expect(parsed.skippedLines).toBe(0);
      expect(parsed.sessions).toHaveLength(2);
      expect(parsed.sessions[0]!.tabs[0]!.title).toBe('TabEcho | Repo Line 2 Tab');
      expect(parsed.sessions[0]!.tabs[1]!.title).toBeUndefined();
      expect(parsed.sessions[1]!.tabs[0]!.title).toBe('Article | Example | Blog');
      expect(parsed.sessions[0]!.createdAt).toBeGreaterThan(parsed.sessions[1]!.createdAt);
    }
  });

  it('exports and re-imports plain URL lists separated by blank lines', () => {
    const exported = formatSavedSessionsExport({
      sessions: sampleSessions,
      format: 'urls',
    });
    expect(exported.content).toBe(
      'https://github.com/tglazar/tab-echo\n' +
        'https://developer.chrome.com/docs/extensions\n\n' +
        'https://example.org/article\n'
    );

    const parsed = parseSavedSessionsImport(exported.content, { now: 9000 });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.format).toBe('urls');
      expect(parsed.preserveIds).toBe(false);
      expect(parsed.sessions).toHaveLength(2);
      expect(parsed.sessions[0]!.title).toBe('github.com + 1');
      expect(parsed.sessions[1]!.title).toBe('example.org');
    }
  });

  it('imports raw SavedSession[] array and tabecho-tabs export as a single session', () => {
    const rawArray = JSON.stringify(sampleSessions);
    const parsedArr = parseSavedSessionsImport(rawArray);
    expect(parsedArr.ok).toBe(true);
    if (parsedArr.ok) {
      expect(parsedArr.format).toBe('json');
      expect(parsedArr.preserveIds).toBe(true);
      expect(parsedArr.sessions).toHaveLength(2);
    }

    const tabsExport = JSON.stringify({
      schema: TABS_EXPORT_SCHEMA,
      version: 1,
      exportedAt: '2026-12-28T10:00:00.000Z',
      scope: 'all',
      tabCount: 2,
      tabs: [
        { title: 'One', url: 'https://one.example/', windowId: 1, pinned: true, groupId: -1 },
        { title: 'Evil', url: 'javascript:alert(1)', windowId: 1, pinned: false, groupId: -1 },
        { title: 'Two', url: 'https://two.example/', windowId: 1, pinned: false, groupId: -1 },
      ],
    });
    const parsedTabs = parseSavedSessionsImport(tabsExport, { fallbackTitle: 'Imported Tabs' });
    expect(parsedTabs.ok).toBe(true);
    if (parsedTabs.ok) {
      expect(parsedTabs.format).toBe('json');
      expect(parsedTabs.preserveIds).toBe(false);
      expect(parsedTabs.skippedLines).toBe(1);
      expect(parsedTabs.sessions).toHaveLength(1);
      expect(parsedTabs.sessions[0]!.tabs).toHaveLength(2);
      expect(parsedTabs.sessions[0]!.tabs[0]!.pinned).toBe(true);
    }
  });

  it('imports Markdown link lists (including escaped brackets and bare links)', () => {
    const md =
      '[First \\[Draft\\]](https://github.com/a%281%29/pulls)\n' +
      '- [Second](<https://example.org/wiki/Foo_(bar)>)\n' +
      '* [Bad JS](javascript:alert(1))\n\n' +
      '1. [Third](https://docs.example.com/guide)\n';
    const parsed = parseSavedSessionsImport(md);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.preserveIds).toBe(false);
      expect(parsed.skippedLines).toBe(1);
      expect(parsed.sessions).toHaveLength(2);
      expect(parsed.sessions[0]!.tabs).toEqual([
        {
          id: expect.any(String),
          url: 'https://github.com/a%281%29/pulls',
          title: 'First [Draft]',
          pinned: false,
        },
        {
          id: expect.any(String),
          url: 'https://example.org/wiki/Foo_(bar)',
          title: 'Second',
          pinned: false,
        },
      ]);
      expect(parsed.sessions[1]!.tabs[0]!.url).toBe('https://docs.example.com/guide');
    }
  });

  it('handles UTF-8 BOM and CRLF line endings', () => {
    const raw = '\uFEFFhttps://a.example/ | Alpha\r\n\r\nhttps://b.example/ | Beta\r\n';
    const parsed = parseSavedSessionsImport(raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.format).toBe('onetab');
      expect(parsed.sessions).toHaveLength(2);
    }
  });

  it('strictly rejects disallowed schemes, oversize files, empty/corrupt inputs, and wrong schemas', () => {
    expect(parseSavedSessionsImport('', { locale: 'en' }).ok).toBe(false);
    expect(parseSavedSessionsImport('   \n\n  ', { locale: 'pl' })).toEqual({
      ok: false,
      error: 'Plik importu jest pusty',
    });
    expect(parseSavedSessionsImport('{broken').ok).toBe(false);
    expect(parseSavedSessionsImport('a'.repeat(MAX_IMPORT_FILE_BYTES + 1)).ok).toBe(false);
    expect(
      parseSavedSessionsImport(
        'javascript:alert(1)\ndata:text/html,<h1>x</h1>\nvbscript:msg\nchrome://quit\nchrome:///quit\nabout:crash\nnote: buy milk\nlocalhost:3000/app\nC:\\Users\\a.txt\nmailto:user@example.com\nsteam://run/123\nview-source:javascript:alert(1)\nhttps://example.com/path - Title'
      ).ok
    ).toBe(false);
    expect(
      parseSavedSessionsImport(
        JSON.stringify({ schema: SETTINGS_BACKUP_SCHEMA, version: 1, settings: {} })
      ).ok
    ).toBe(false);
    expect(
      parseSavedSessionsImport(
        JSON.stringify({ schema: SESSIONS_EXPORT_SCHEMA, version: 99, sessions: sampleSessions })
      ).ok
    ).toBe(false);
    expect(
      parseSavedSessionsImport(
        JSON.stringify({ schema: SESSIONS_EXPORT_SCHEMA, version: 1, sessions: [] })
      ).ok
    ).toBe(false);
  });

  it('caps imported tabs per session and total sessions at configured limits', () => {
    const manyUrls = Array.from(
      { length: MAX_TABS_PER_SESSION + 5 },
      (_, i) => `https://example.com/${i}`
    ).join('\n');
    const parsedTabs = parseSavedSessionsImport(manyUrls);
    expect(parsedTabs.ok).toBe(true);
    if (parsedTabs.ok) {
      expect(parsedTabs.sessions[0]!.tabs).toHaveLength(MAX_TABS_PER_SESSION);
      expect(parsedTabs.skippedLines).toBe(5);
    }

    const manySessions = Array.from(
      { length: MAX_SAVED_SESSIONS + 3 },
      (_, i) => `https://site-${i}.example/`
    ).join('\n\n');
    const parsedSessions = parseSavedSessionsImport(manySessions);
    expect(parsedSessions.ok).toBe(true);
    if (parsedSessions.ok) {
      expect(parsedSessions.sessions).toHaveLength(MAX_SAVED_SESSIONS);
      expect(parsedSessions.skippedLines).toBe(3);
    }
  });

  it('preserves raw URLs containing | and ignores Markdown headings without skippedLines', () => {
    const fontsUrl = 'https://fonts.googleapis.com/css?family=Roboto|Open+Sans';
    const input = `# TabEcho — Open tabs (2)\n## fonts.googleapis.com (2×)\n${fontsUrl}\nhttps://example.com/a | Custom | Title\n`;
    const parsed = parseSavedSessionsImport(input);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.skippedLines).toBe(0);
      expect(parsed.sessions).toHaveLength(1);
      expect(parsed.sessions[0]!.tabs).toEqual([
        { id: expect.any(String), url: fontsUrl, pinned: false },
        {
          id: expect.any(String),
          url: 'https://example.com/a',
          title: 'Custom | Title',
          pinned: false,
        },
      ]);
    }
  });

  it('keeps the newest MAX_SAVED_SESSIONS when importing ascending JSON arrays or envelopes', () => {
    const ascending: SavedSession[] = Array.from({ length: MAX_SAVED_SESSIONS + 5 }, (_, i) => ({
      id: `s-${i}`,
      title: `Session ${i}`,
      createdAt: 1000 + i,
      updatedAt: 1000 + i,
      tabs: [{ id: `s-${i}:0`, url: `https://example-${i}.com/`, pinned: false }],
    }));

    const parsedArr = parseSavedSessionsImport(JSON.stringify(ascending));
    expect(parsedArr.ok).toBe(true);
    if (parsedArr.ok) {
      expect(parsedArr.sessions).toHaveLength(MAX_SAVED_SESSIONS);
      expect(parsedArr.sessions[0]!.id).toBe(`s-${MAX_SAVED_SESSIONS + 4}`);
      expect(parsedArr.sessions[MAX_SAVED_SESSIONS - 1]!.id).toBe('s-5');
    }

    const parsedEnv = parseSavedSessionsImport(
      JSON.stringify({
        schema: SESSIONS_EXPORT_SCHEMA,
        version: SESSIONS_EXPORT_VERSION,
        exportedAt: '2026-12-28T10:00:00.000Z',
        sessions: ascending,
      })
    );
    expect(parsedEnv.ok).toBe(true);
    if (parsedEnv.ok) {
      expect(parsedEnv.sessions).toHaveLength(MAX_SAVED_SESSIONS);
      expect(parsedEnv.sessions[0]!.id).toBe(`s-${MAX_SAVED_SESSIONS + 4}`);
      expect(parsedEnv.sessions[MAX_SAVED_SESSIONS - 1]!.id).toBe('s-5');
    }
  });

  it('round-trips saved session tab groups in JSON, sanitizes metadata, drops pinned/dangling keys, and supports v0.7 sessions', () => {
    const grouped: SavedSession = {
      id: 'g-session',
      title: 'Grouped Session',
      createdAt: 5000,
      updatedAt: 5000,
      groups: [
        { id: 'g1', title: 'Work\nTabs', color: 'blue', collapsed: true },
        { id: 'g-unused', title: 'Unused', color: 'red', collapsed: false },
        { id: 'g-bad-color', title: 'x'.repeat(80), color: 'neon' as never, collapsed: false },
      ],
      tabs: [
        { id: 't1', url: 'https://a.example/', title: 'A', pinned: true, groupKey: 'g1' },
        { id: 't2', url: 'https://b.example/', title: 'B', pinned: false, groupKey: 'g1' },
        { id: 't3', url: 'https://c.example/', title: 'C', pinned: false, groupKey: 'g-bad-color' },
        { id: 't4', url: 'https://d.example/', title: 'D', pinned: false, groupKey: 'missing' },
      ],
    };

    const exported = formatSavedSessionsExport({
      sessions: [grouped],
      format: 'json',
      exportedAt: new Date('2026-12-28T10:00:00.000Z'),
    });
    expect(exported.sessionCount).toBe(1);
    expect(exported.tabCount).toBe(4);

    const parsed = parseSavedSessionsImport(exported.content);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const session = parsed.sessions[0]!;
      expect(session.groups).toEqual([
        { id: 'g1', title: 'Work Tabs', color: 'blue', collapsed: true },
        { id: 'g-bad-color', title: 'x'.repeat(64), color: 'grey', collapsed: false },
      ]);
      expect(session.tabs).toEqual([
        { id: 't1', url: 'https://a.example/', title: 'A', pinned: true },
        { id: 't2', url: 'https://b.example/', title: 'B', pinned: false, groupKey: 'g1' },
        { id: 't3', url: 'https://c.example/', title: 'C', pinned: false, groupKey: 'g-bad-color' },
        { id: 't4', url: 'https://d.example/', title: 'D', pinned: false },
      ]);
    }

    // Backwards compatibility with v0.7 sessions without groups
    const legacy = JSON.stringify({
      schema: SESSIONS_EXPORT_SCHEMA,
      version: SESSIONS_EXPORT_VERSION,
      exportedAt: '2026-12-20T10:00:00.000Z',
      sessionCount: 1,
      tabCount: 1,
      sessions: [
        {
          id: 'legacy-1',
          title: 'Legacy',
          createdAt: 100,
          updatedAt: 100,
          tabs: [{ id: 'legacy-1:0', url: 'https://legacy.example/', pinned: false }],
        },
      ],
    });
    const parsedLegacy = parseSavedSessionsImport(legacy);
    expect(parsedLegacy.ok).toBe(true);
    if (parsedLegacy.ok) {
      expect(parsedLegacy.sessions[0]!.groups).toBeUndefined();
    }
  });
});

describe('auto snapshot export & import compatibility', () => {
  it('exports a single-window snapshot in JSON and URLs while preserving groups and pinned state', () => {
    const snapshot: AutoSnapshot = {
      id: 'snap-single',
      createdAt: 1_700_000_000_000,
      reason: 'auto',
      signature: 'sig-1',
      windowCount: 1,
      tabCount: 3,
      windows: [
        {
          groups: [{ id: 'g-work', title: 'Work', color: 'blue', collapsed: true }],
          tabs: [
            {
              id: 't1',
              url: 'https://github.com/tglazar/tab-echo',
              title: 'TabEcho',
              pinned: true,
            },
            {
              id: 't2',
              url: 'https://developer.chrome.com/docs/extensions',
              title: 'Chrome Docs',
              pinned: false,
              groupKey: 'g-work',
            },
            { id: 't3', url: 'https://example.org/', title: 'Example', pinned: false },
          ],
        },
      ],
    };

    const jsonExport = formatAutoSnapshotExport({
      snapshot,
      format: 'json',
      label: 'Snapshot Backup',
      exportedAt: new Date('2026-12-30T12:00:00.000Z'),
    });
    expect(jsonExport.extension).toBe('json');
    expect(jsonExport.sessionCount).toBe(1);
    expect(jsonExport.tabCount).toBe(3);

    const parsed = parseSavedSessionsImport(jsonExport.content);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.skippedLines).toBe(0);
      expect(parsed.sessions).toHaveLength(1);
      const session = parsed.sessions[0]!;
      expect(session.title).toBe('Snapshot Backup');
      expect(session.createdAt).toBe(snapshot.createdAt);
      expect(session.groups).toEqual([
        { id: 'g-work', title: 'Work', color: 'blue', collapsed: true },
      ]);
      expect(session.tabs[0]!.pinned).toBe(true);
      expect(session.tabs[1]!.groupKey).toBe('g-work');
      expect(session.tabs[2]!.groupKey).toBeUndefined();
    }

    const urlsExport = formatAutoSnapshotExport({
      snapshot,
      format: 'urls',
    });
    expect(urlsExport.extension).toBe('txt');
    expect(urlsExport.tabCount).toBe(3);
    expect(urlsExport.content).toBe(
      'https://github.com/tglazar/tab-echo\n' +
        'https://developer.chrome.com/docs/extensions\n' +
        'https://example.org/\n'
    );
  });

  it('exports a multi-window snapshot as separate sessions compatible with import', () => {
    const snapshot: AutoSnapshot = {
      id: 'snap-multi',
      createdAt: 1_700_000_100_000,
      reason: 'manual',
      signature: 'sig-2',
      windowCount: 2,
      tabCount: 3,
      windows: [
        {
          groups: [{ id: 'g1', title: 'Alpha', color: 'green', collapsed: false }],
          tabs: [
            { id: 'w0t0', url: 'https://a.example/', title: 'A', pinned: false, groupKey: 'g1' },
            { id: 'w0t1', url: 'https://b.example/', title: 'B', pinned: true },
          ],
        },
        {
          groups: [{ id: 'g2', title: 'Beta', color: 'purple', collapsed: true }],
          tabs: [
            { id: 'w1t0', url: 'https://c.example/', title: 'C', pinned: false, groupKey: 'g2' },
          ],
        },
      ],
    };

    const jsonExport = formatAutoSnapshotExport({
      snapshot,
      format: 'json',
      label: 'Crash Backup',
    });
    expect(jsonExport.sessionCount).toBe(2);
    expect(jsonExport.tabCount).toBe(3);

    const parsed = parseSavedSessionsImport(jsonExport.content);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.skippedLines).toBe(0);
      expect(parsed.sessions).toHaveLength(2);
      const titles = parsed.sessions.map((s) => s.title).sort();
      expect(titles).toEqual(['Crash Backup (1/2)', 'Crash Backup (2/2)']);
      const win1 = parsed.sessions.find((s) => s.id === 'snap-multi-w0')!;
      const win2 = parsed.sessions.find((s) => s.id === 'snap-multi-w1')!;
      expect(win1.groups).toEqual([{ id: 'g1', title: 'Alpha', color: 'green', collapsed: false }]);
      expect(win1.tabs[1]!.pinned).toBe(true);
      expect(win2.groups).toEqual([{ id: 'g2', title: 'Beta', color: 'purple', collapsed: true }]);
    }

    const urlsExport = formatAutoSnapshotExport({ snapshot, format: 'urls' });
    expect(urlsExport.content).toBe(
      'https://a.example/\nhttps://b.example/\n\nhttps://c.example/\n'
    );
  });

  it('chunks windows exceeding MAX_TABS_PER_SESSION without losing tabs or breaking groups on re-import', () => {
    const totalTabs = MAX_TABS_PER_SESSION + 50;
    const tabs = Array.from({ length: totalTabs }, (_, i) => ({
      id: `huge-${i}`,
      url: `https://example.org/page-${i}`,
      title: `Page ${i}`,
      pinned: i === 0,
      ...(i >= 1 && i < 10
        ? { groupKey: 'g-first-only' }
        : i >= MAX_TABS_PER_SESSION - 2 && i < MAX_TABS_PER_SESSION + 3
          ? { groupKey: 'g-shared' }
          : i >= MAX_TABS_PER_SESSION + 10
            ? { groupKey: 'g-second-only' }
            : {}),
    }));

    const snapshot: AutoSnapshot = {
      id: 'snap-huge',
      createdAt: 1_700_000_200_000,
      reason: 'auto',
      signature: 'sig-3',
      windowCount: 1,
      tabCount: totalTabs,
      windows: [
        {
          groups: [
            { id: 'g-first-only', title: 'First', color: 'blue', collapsed: false },
            { id: 'g-shared', title: 'Shared', color: 'orange', collapsed: true },
            { id: 'g-second-only', title: 'Second', color: 'cyan', collapsed: false },
          ],
          tabs,
        },
      ],
    };

    const jsonExport = formatAutoSnapshotExport({
      snapshot,
      format: 'json',
      label: 'Huge Window',
    });
    expect(jsonExport.sessionCount).toBe(2);
    expect(jsonExport.tabCount).toBe(totalTabs);

    const parsed = parseSavedSessionsImport(jsonExport.content);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.skippedLines).toBe(0);
      expect(parsed.sessions).toHaveLength(2);
      const part1 = parsed.sessions.find((s) => s.id === 'snap-huge-w0-p0')!;
      const part2 = parsed.sessions.find((s) => s.id === 'snap-huge-w0-p1')!;
      expect(part1.title).toBe('Huge Window (p1/2)');
      expect(part2.title).toBe('Huge Window (p2/2)');
      expect(part1.tabs).toHaveLength(MAX_TABS_PER_SESSION);
      expect(part2.tabs).toHaveLength(50);
      expect(part1.tabs[0]!.pinned).toBe(true);
      expect(part1.groups?.map((g) => g.id)).toEqual(['g-first-only', 'g-shared']);
      expect(part2.groups?.map((g) => g.id)).toEqual(['g-shared', 'g-second-only']);
      const allReimportedUrls = new Set(parsed.sessions.flatMap((s) => s.tabs.map((t) => t.url)));
      expect(allReimportedUrls.size).toBe(totalTabs);
    }

    const urlsExport = formatAutoSnapshotExport({ snapshot, format: 'urls' });
    expect(urlsExport.tabCount).toBe(totalTabs);
    expect(
      urlsExport.content.split('\n').filter((line) => line.startsWith('https://'))
    ).toHaveLength(totalTabs);

    const parsedUrls = parseSavedSessionsImport(urlsExport.content);
    expect(parsedUrls.ok).toBe(true);
    if (parsedUrls.ok) {
      expect(parsedUrls.skippedLines).toBe(0);
      expect(parsedUrls.sessions).toHaveLength(2);
      expect(parsedUrls.sessions[0]!.tabs).toHaveLength(MAX_TABS_PER_SESSION);
      expect(parsedUrls.sessions[1]!.tabs).toHaveLength(50);
      const allUrlReimported = new Set(
        parsedUrls.sessions.flatMap((s) => s.tabs.map((t) => t.url))
      );
      expect(allUrlReimported.size).toBe(totalTabs);
    }
  });

  it('preserves window suffix and MAX_SESSION_TITLE_LEN on multi-window chunked exports with long labels', () => {
    const totalTabs = MAX_TABS_PER_SESSION + 5;
    const snapshot: AutoSnapshot = {
      id: 'snap-long-multi',
      createdAt: 1_700_000_250_000,
      reason: 'manual',
      signature: 'sig-long-multi',
      windowCount: 2,
      tabCount: totalTabs + 1,
      windows: [
        {
          tabs: Array.from({ length: totalTabs }, (_, i) => ({
            id: `lm-${i}`,
            url: `https://long.example/${i}`,
            title: `Tab ${i}`,
            pinned: false,
          })),
        },
        {
          tabs: [{ id: 'lm-w1-0', url: 'https://second.example/', title: 'Second', pinned: false }],
        },
      ],
    };

    const longLabel = 'Very Long Snapshot Label '.repeat(5).trim();
    expect(longLabel.length).toBeGreaterThan(MAX_SESSION_TITLE_LEN);

    const exported = formatAutoSnapshotExport({
      snapshot,
      format: 'json',
      label: longLabel,
    });
    expect(exported.sessionCount).toBe(3);

    const parsed = parseSavedSessionsImport(exported.content);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.skippedLines).toBe(0);
      const p0 = parsed.sessions.find((s) => s.id === 'snap-long-multi-w0-p0')!;
      const p1 = parsed.sessions.find((s) => s.id === 'snap-long-multi-w0-p1')!;
      const w1 = parsed.sessions.find((s) => s.id === 'snap-long-multi-w1')!;
      expect(p0.title.length).toBeLessThanOrEqual(MAX_SESSION_TITLE_LEN);
      expect(p1.title.length).toBeLessThanOrEqual(MAX_SESSION_TITLE_LEN);
      expect(w1.title.length).toBeLessThanOrEqual(MAX_SESSION_TITLE_LEN);
      expect(p0.title.endsWith(' (1/2) (p1/2)')).toBe(true);
      expect(p1.title.endsWith(' (1/2) (p2/2)')).toBe(true);
      expect(w1.title.endsWith(' (2/2)')).toBe(true);
    }
  });

  it('returns empty result for an empty snapshot in JSON and URLs formats', () => {
    const emptySnapshot: AutoSnapshot = {
      id: 'snap-empty',
      createdAt: 1_700_000_300_000,
      reason: 'manual',
      signature: 'sig-empty',
      windowCount: 0,
      tabCount: 0,
      windows: [],
    };
    expect(formatAutoSnapshotExport({ snapshot: emptySnapshot, format: 'json' })).toEqual({
      content: '',
      sessionCount: 0,
      tabCount: 0,
      mimeType: 'application/json;charset=utf-8',
      extension: 'json',
    });
    expect(formatAutoSnapshotExport({ snapshot: emptySnapshot, format: 'urls' })).toEqual({
      content: '',
      sessionCount: 0,
      tabCount: 0,
      mimeType: 'text/plain;charset=utf-8',
      extension: 'txt',
    });
  });

  it('round-trips pinned flag on saved sessions JSON export/import and keeps pinned over cap', () => {
    const sessions: SavedSession[] = [
      {
        id: 'pinned-1',
        title: 'Pinned Session',
        createdAt: 1_000,
        updatedAt: 1_500,
        pinned: true,
        tabs: [{ id: 'p1:0', url: 'https://pinned.example/', pinned: false }],
      },
      {
        id: 'unpinned-1',
        title: 'Legacy Unpinned',
        createdAt: 5_000,
        updatedAt: 5_000,
        tabs: [{ id: 'u1:0', url: 'https://unpinned.example/', pinned: false }],
      },
    ];

    const exported = formatSavedSessionsExport({ sessions, format: 'json' });
    const raw = JSON.parse(exported.content) as { sessions: SavedSession[] };
    expect(raw.sessions[0]?.pinned).toBe(true);
    expect('pinned' in raw.sessions[1]!).toBe(false);

    const parsed = parseSavedSessionsImport(exported.content);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.sessions.map((s) => s.id)).toEqual(['pinned-1', 'unpinned-1']);
      expect(parsed.sessions[0]?.pinned).toBe(true);
      expect('pinned' in parsed.sessions[1]!).toBe(false);
    }

    // >200 sessions import keeps oldest pinned session while evicting older unpinned ones
    const many: SavedSession[] = [
      {
        id: 'old-pinned',
        title: 'Old Pinned',
        createdAt: 1,
        updatedAt: 1,
        pinned: true,
        tabs: [{ id: 'op:0', url: 'https://old-pinned.example/', pinned: false }],
      },
    ];
    for (let i = 2; i <= MAX_SAVED_SESSIONS + 5; i += 1) {
      many.push({
        id: `u-${i}`,
        title: `Unpinned ${i}`,
        createdAt: i,
        updatedAt: i,
        tabs: [{ id: `u-${i}:0`, url: `https://u${i}.example/`, pinned: false }],
      });
    }
    const parsedMany = parseSavedSessionsImport(
      JSON.stringify({
        schema: SESSIONS_EXPORT_SCHEMA,
        version: SESSIONS_EXPORT_VERSION,
        sessions: many,
      })
    );
    expect(parsedMany.ok).toBe(true);
    if (parsedMany.ok) {
      expect(parsedMany.sessions.length).toBe(MAX_SAVED_SESSIONS);
      expect(parsedMany.sessions[0]?.id).toBe('old-pinned');
      expect(parsedMany.sessions[0]?.pinned).toBe(true);
      expect(parsedMany.sessions.some((s) => s.id === 'u-2')).toBe(false);
    }
  });
});
