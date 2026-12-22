import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { downloadTextFile } from '../src/ui/download';
import { formatExactDateTimePl, formatRelativeTimePl } from '../src/ui/time';

describe('formatRelativeTimePl', () => {
  const now = new Date('2026-12-22T12:00:00.000Z').getTime();

  it('handles sub-minute, minute, hour, multi-day, and future timestamps', () => {
    expect(formatRelativeTimePl(now, now)).toBe('przed chwilą');
    expect(formatRelativeTimePl(now - 44_000, now)).toBe('przed chwilą');
    expect(formatRelativeTimePl(now + 10_000, now)).toBe('przed chwilą');

    const oneMinAgo = formatRelativeTimePl(now - 45_000, now);
    expect(oneMinAgo).toMatch(/minut/i);

    const fiftyNineMinAgo = formatRelativeTimePl(now - 59 * 60_000, now);
    expect(fiftyNineMinAgo).toMatch(/59/);

    const twentyThreeHoursAgo = formatRelativeTimePl(now - 23 * 3_600_000, now);
    expect(twentyThreeHoursAgo).toMatch(/23/);

    const twoDaysAgo = formatRelativeTimePl(now - 2 * 24 * 3_600_000, now);
    expect(twoDaysAgo).toMatch(/20/);

    expect(formatExactDateTimePl(now).length).toBeGreaterThan(5);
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
