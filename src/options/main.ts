import { normalizeAutoSnapshots } from '../shared/auto-snapshots';
import { t } from '../shared/i18n';
import { STORAGE_KEY, loadSettings, mergeSettings } from '../shared/settings';
import {
  LOCAL_AUTO_SNAPSHOTS_KEY,
  type AutoSnapshot,
  type AutoSnapshotSettings,
  type DensityMode,
  type LanguageMode,
  type TabEchoSettings,
  type TabEchoSettingsPatch,
  type ThemeMode,
} from '../shared/types';
import { createButton } from '../ui/components/button';
import { createBrandAppIcon, el } from '../ui/components/dom';
import { createToastController } from '../ui/components/toast';
import {
  applyLanguage,
  initLanguageFromLocalStorage,
  subscribeExternalLanguageChanges,
} from '../ui/locale';
import { sendExtensionMessage } from '../ui/messaging';
import {
  applyDensity,
  applyTheme,
  subscribeExternalDensityChanges,
  subscribeExternalThemeChanges,
} from '../ui/theme';
import {
  buildAppearanceCard,
  buildAutomationCard,
  buildBackupCard,
  buildGroupingCard,
  buildMatchingCard,
  buildProtectionCard,
  buildShortcutsCard,
  type CardContext,
} from './cards';

const root = document.getElementById('app');
if (!root) {
  throw new Error('Missing #app container in options.html');
}
const appRoot: HTMLElement = root;

initLanguageFromLocalStorage();
document.title = t('options.pageTitle');

const toast = createToastController(document.body);

let currentSettingsState: TabEchoSettings | null = null;
let currentAutoSnapshots: readonly AutoSnapshot[] = [];
let whitelistDebounceTimer: number | undefined;
let resetConfirmTimer: number | undefined;
let deepLinkHighlightTimer: number | undefined;
let deepLinkedSection: HTMLElement | null = null;
let syncThemeControls: ((mode: ThemeMode) => void) | null = null;
let syncDensityControls: ((mode: DensityMode) => void) | null = null;
let syncLanguageControls: ((mode: LanguageMode) => void) | null = null;
let syncAutoSnapshotControls: ((autoSnapshot: AutoSnapshotSettings) => void) | null = null;
let refreshAutoSnapshotsStatus: ((snapshots?: readonly AutoSnapshot[]) => void) | null = null;
let disposeBackupCard: (() => void) | null = null;
let activeTocObserver: IntersectionObserver | null = null;

const TOC_SECTIONS = [
  { id: 'appearance', labelKey: 'options.toc.appearance' },
  { id: 'matching', labelKey: 'options.toc.matching' },
  { id: 'protection', labelKey: 'options.toc.protection' },
  { id: 'automation', labelKey: 'options.toc.automation' },
  { id: 'grouping', labelKey: 'options.toc.grouping' },
  { id: 'backup', labelKey: 'options.toc.backup' },
  { id: 'shortcuts', labelKey: 'options.toc.shortcuts' },
] as const;

function buildTableOfContents(sections: readonly HTMLElement[]): HTMLElement {
  const linkById = new Map<string, HTMLAnchorElement>();

  const setActiveLink = (activeId: string) => {
    for (const [id, link] of linkById.entries()) {
      if (id === activeId) {
        link.setAttribute('aria-current', 'location');
      } else {
        link.removeAttribute('aria-current');
      }
    }
  };

  const list = el(
    'ul',
    { className: 'options-toc__list' },
    TOC_SECTIONS.map((item, index) => {
      const link = el('a', {
        className: 'options-toc__link',
        text: t(item.labelKey),
        attrs: {
          href: `#${item.id}`,
          'aria-current': index === 0 ? 'location' : undefined,
        },
      });
      link.addEventListener('click', () => {
        setActiveLink(item.id);
      });
      linkById.set(item.id, link);
      return el('li', { className: 'options-toc__item' }, [link]);
    })
  );

  if (typeof IntersectionObserver === 'function' && sections.length > 0) {
    const visibleRatios = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).id;
          if (!id) continue;
          if (entry.isIntersecting) {
            visibleRatios.set(id, entry.intersectionRatio);
          } else {
            visibleRatios.delete(id);
          }
        }
        let bestId: string | undefined;
        let bestRatio = -1;
        for (const item of TOC_SECTIONS) {
          const ratio = visibleRatios.get(item.id);
          if (ratio !== undefined && ratio > bestRatio) {
            bestRatio = ratio;
            bestId = item.id;
          }
        }
        if (bestId) {
          setActiveLink(bestId);
        }
      },
      {
        rootMargin: '-12% 0px -65% 0px',
        threshold: [0, 0.25, 0.5, 0.75, 1],
      }
    );
    for (const section of sections) {
      observer.observe(section);
    }
    activeTocObserver = observer;
  }

  return el(
    'nav',
    {
      className: 'options-toc',
      attrs: { 'aria-label': t('options.toc.aria') },
    },
    [list]
  );
}

function getExtensionVersion(): string {
  try {
    return chrome.runtime.getManifest?.().version ?? '0.1.0';
  } catch {
    return '0.1.0';
  }
}

async function persistPatch(
  patch: TabEchoSettingsPatch,
  successMsg = t('options.saved'),
  showToast = true
): Promise<TabEchoSettings> {
  const updated = await sendExtensionMessage<TabEchoSettings>({
    type: 'UPDATE_SETTINGS',
    patch,
  });
  currentSettingsState = updated;
  if (showToast) {
    toast.show(successMsg, 'success', 1600);
  }
  return updated;
}

interface RenderOptionsArgs {
  focusSelector?: string;
  anchorSelector?: string;
}

function renderOptions(settings: TabEchoSettings, options?: RenderOptionsArgs): void {
  const anchorBeforeTop = options?.anchorSelector
    ? appRoot.querySelector<HTMLElement>(options.anchorSelector)?.getBoundingClientRect().top
    : undefined;

  currentSettingsState = settings;
  applyLanguage(settings.language);
  document.title = t('options.pageTitle');
  applyTheme(settings.theme);
  applyDensity(settings.density);
  if (whitelistDebounceTimer !== undefined) {
    window.clearTimeout(whitelistDebounceTimer);
    whitelistDebounceTimer = undefined;
  }
  if (resetConfirmTimer !== undefined) {
    window.clearTimeout(resetConfirmTimer);
    resetConfirmTimer = undefined;
  }
  if (deepLinkHighlightTimer !== undefined) {
    window.clearTimeout(deepLinkHighlightTimer);
    deepLinkHighlightTimer = undefined;
  }
  if (deepLinkedSection) {
    deepLinkedSection.classList.remove('is-deep-linked');
    deepLinkedSection = null;
  }
  if (disposeBackupCard) {
    disposeBackupCard();
    disposeBackupCard = null;
  }
  if (activeTocObserver) {
    activeTocObserver.disconnect();
    activeTocObserver = null;
  }

  const resetContainer = el('div', { className: 'reset-controls' });

  const renderResetIdle = () => {
    if (resetConfirmTimer !== undefined) {
      window.clearTimeout(resetConfirmTimer);
      resetConfirmTimer = undefined;
    }
    resetContainer.replaceChildren(
      createButton({
        label: t('options.resetButton'),
        variant: 'secondary',
        size: 'sm',
        onClick: renderResetConfirm,
      })
    );
  };

  const renderResetConfirm = () => {
    if (resetConfirmTimer !== undefined) {
      window.clearTimeout(resetConfirmTimer);
    }
    resetContainer.replaceChildren(
      createButton({
        label: t('common.cancel'),
        variant: 'ghost',
        size: 'sm',
        onClick: renderResetIdle,
      }),
      createButton({
        label: t('options.resetConfirm'),
        variant: 'danger-solid',
        size: 'sm',
        onClick: async () => {
          const previous = currentSettingsState;
          try {
            const reset = await sendExtensionMessage<TabEchoSettings>({ type: 'RESET_SETTINGS' });
            renderOptions(reset);
            toast.show(t('options.resetDone'), 'info', {
              durationMs: 6000,
              action: previous
                ? {
                    label: t('common.undo'),
                    onClick: async () => {
                      try {
                        const restored = await persistPatch(
                          previous,
                          t('options.resetUndone'),
                          false
                        );
                        renderOptions(restored);
                        toast.show(t('options.resetUndone'), 'success', 2000);
                      } catch (err) {
                        toast.show(
                          err instanceof Error ? err.message : t('error.undoReset'),
                          'error'
                        );
                      }
                    },
                  }
                : undefined,
            });
          } catch (err) {
            toast.show(err instanceof Error ? err.message : t('error.resetSettings'), 'error');
            renderResetIdle();
          }
        },
      })
    );
    resetConfirmTimer = window.setTimeout(renderResetIdle, 5000);
  };

  renderResetIdle();

  const header = el('header', { className: 'options-header' }, [
    el('div', { className: 'options-brand' }, [
      createBrandAppIcon(38, 'options-brand__icon'),
      el('div', { className: 'options-brand__text' }, [
        el('h1', { className: 'options-brand__title', text: t('options.pageTitle') }),
        el('p', {
          className: 'options-brand__subtitle',
          text: t('options.subtitle'),
        }),
      ]),
    ]),
    resetContainer,
  ]);

  const ctx: CardContext = {
    settings,
    getSettings: () => currentSettingsState,
    setLanguageLocal: (mode) => {
      if (currentSettingsState) currentSettingsState.language = mode;
    },
    setThemeLocal: (mode) => {
      if (currentSettingsState) currentSettingsState.theme = mode;
    },
    setDensityLocal: (mode) => {
      if (currentSettingsState) currentSettingsState.density = mode;
    },
    setSurfaceLocal: (mode) => {
      if (currentSettingsState) currentSettingsState.openSurface = mode;
    },
    persistPatch,
    onReplaceSettings: renderOptions,
    toast,
    getWhitelistTimer: () => whitelistDebounceTimer,
    setWhitelistTimer: (timer) => {
      whitelistDebounceTimer = timer;
    },
  };

  const appearance = buildAppearanceCard(ctx);
  syncLanguageControls = appearance.syncLanguageControls;
  syncThemeControls = appearance.syncThemeControls;
  syncDensityControls = appearance.syncDensityControls;

  const backup = buildBackupCard(ctx, currentAutoSnapshots, (snapshots) => {
    currentAutoSnapshots = snapshots;
  });
  syncAutoSnapshotControls = backup.syncAutoSnapshotControls;
  refreshAutoSnapshotsStatus = (nextSnapshots) => {
    if (nextSnapshots !== undefined) {
      currentAutoSnapshots = nextSnapshots;
    }
    backup.refreshAutoSnapshotsStatus(currentAutoSnapshots);
  };
  disposeBackupCard = backup.dispose;

  const footer = el('footer', { className: 'options-footer' }, [
    el('span', { text: t('options.footerMeta', { version: getExtensionVersion() }) }),
    el('span', { text: t('options.footerPrivacy') }),
  ]);

  const cards = [
    appearance.card,
    buildMatchingCard(ctx),
    buildProtectionCard(ctx),
    buildAutomationCard(ctx),
    buildGroupingCard(ctx),
    backup.card,
    buildShortcutsCard(),
  ];

  const toc = buildTableOfContents(cards);
  const mainColumn = el('div', { className: 'options-main' }, [header, ...cards, footer]);
  const layout = el('div', { className: 'options-layout' }, [toc, mainColumn]);

  appRoot.replaceChildren(layout);

  if (anchorBeforeTop !== undefined && options?.anchorSelector) {
    const anchorAfterTop = appRoot
      .querySelector<HTMLElement>(options.anchorSelector)
      ?.getBoundingClientRect().top;
    if (anchorAfterTop !== undefined && Math.abs(anchorAfterTop - anchorBeforeTop) > 0.5) {
      window.scrollBy(0, anchorAfterTop - anchorBeforeTop);
    }
  }

  if (options?.focusSelector) {
    appRoot.querySelector<HTMLElement>(options.focusSelector)?.focus({ preventScroll: true });
  }
}

subscribeExternalLanguageChanges((language) => {
  applyLanguage(language, false);
  if (currentSettingsState) {
    currentSettingsState.language = language;
    renderOptions(currentSettingsState, { anchorSelector: '#language-select' });
  } else {
    syncLanguageControls?.(language);
  }
});

subscribeExternalThemeChanges((theme) => {
  applyTheme(theme, false);
  if (currentSettingsState) currentSettingsState.theme = theme;
  syncThemeControls?.(theme);
});

subscribeExternalDensityChanges((density) => {
  applyDensity(density, false);
  if (currentSettingsState) currentSettingsState.density = density;
  syncDensityControls?.(density);
});

if (chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[LOCAL_AUTO_SNAPSHOTS_KEY]) {
      const normalized = normalizeAutoSnapshots(changes[LOCAL_AUTO_SNAPSHOTS_KEY].newValue);
      currentAutoSnapshots = normalized;
      refreshAutoSnapshotsStatus?.(normalized);
    } else if (areaName === 'sync' && changes[STORAGE_KEY]) {
      const merged = mergeSettings(
        changes[STORAGE_KEY].newValue as TabEchoSettingsPatch | undefined
      );
      const prev = currentSettingsState?.autoSnapshot;
      const next = merged.autoSnapshot;
      const autoSnapshotChanged =
        !prev ||
        prev.enabled !== next.enabled ||
        prev.intervalMinutes !== next.intervalMinutes ||
        prev.maxSnapshots !== next.maxSnapshots;
      if (currentSettingsState) {
        currentSettingsState.autoSnapshot = next;
      }
      if (autoSnapshotChanged) {
        syncAutoSnapshotControls?.(next);
      }
    }
  });
}

window.addEventListener('pagehide', () => {
  if (disposeBackupCard) {
    disposeBackupCard();
    disposeBackupCard = null;
  }
  if (deepLinkHighlightTimer !== undefined) {
    window.clearTimeout(deepLinkHighlightTimer);
    deepLinkHighlightTimer = undefined;
  }
  if (deepLinkedSection) {
    deepLinkedSection.classList.remove('is-deep-linked');
    deepLinkedSection = null;
  }
});

function highlightDeepLinkedSection(section: HTMLElement): void {
  if (deepLinkHighlightTimer !== undefined) {
    window.clearTimeout(deepLinkHighlightTimer);
    deepLinkHighlightTimer = undefined;
  }
  if (deepLinkedSection && deepLinkedSection !== section) {
    deepLinkedSection.classList.remove('is-deep-linked');
  }
  deepLinkedSection = section;
  section.classList.remove('is-deep-linked');
  section.getBoundingClientRect();
  section.classList.add('is-deep-linked');
  deepLinkHighlightTimer = window.setTimeout(() => {
    section.classList.remove('is-deep-linked');
    if (deepLinkedSection === section) {
      deepLinkedSection = null;
    }
    deepLinkHighlightTimer = undefined;
  }, 2200);
}

function focusSectionFromHash(): void {
  if (window.location.hash === '#import-sessions') {
    const section = document.getElementById('saved-sessions-backup');
    section?.scrollIntoView({ block: 'center' });
    if (section) highlightDeepLinkedSection(section);
    document.getElementById('import-sessions-btn')?.focus({ preventScroll: true });
    return;
  }
  if (window.location.hash === '#auto-snapshots') {
    const section = document.getElementById('auto-snapshots');
    section?.scrollIntoView({ block: 'center' });
    if (section) highlightDeepLinkedSection(section);
    document.getElementById('auto-snapshots-enabled')?.focus({ preventScroll: true });
  }
}

window.addEventListener('hashchange', focusSectionFromHash);

async function init(): Promise<void> {
  try {
    const [settings, snapshots] = await Promise.all([
      loadSettings(),
      sendExtensionMessage<AutoSnapshot[]>({ type: 'GET_AUTO_SNAPSHOTS' }).catch(() => []),
    ]);
    currentAutoSnapshots = snapshots;
    applyLanguage(settings.language);
    document.title = t('options.pageTitle');
    applyTheme(settings.theme);
    applyDensity(settings.density);
    renderOptions(settings);
    focusSectionFromHash();
  } catch (err) {
    toast.show(err instanceof Error ? err.message : t('error.loadSettings'), 'error');
  }
}

void init();
