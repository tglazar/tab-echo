/// <reference types="vite-plus/client" />
import { describe, expect, it } from 'vite-plus/test';
import manifestRaw from '../public/manifest.json?raw';

const backgroundModules = import.meta.glob<string>('../src/background/**/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
});

interface ManifestJson {
  manifest_version: number;
  permissions?: string[];
}

const API_TO_PERMISSION: Array<[pattern: RegExp, permission: string]> = [
  [/\bchrome\.tabs\./, 'tabs'],
  [/\bchrome\.storage\./, 'storage'],
  [/\bchrome\.contextMenus\./, 'contextMenus'],
  [/\bchrome\.tabGroups\./, 'tabGroups'],
  [/\bchrome\.alarms\./, 'alarms'],
  [/\bchrome\.sidePanel\./, 'sidePanel'],
];

describe('manifest permissions', () => {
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
});
