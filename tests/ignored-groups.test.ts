import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  MAX_IGNORED_GROUPS,
  SESSION_IGNORED_GROUPS_KEY,
  clearIgnoredGroups,
  getIgnoredGroupKeys,
  getIgnoredGroups,
  ignoreDuplicateGroup,
  normalizeIgnoredGroups,
  unignoreDuplicateGroup,
} from '../src/background/ignored-groups';
import type { IgnoredDuplicateGroupRecord } from '../src/shared/types';

function setupSessionStorageMock() {
  const session: Record<string, unknown> = {};
  const mockChrome = {
    storage: {
      session: {
        get: vi.fn(async (key?: string) => (key ? { [key]: session[key] } : { ...session })),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(session, items);
        }),
        remove: vi.fn(async (key: string) => {
          delete session[key];
        }),
      },
    },
  };
  vi.stubGlobal('chrome', mockChrome);
  return { session, mockChrome };
}

describe('ignored-groups storage module', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setupSessionStorageMock();
  });

  it('normalizes valid records and drops invalid entries', () => {
    const raw: unknown = [
      {
        key: 'w:1|https://example.com/',
        displayUrl: 'https://example.com/',
        hostname: 'example.com',
        createdAt: 1000,
      },
      {
        key: 'w:2|https://secret.example/',
        displayUrl: 'https://secret.example/',
        hostname: 'secret.example',
        createdAt: 2000,
        incognito: true,
      },
      {
        key: 'w:3|https://normal.example/',
        displayUrl: 'https://normal.example/',
        hostname: 'normal.example',
        createdAt: 3000,
        incognito: false,
      },
      { key: '', displayUrl: 'https://bad.com/', hostname: 'bad.com', createdAt: 10 },
      { key: 'ok', displayUrl: '', hostname: 'bad.com', createdAt: 10 },
      { key: 'ok', displayUrl: 'https://bad.com/', hostname: 'bad.com', createdAt: Number.NaN },
      null,
      'corrupt',
    ];

    const normalized = normalizeIgnoredGroups(raw);
    expect(normalized).toEqual([
      {
        key: 'w:1|https://example.com/',
        displayUrl: 'https://example.com/',
        hostname: 'example.com',
        createdAt: 1000,
      },
      {
        key: 'w:2|https://secret.example/',
        displayUrl: 'https://secret.example/',
        hostname: 'secret.example',
        createdAt: 2000,
        incognito: true,
      },
      {
        key: 'w:3|https://normal.example/',
        displayUrl: 'https://normal.example/',
        hostname: 'normal.example',
        createdAt: 3000,
      },
    ]);
    expect('incognito' in normalized[2]!).toBe(false);
  });

  it('stores ignored groups in session storage and returns most recent first', async () => {
    const first = await ignoreDuplicateGroup({
      key: 'w:1|https://a.example/',
      displayUrl: 'https://a.example/',
      hostname: 'a.example',
    });
    const second = await ignoreDuplicateGroup({
      key: 'w:1|https://b.example/',
      displayUrl: 'https://b.example/',
      hostname: 'b.example',
    });

    expect(first).not.toBeNull();
    expect(second).not.toBeNull();

    const list = await getIgnoredGroups(false);
    expect(list.map((item) => item.key)).toEqual([
      'w:1|https://b.example/',
      'w:1|https://a.example/',
    ]);

    const keys = await getIgnoredGroupKeys(false);
    expect(keys.has('w:1|https://a.example/')).toBe(true);
    expect(keys.has('w:1|https://b.example/')).toBe(true);
  });

  it('rejects empty key or displayUrl without mutating storage', async () => {
    const { mockChrome } = setupSessionStorageMock();
    expect(
      await ignoreDuplicateGroup({ key: '   ', displayUrl: 'https://a.com/', hostname: 'a.com' })
    ).toBeNull();
    expect(
      await ignoreDuplicateGroup({ key: 'w:1|a', displayUrl: '   ', hostname: 'a.com' })
    ).toBeNull();
    expect(mockChrome.storage.session.set).not.toHaveBeenCalled();
  });

  it('enforces MAX_IGNORED_GROUPS cap by retaining newest records', async () => {
    for (let i = 0; i < MAX_IGNORED_GROUPS + 10; i += 1) {
      await ignoreDuplicateGroup({
        key: `w:1|https://site-${i}.example/`,
        displayUrl: `https://site-${i}.example/`,
        hostname: `site-${i}.example`,
      });
    }

    const list = await getIgnoredGroups(false);
    expect(list).toHaveLength(MAX_IGNORED_GROUPS);
    expect(list[0]?.key).toBe(`w:1|https://site-${MAX_IGNORED_GROUPS + 9}.example/`);
    expect(list[list.length - 1]?.key).toBe('w:1|https://site-10.example/');
  });

  it('strictly isolates Incognito records from normal windows', async () => {
    await ignoreDuplicateGroup({
      key: 'all|https://shared.example/',
      displayUrl: 'https://shared.example/',
      hostname: 'shared.example',
      incognito: false,
    });
    await ignoreDuplicateGroup({
      key: 'all|https://shared.example/',
      displayUrl: 'https://shared.example/',
      hostname: 'shared.example',
      incognito: true,
    });
    await ignoreDuplicateGroup({
      key: 'w:99|https://private.example/',
      displayUrl: 'https://private.example/',
      hostname: 'private.example',
      incognito: true,
    });

    // Normal window never sees Incognito records
    const normalList = await getIgnoredGroups(false);
    expect(normalList.map((r) => r.key)).toEqual(['all|https://shared.example/']);
    expect(normalList[0]?.incognito).toBeUndefined();

    // Incognito window sees all records including its own
    const incognitoList = await getIgnoredGroups(true);
    expect(incognitoList).toHaveLength(3);

    // Unignoring from normal window preserves Incognito records with the same key
    expect(await unignoreDuplicateGroup('all|https://shared.example/', false)).toBe(true);
    expect(await getIgnoredGroups(false)).toEqual([]);
    const stillInIncognito = await getIgnoredGroups(true);
    expect(stillInIncognito).toHaveLength(2);
    expect(stillInIncognito.every((r) => r.incognito === true)).toBe(true);

    // Normal window cannot unignore an Incognito-only record
    expect(await unignoreDuplicateGroup('w:99|https://private.example/', false)).toBe(false);
    expect(await getIgnoredGroups(true)).toHaveLength(2);

    // Clearing from normal window preserves Incognito records
    await ignoreDuplicateGroup({
      key: 'w:1|https://normal-only.example/',
      displayUrl: 'https://normal-only.example/',
      hostname: 'normal-only.example',
    });
    expect(await clearIgnoredGroups(false)).toBe(1);
    expect(await getIgnoredGroups(false)).toEqual([]);
    expect(await getIgnoredGroups(true)).toHaveLength(2);

    // Clearing from Incognito clears everything
    expect(await clearIgnoredGroups(true)).toBe(2);
    expect(await getIgnoredGroups(true)).toEqual([]);
  });

  it('serializes concurrent ignoreDuplicateGroup writes via promise lock', async () => {
    await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        ignoreDuplicateGroup({
          key: `w:1|https://concurrent-${idx}.example/`,
          displayUrl: `https://concurrent-${idx}.example/`,
          hostname: `concurrent-${idx}.example`,
        })
      )
    );

    const list = await getIgnoredGroups(false);
    expect(list).toHaveLength(12);
    const keys = new Set(list.map((r) => r.key));
    expect(keys.size).toBe(12);
  });

  it('handles storage read errors gracefully', async () => {
    const { session, mockChrome } = setupSessionStorageMock();
    session[SESSION_IGNORED_GROUPS_KEY] = [
      {
        key: 'k',
        displayUrl: 'https://k.example/',
        hostname: 'k.example',
        createdAt: 1,
      },
    ] satisfies IgnoredDuplicateGroupRecord[];
    mockChrome.storage.session.get.mockRejectedValue(new Error('boom'));

    expect(await getIgnoredGroups(false)).toEqual([]);
    expect(await getIgnoredGroupKeys(false)).toEqual(new Set());
  });
});
