import { t } from '../shared/i18n';
import { loadSettings } from '../shared/settings';
import type {
  DensityMode,
  LanguageMode,
  TabEchoSettings,
  TabEchoSettingsPatch,
  ThemeMode,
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
let whitelistDebounceTimer: number | undefined;
let resetConfirmTimer: number | undefined;
let syncThemeControls: ((mode: ThemeMode) => void) | null = null;
let syncDensityControls: ((mode: DensityMode) => void) | null = null;
let syncLanguageControls: ((mode: LanguageMode) => void) | null = null;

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

  const footer = el('footer', { className: 'options-footer' }, [
    el('span', { text: t('options.footerMeta', { version: getExtensionVersion() }) }),
    el('span', { text: t('options.footerPrivacy') }),
  ]);

  appRoot.replaceChildren(
    header,
    appearance.card,
    buildMatchingCard(ctx),
    buildProtectionCard(ctx),
    buildAutomationCard(ctx),
    buildGroupingCard(ctx),
    buildBackupCard(ctx),
    buildShortcutsCard(),
    footer
  );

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

function focusImportSessionsFromHash(): void {
  if (window.location.hash !== '#import-sessions') return;
  const section = document.getElementById('saved-sessions-backup');
  section?.scrollIntoView({ block: 'center' });
  const importBtn = document.getElementById('import-sessions-btn');
  importBtn?.focus({ preventScroll: true });
}

window.addEventListener('hashchange', focusImportSessionsFromHash);

async function init(): Promise<void> {
  try {
    const settings = await loadSettings();
    applyLanguage(settings.language);
    document.title = t('options.pageTitle');
    applyTheme(settings.theme);
    applyDensity(settings.density);
    renderOptions(settings);
    focusImportSessionsFromHash();
  } catch (err) {
    toast.show(err instanceof Error ? err.message : t('error.loadSettings'), 'error');
  }
}

void init();
