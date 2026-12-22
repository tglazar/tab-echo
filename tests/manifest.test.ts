/// <reference types="vite-plus/client" />
import { describe, expect, it } from 'vite-plus/test';
import manifestRaw from '../public/manifest.json?raw';
import enMessagesRaw from '../public/_locales/en/messages.json?raw';
import plMessagesRaw from '../public/_locales/pl/messages.json?raw';

const backgroundModules = import.meta.glob<string>('../src/background/**/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
});

interface ManifestJson {
  manifest_version: number;
  default_locale?: string;
  permissions?: string[];
}

type MessagesJson = Record<string, { message: string }>;

const API_TO_PERMISSION: Array<[pattern: RegExp, permission: string]> = [
  [/\bchrome\.tabs\./, 'tabs'],
  [/\bchrome\.storage\./, 'storage'],
  [/\bchrome\.contextMenus\./, 'contextMenus'],
  [/\bchrome\.tabGroups\./, 'tabGroups'],
  [/\bchrome\.alarms\./, 'alarms'],
  [/\bchrome\.sidePanel\./, 'sidePanel'],
];

describe('manifest permissions and localization', () => {
  it('uses Manifest V3 and declares permissions for every chrome.* API used in src/background/', () => {
    const manifest = JSON.parse(manifestRaw) as ManifestJson;
    const sources = Object.values(backgroundModules);

    expect(manifest.manifest_version).toBe(3);
    expect(sources.length).toBeGreaterThan(1);

    const combinedSource = sources.join('\n');
    const declared = new Set(manifest.permissions ?? []);
    const missing: string[] = [];

    for (const [pattern, permission] of API_TO_PERMISSION) {
      if (pattern.test(combinedSource) && !declared.has(permission)) {
        missing.push(permission);
      }
    }

    expect(missing).toEqual([]);
  });

  it('declares default_locale and defines every __MSG_*__ key in both EN and PL _locales', () => {
    const manifest = JSON.parse(manifestRaw) as ManifestJson;
    const enMessages = JSON.parse(enMessagesRaw) as MessagesJson;
    const plMessages = JSON.parse(plMessagesRaw) as MessagesJson;

    expect(manifest.default_locale).toBe('en');

    const msgRefs = Array.from(
      new Set(Array.from(manifestRaw.matchAll(/__MSG_([a-zA-Z0-9_]+)__/g), (m) => m[1]!))
    );
    expect(msgRefs.length).toBeGreaterThan(0);

    for (const key of msgRefs) {
      expect(enMessages[key]?.message.length).toBeGreaterThan(0);
      expect(plMessages[key]?.message.length).toBeGreaterThan(0);
    }
  });
});
