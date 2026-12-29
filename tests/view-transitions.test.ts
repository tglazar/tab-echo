import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { canUseViewTransitions, runViewTransition } from '../src/ui/view-transition';

describe('view transitions gating', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('runs update synchronously when startViewTransition is unsupported', () => {
    vi.stubGlobal('document', {});
    vi.stubGlobal('window', {
      matchMedia: vi.fn(() => ({ matches: true })),
    });

    const update = vi.fn();
    expect(canUseViewTransitions()).toBe(false);
    expect(runViewTransition(update)).toBe(false);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('skips view transitions when prefers-reduced-motion is reduce', () => {
    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return { finished: Promise.resolve() };
    });
    vi.stubGlobal('document', { startViewTransition });
    vi.stubGlobal('window', {
      matchMedia: vi.fn(() => ({ matches: false })),
    });

    const update = vi.fn();
    expect(canUseViewTransitions()).toBe(false);
    expect(runViewTransition(update)).toBe(false);
    expect(startViewTransition).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('uses startViewTransition and swallows aborted finished rejections', async () => {
    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return { finished: Promise.reject(new Error('Transition aborted')) };
    });
    vi.stubGlobal('document', { startViewTransition });
    vi.stubGlobal('window', {
      matchMedia: vi.fn(() => ({ matches: true })),
    });

    const update = vi.fn();
    expect(canUseViewTransitions()).toBe(true);
    expect(runViewTransition(update)).toBe(true);
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    await Promise.resolve();
  });

  it('falls back cleanly once if startViewTransition throws synchronously', () => {
    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      throw new Error('Invalid state');
    });
    vi.stubGlobal('document', { startViewTransition });
    vi.stubGlobal('window', {
      matchMedia: vi.fn(() => ({ matches: true })),
    });

    const update = vi.fn();
    expect(runViewTransition(update)).toBe(false);
    expect(update).toHaveBeenCalledTimes(1);
  });
});
