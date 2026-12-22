import { loadSettings } from '../shared/settings';
import type {
  DensityMode,
  TabEchoSettings,
  TabEchoSettingsPatch,
  ThemeMode,
} from '../shared/types';
import { createButton } from '../ui/components/button';
import { createBrandAppIcon, el } from '../ui/components/dom';
import { createToastController } from '../ui/components/toast';
import { sendExtensionMessage } from '../ui/messaging';
import {
  applyDensity,
  applyTheme,
  subscribeExternalDensityChanges,
  subscribeExternalThemeChanges,
  subscribeSystemScheme,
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
  throw new Error('Brak kontenera #app w options.html');
}
const appRoot: HTMLElement = root;

const toast = createToastController(document.body);

let currentSettingsState: TabEchoSettings | null = null;
let whitelistDebounceTimer: number | undefined;
let resetConfirmTimer: number | undefined;
let syncThemeControls: ((mode: ThemeMode) => void) | null = null;
let syncDensityControls: ((mode: DensityMode) => void) | null = null;
let updateThemeHint: (() => void) | null = null;

function getExtensionVersion(): string {
  try {
    return chrome.runtime.getManifest?.().version ?? '0.1.0';
  } catch {
    return '0.1.0';
  }
}

async function persistPatch(
  patch: TabEchoSettingsPatch,
  successMsg = 'Zapisano ustawienia',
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

function renderOptions(settings: TabEchoSettings): void {
  currentSettingsState = settings;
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
        label: 'Resetuj domyślne',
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
        label: 'Anuluj',
        variant: 'ghost',
        size: 'sm',
        onClick: renderResetIdle,
      }),
      createButton({
        label: 'Potwierdź reset',
        variant: 'danger-solid',
        size: 'sm',
        onClick: async () => {
          const previous = currentSettingsState;
          try {
            const reset = await sendExtensionMessage<TabEchoSettings>({ type: 'RESET_SETTINGS' });
            renderOptions(reset);
            toast.show('Przywrócono ustawienia domyślne', 'info', {
              durationMs: 6000,
              action: previous
                ? {
                    label: 'Cofnij',
                    onClick: async () => {
                      try {
                        const restored = await persistPatch(
                          previous,
                          'Przywrócono poprzednie ustawienia',
                          false
                        );
                        renderOptions(restored);
                        toast.show('Przywrócono poprzednie ustawienia', 'success', 2000);
                      } catch (err) {
                        toast.show(
                          err instanceof Error ? err.message : 'Nie udało się cofnąć resetu.',
                          'error'
                        );
                      }
                    },
                  }
                : undefined,
            });
          } catch (err) {
            toast.show(
              err instanceof Error ? err.message : 'Nie udało się zresetować ustawień.',
              'error'
            );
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
      el('div', {}, [
        el('h1', { className: 'options-brand__title', text: 'TabEcho — Ustawienia' }),
        el('p', {
          className: 'options-brand__subtitle',
          text: 'Zmiany zapisują się automatycznie i synchronizują przez konto Chrome.',
        }),
      ]),
    ]),
    resetContainer,
  ]);

  const ctx: CardContext = {
    settings,
    getSettings: () => currentSettingsState,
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
  syncThemeControls = appearance.syncThemeControls;
  syncDensityControls = appearance.syncDensityControls;
  updateThemeHint = appearance.updateThemeHint;

  const footer = el('footer', { className: 'options-footer' }, [
    el('span', { text: `TabEcho v${getExtensionVersion()} · Manifest V3` }),
    el('span', { text: 'Brak telemetrii · Wszystkie dane pozostają lokalnie w Chrome.' }),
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
}

subscribeSystemScheme(() => {
  updateThemeHint?.();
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

async function init(): Promise<void> {
  try {
    const settings = await loadSettings();
    applyTheme(settings.theme);
    applyDensity(settings.density);
    renderOptions(settings);
  } catch (err) {
    toast.show(err instanceof Error ? err.message : 'Nie udało się wczytać ustawień.', 'error');
  }
}

void init();
