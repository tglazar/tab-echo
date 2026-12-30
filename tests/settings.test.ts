import { describe, expect, it } from 'vite-plus/test';
import {
  DEFAULT_SETTINGS,
  clampMaxAutoSnapshots,
  clampMinTabs,
  mergeSettings,
  parseWhitelistInput,
} from '../src/shared/settings';

describe('settings helpers', () => {
  it('clamps minTabsPerDomain between 2 and 20', () => {
    expect(clampMinTabs(0)).toBe(2);
    expect(clampMinTabs(1)).toBe(2);
    expect(clampMinTabs(5)).toBe(5);
    expect(clampMinTabs(99)).toBe(20);
    expect(clampMinTabs(Number.NaN)).toBe(2);
  });

  it('clamps maxSnapshots between 5 and 50', () => {
    expect(clampMaxAutoSnapshots(0)).toBe(5);
    expect(clampMaxAutoSnapshots(4)).toBe(5);
    expect(clampMaxAutoSnapshots(20)).toBe(20);
    expect(clampMaxAutoSnapshots(99)).toBe(50);
    expect(clampMaxAutoSnapshots(Number.NaN)).toBe(20);
  });

  it('merges partial and malformed settings safely', () => {
    const merged = mergeSettings({
      language: 'pl',
      theme: 'dark',
      openSurface: 'sidepanel',
      matchMode: 'invalid' as never,
      scope: 'all-windows',
      whitelistDomains: ['HTTPS://WWW.Example.com/path', 'localhost', 'example.com'],
      autoDedup: { enabled: true },
      domainGrouping: { enabled: true, minTabsPerDomain: 42 },
    });

    expect(merged.language).toBe('pl');
    expect(merged.theme).toBe('dark');
    expect(merged.openSurface).toBe('sidepanel');
    expect(merged.matchMode).toBe(DEFAULT_SETTINGS.matchMode);
    expect(merged.scope).toBe('all-windows');
    expect(merged.protectPinned).toBe(true);
    expect(merged.protectSplitView).toBe(true);
    expect(merged.whitelistDomains).toEqual(['example.com', 'localhost']);
    expect(merged.autoDedup).toEqual({ enabled: true, focusExisting: true });
    expect(merged.domainGrouping).toEqual({
      enabled: true,
      minTabsPerDomain: 20,
      collapseGroups: false,
    });

    const invalidTheme = mergeSettings({
      language: 'de' as never,
      theme: 'sepia' as never,
      density: 'ultra' as never,
      openSurface: 'floating' as never,
    });
    expect(invalidTheme.language).toBe('system');
    expect(invalidTheme.theme).toBe('system');
    expect(invalidTheme.density).toBe('comfortable');
    expect(invalidTheme.openSurface).toBe('popup');

    const compact = mergeSettings({ density: 'compact' });
    expect(compact.density).toBe('compact');

    expect(DEFAULT_SETTINGS.protectSplitView).toBe(true);
    const customKeepAndSplit = mergeSettings({
      keepStrategy: 'last-accessed',
      protectSplitView: false,
    });
    expect(customKeepAndSplit.keepStrategy).toBe('last-accessed');
    expect(customKeepAndSplit.protectSplitView).toBe(false);

    const invalidSplit = mergeSettings({
      protectSplitView: 'yes' as never,
    });
    expect(invalidSplit.protectSplitView).toBe(true);

    expect(DEFAULT_SETTINGS.skipAlreadyOpenOnRestore).toBe(true);
    expect(mergeSettings({ skipAlreadyOpenOnRestore: false }).skipAlreadyOpenOnRestore).toBe(false);
    expect(
      mergeSettings({ skipAlreadyOpenOnRestore: 'yes' as never }).skipAlreadyOpenOnRestore
    ).toBe(true);

    expect(DEFAULT_SETTINGS.domainQueryRules).toHaveLength(4);
    expect(
      mergeSettings({
        domainQueryRules: [
          { domain: 'WWW.GitHub.com', keepParams: ['Tab', 'tab', 'q'], enabled: true },
          { domain: '', keepParams: ['x'], enabled: true },
        ],
      }).domainQueryRules
    ).toEqual([{ domain: 'github.com', keepParams: ['tab', 'q'], enabled: true }]);
    expect(mergeSettings({ domainQueryRules: [] }).domainQueryRules).toEqual([]);

    expect(DEFAULT_SETTINGS.lazyRestoreOnLargeSessions).toBe(true);
    expect(mergeSettings({ lazyRestoreOnLargeSessions: false }).lazyRestoreOnLargeSessions).toBe(
      false
    );
    expect(
      mergeSettings({ lazyRestoreOnLargeSessions: 'yes' as never }).lazyRestoreOnLargeSessions
    ).toBe(true);

    expect(DEFAULT_SETTINGS.autoSnapshot).toEqual({
      enabled: false,
      intervalMinutes: 30,
      maxSnapshots: 20,
    });
    expect(
      mergeSettings({
        autoSnapshot: { enabled: true, intervalMinutes: 60, maxSnapshots: 80 },
      }).autoSnapshot
    ).toEqual({
      enabled: true,
      intervalMinutes: 60,
      maxSnapshots: 50,
    });
    expect(
      mergeSettings({
        autoSnapshot: {
          enabled: 'yes' as never,
          intervalMinutes: 45 as never,
          maxSnapshots: 1,
        },
      }).autoSnapshot
    ).toEqual({
      enabled: false,
      intervalMinutes: 30,
      maxSnapshots: 5,
    });
  });

  it('parses whitelist input separated by newlines, commas, or spaces', () => {
    expect(
      parseWhitelistInput(
        'https://www.google.com/search?q=1, localhost:3000\n  app.internal.io; google.com; www.com'
      )
    ).toEqual(['google.com', 'localhost', 'app.internal.io', 'www.com']);
  });
});
