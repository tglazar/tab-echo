import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { downloadTextFile } from '../src/ui/download';
import { formatExactDateTime, formatRelativeTime } from '../src/ui/time';

describe('formatRelativeTime', () => {
  const now = new Date('2026-12-22T12:00:00.000Z').getTime();

  it('handles sub-minute, minute, hour, multi-day, and future timestamps in PL and EN', () => {
    expect(formatRelativeTime(now, now, 'pl')).toBe('przed chwilą');
    expect(formatRelativeTime(now - 44_000, now, 'pl')).toBe('przed chwilą');
    expect(formatRelativeTime(now + 10_000, now, 'pl')).toBe('przed chwilą');

    expect(formatRelativeTime(now, now, 'en')).toBe('just now');
    expect(formatRelativeTime(now - 44_000, now, 'en')).toBe('just now');
    expect(formatRelativeTime(now + 10_000, now, 'en')).toBe('just now');

    expect(formatRelativeTime(now - 45_000, now, 'pl')).toMatch(/minut/i);
    expect(formatRelativeTime(now - 45_000, now, 'en')).toMatch(/minute/i);

    expect(formatRelativeTime(now - 59 * 60_000, now, 'pl')).toMatch(/59/);
    expect(formatRelativeTime(now - 23 * 3_600_000, now, 'en')).toMatch(/23/);
    expect(formatRelativeTime(now - 2 * 24 * 3_600_000, now, 'en')).toMatch(/20/);

    expect(formatExactDateTime(now, 'pl').length).toBeGreaterThan(5);
    expect(formatExactDateTime(now, 'en').length).toBeGreaterThan(5);
  });
});

describe('downloadTextFile', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns false for empty content or unavailable createObjectURL', () => {
    expect(downloadTextFile('a.txt', '', 'text/plain')).toBe(false);
    vi.stubGlobal('URL', {});
    expect(downloadTextFile('a.txt', 'hello', 'text/plain')).toBe(false);
  });

  it('creates an anchor, clicks it, removes it, and revokes the object URL', () => {
    vi.useFakeTimers();
    const click = vi.fn();
    const remove = vi.fn();
    const append = vi.fn();
    const link = {
      href: '',
      download: '',
      style: { display: '' },
      click,
      remove,
    };
    const createObjectURL = vi.fn(() => 'blob:mock-url');
    const revokeObjectURL = vi.fn();

    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    vi.stubGlobal('document', {
      createElement: vi.fn(() => link),
      body: { append },
    });
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
    });

    const ok = downloadTextFile('export.json', '{"ok":true}', 'application/json');
    expect(ok).toBe(true);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(link.href).toBe('blob:mock-url');
    expect(link.download).toBe('export.json');
    expect(append).toHaveBeenCalledWith(link);
    expect(click).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
    vi.useRealTimers();
  });
});
