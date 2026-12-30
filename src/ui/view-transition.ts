type ViewTransitionLike = {
  finished?: Promise<unknown>;
};

type DocumentWithViewTransition = Document & {
  startViewTransition?: (callback: () => void) => ViewTransitionLike | undefined;
};

export function canUseViewTransitions(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  const doc = document as DocumentWithViewTransition;
  if (typeof doc.startViewTransition !== 'function') return false;
  if (typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
  } catch {
    return false;
  }
}

export function runViewTransition(update: () => void): boolean {
  if (!canUseViewTransitions()) {
    update();
    return false;
  }

  let updated = false;
  const safeUpdate = () => {
    if (updated) return;
    updated = true;
    update();
  };

  try {
    const doc = document as DocumentWithViewTransition;
    const transition = doc.startViewTransition!(safeUpdate);
    transition?.finished?.catch(() => {
      // Ignore aborted transitions when switching views rapidly.
    });
    return true;
  } catch {
    safeUpdate();
    return false;
  }
}
