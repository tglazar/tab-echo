import {
  MAX_IMPORT_FILE_BYTES,
  buildExportFilename,
  formatTabsExport,
  parseSettingsBackup,
  serializeSettingsBackup,
  type TabExportFormat,
} from '../shared/export-import';
import { countLabelPl } from '../shared/pluralize';
import { clampMinTabs, parseWhitelistInput } from '../shared/settings';
import {
  DENSITY_MODE_LABELS,
  KEEP_STRATEGY_LABELS,
  OPEN_SURFACE_LABELS,
  SCOPE_LABELS,
  THEME_MODE_LABELS,
  type DedupScope,
  type DensityMode,
  type DuplicateGroup,
  type KeepStrategy,
  type OpenSurface,
  type TabEchoSettings,
  type TabEchoSettingsPatch,
  type TabSnapshot,
  type ThemeMode,
  type UrlMatchMode,
} from '../shared/types';
import { copyTextToClipboard } from '../ui/clipboard';
import { createButton } from '../ui/components/button';
import { createIcon, el, type IconName } from '../ui/components/dom';
import type { ToastController } from '../ui/components/toast';
import { createToggleRow } from '../ui/components/toggle-switch';
import { downloadTextFile } from '../ui/download';
import { sendExtensionMessage } from '../ui/messaging';
import { applyDensity, applyTheme, getSystemScheme } from '../ui/theme';

const MATCH_MODE_OPTIONS: Array<{ value: UrlMatchMode; title: string; desc: string }> = [
  {
    value: 'exact',
    title: 'Dokładny URL (jak Opera)',
    desc: 'Porównuje pełny adres znak po znaku (z ignorowaniem wielkości liter schematu i domeny).',
  },
  {
    value: 'ignore-hash',
    title: 'Ignoruj #hash',
    desc: 'Traktuje linki do różnych sekcji tej samej strony jako duplikaty.',
  },
  {
    value: 'strip-tracking',
    title: 'Bez parametrów śledzących',
    desc: 'Pomija #hash, utm_*, fbclid, gclid i sortuje pozostałe parametry.',
  },
  {
    value: 'ignore-query',
    title: 'Ignoruj cały query string',
    desc: 'Porównuje wyłącznie domenę i ścieżkę (bez ?param=...).',
  },
];

const THEME_OPTIONS: Array<{ value: ThemeMode; icon: IconName }> = [
  { value: 'system', icon: 'monitor' },
  { value: 'light', icon: 'sun' },
  { value: 'dark', icon: 'moon' },
];

const DENSITY_OPTIONS: Array<{ value: DensityMode; icon: IconName }> = [
  { value: 'comfortable', icon: 'density-comfortable' },
  { value: 'compact', icon: 'density-compact' },
];

const SURFACE_OPTIONS: Array<{ value: OpenSurface; icon: IconName }> = [
  { value: 'popup', icon: 'popup-window' },
  { value: 'sidepanel', icon: 'side-panel' },
];

export interface CardContext {
  settings: TabEchoSettings;
  getSettings: () => TabEchoSettings | null;
  setThemeLocal: (mode: ThemeMode) => void;
  setDensityLocal: (mode: DensityMode) => void;
  setSurfaceLocal: (mode: OpenSurface) => void;
  persistPatch: (
    patch: TabEchoSettingsPatch,
    successMsg?: string,
    showToast?: boolean
  ) => Promise<TabEchoSettings>;
  onReplaceSettings: (settings: TabEchoSettings) => void;
  toast: ToastController;
  setWhitelistTimer: (timer: number | undefined) => void;
  getWhitelistTimer: () => number | undefined;
}

function wrapSelect(selectEl: HTMLSelectElement): HTMLElement {
  return el('div', { className: 'select-wrap' }, [
    selectEl,
    el('span', { className: 'select-wrap__icon', attrs: { 'aria-hidden': 'true' } }, [
      createIcon('chevron-down', 15),
    ]),
  ]);
}

interface SegmentedRadioGroupConfig<T extends string> {
  label: string;
  describedById?: string;
  options: Array<{ value: T; label: string; icon: IconName }>;
  initialValue: T;
  getCurrentValue: () => T;
  onSelect: (value: T, focusButton: boolean) => void;
}

function createSegmentedRadioGroup<T extends string>(
  config: SegmentedRadioGroupConfig<T>
): {
  group: HTMLElement;
  sync: (value: T) => void;
} {
  const buttons = new Map<T, HTMLButtonElement>();
  const order = config.options.map((opt) => opt.value);

  const group = el('div', {
    className: 'segmented-control segmented-control--lg',
    attrs: {
      role: 'radiogroup',
      'aria-label': config.label,
      'aria-describedby': config.describedById,
    },
  });

  const sync = (activeValue: T) => {
    for (const [value, btn] of buttons.entries()) {
      const active = value === activeValue;
      btn.setAttribute('aria-checked', String(active));
      btn.setAttribute('tabindex', active ? '0' : '-1');
    }
  };

  for (const opt of config.options) {
    const active = config.initialValue === opt.value;
    const btn = el(
      'button',
      {
        className: 'segmented-control__item',
        attrs: {
          type: 'button',
          role: 'radio',
          'aria-checked': String(active),
          tabindex: active ? '0' : '-1',
        },
      },
      [createIcon(opt.icon, 14), el('span', { text: opt.label })]
    );
    btn.addEventListener('click', () => config.onSelect(opt.value, false));
    buttons.set(opt.value, btn);
    group.append(btn);
  }

  group.addEventListener('keydown', (event) => {
    const index = order.indexOf(config.getCurrentValue());
    let nextValue: T | undefined;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextValue = order[(index + 1) % order.length];
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextValue = order[(index - 1 + order.length) % order.length];
    } else if (event.key === 'Home') {
      nextValue = order[0];
    } else if (event.key === 'End') {
      nextValue = order[order.length - 1];
    }

    if (nextValue !== undefined) {
      event.preventDefault();
      config.onSelect(nextValue, true);
      buttons.get(nextValue)?.focus();
    }
  });

  return { group, sync };
}

export function buildAppearanceCard(ctx: CardContext): {
  card: HTMLElement;
  syncThemeControls: (mode: ThemeMode) => void;
  syncDensityControls: (mode: DensityMode) => void;
  updateThemeHint: () => void;
} {
  const themeHint = el('p', { id: 'theme-hint', className: 'field__hint' });
  const refreshThemeHint = () => {
    const scheme = getSystemScheme() === 'dark' ? 'ciemnego' : 'jasnego';
    themeHint.textContent =
      ctx.getSettings()?.theme === 'system'
        ? `Tryb systemowy korzysta obecnie z motywu ${scheme}.`
        : `Motyw systemu: ${getSystemScheme() === 'dark' ? 'ciemny' : 'jasny'}. Ręczny wybór jest zapamiętany.`;
  };

  const themeControl = createSegmentedRadioGroup<ThemeMode>({
    label: 'Motyw interfejsu',
    describedById: 'theme-hint',
    options: THEME_OPTIONS.map((opt) => ({
      value: opt.value,
      label: THEME_MODE_LABELS[opt.value],
      icon: opt.icon,
    })),
    initialValue: ctx.settings.theme,
    getCurrentValue: () => ctx.getSettings()?.theme ?? 'system',
    onSelect: (mode) => {
      const previous = ctx.getSettings()?.theme ?? 'system';
      applyTheme(mode);
      ctx.setThemeLocal(mode);
      themeControl.sync(mode);
      refreshThemeHint();
      void ctx.persistPatch({ theme: mode }, `Motyw: ${THEME_MODE_LABELS[mode]}`).catch((err) => {
        applyTheme(previous);
        ctx.setThemeLocal(previous);
        themeControl.sync(previous);
        refreshThemeHint();
        ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu motywu', 'error');
      });
    },
  });

  refreshThemeHint();

  const densityControl = createSegmentedRadioGroup<DensityMode>({
    label: 'Gęstość listy kart',
    describedById: 'density-hint',
    options: DENSITY_OPTIONS.map((opt) => ({
      value: opt.value,
      label: DENSITY_MODE_LABELS[opt.value],
      icon: opt.icon,
    })),
    initialValue: ctx.settings.density,
    getCurrentValue: () => ctx.getSettings()?.density ?? 'comfortable',
    onSelect: (mode) => {
      const previous = ctx.getSettings()?.density ?? 'comfortable';
      applyDensity(mode);
      ctx.setDensityLocal(mode);
      densityControl.sync(mode);
      void ctx
        .persistPatch({ density: mode }, `Gęstość: ${DENSITY_MODE_LABELS[mode]}`)
        .catch((err) => {
          applyDensity(previous);
          ctx.setDensityLocal(previous);
          densityControl.sync(previous);
          ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu gęstości', 'error');
        });
    },
  });

  const surfaceControl = createSegmentedRadioGroup<OpenSurface>({
    label: 'Domyślny widok po kliknięciu ikony',
    describedById: 'surface-hint',
    options: SURFACE_OPTIONS.map((opt) => ({
      value: opt.value,
      label: OPEN_SURFACE_LABELS[opt.value],
      icon: opt.icon,
    })),
    initialValue: ctx.settings.openSurface,
    getCurrentValue: () => ctx.getSettings()?.openSurface ?? 'popup',
    onSelect: (surface) => {
      const previous = ctx.getSettings()?.openSurface ?? 'popup';
      ctx.setSurfaceLocal(surface);
      surfaceControl.sync(surface);
      void ctx
        .persistPatch({ openSurface: surface }, `Domyślny widok: ${OPEN_SURFACE_LABELS[surface]}`)
        .catch((err) => {
          ctx.setSurfaceLocal(previous);
          surfaceControl.sync(previous);
          ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu widoku', 'error');
        });
    },
  });

  const card = el('section', { className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: 'Wygląd i wyświetlanie' }),
      el('p', {
        className: 'options-card__desc',
        text: 'Wybierz motyw kolorystyczny, gęstość listy oraz domyślny sposób otwierania rozszerzenia.',
      }),
    ]),
    el('div', { className: 'field' }, [
      el('span', { className: 'field__label', text: 'Motyw interfejsu' }),
      themeControl.group,
      themeHint,
    ]),
    el('hr', { className: 'divider' }),
    el('div', { className: 'field' }, [
      el('span', { className: 'field__label', text: 'Gęstość listy kart' }),
      densityControl.group,
      el('p', {
        id: 'density-hint',
        className: 'field__hint',
        text: 'Tryb kompaktowy mieści więcej kart na ekranie, zachowując pełny rozmiar obszarów kliknięcia.',
      }),
    ]),
    el('hr', { className: 'divider' }),
    el('div', { className: 'field' }, [
      el('span', { className: 'field__label', text: 'Domyślny widok po kliknięciu ikony' }),
      surfaceControl.group,
      el('p', {
        id: 'surface-hint',
        className: 'field__hint',
        text: 'Panel boczny pozostaje otwarty obok stron podczas przeglądania i porządkowania kart. W każdej chwili możesz go też otworzyć przyciskiem w nagłówku popupu.',
      }),
    ]),
  ]);

  return {
    card,
    syncThemeControls: (mode) => {
      themeControl.sync(mode);
      refreshThemeHint();
    },
    syncDensityControls: densityControl.sync,
    updateThemeHint: refreshThemeHint,
  };
}

export function buildMatchingCard(ctx: CardContext): HTMLElement {
  const matchRadios = el('div', { className: 'radio-group' });
  for (const opt of MATCH_MODE_OPTIONS) {
    const input = el('input', {
      attrs: {
        type: 'radio',
        name: 'matchMode',
        value: opt.value,
        checked: ctx.settings.matchMode === opt.value,
      },
    });
    input.addEventListener('change', () => {
      if (input.checked) {
        void ctx.persistPatch({ matchMode: opt.value }).catch((err) => {
          ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu', 'error');
        });
      }
    });
    matchRadios.append(
      el('label', { className: 'radio-card' }, [
        input,
        el('span', {}, [
          el('span', { className: 'radio-card__title', text: opt.title }),
          el('span', { className: 'radio-card__desc', text: opt.desc }),
        ]),
      ])
    );
  }

  const scopeSelect = el(
    'select',
    { id: 'scope-select', className: 'field__select', attrs: { name: 'scope' } },
    (Object.entries(SCOPE_LABELS) as Array<[DedupScope, string]>).map(([value, label]) =>
      el('option', { text: label, attrs: { value, selected: ctx.settings.scope === value } })
    )
  );
  scopeSelect.addEventListener('change', () => {
    void ctx.persistPatch({ scope: scopeSelect.value as DedupScope }).catch((err) => {
      ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu', 'error');
    });
  });

  return el('section', { className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: 'Dopasowanie i zakres' }),
      el('p', {
        className: 'options-card__desc',
        text: 'Domyślnie TabEcho działa jak Opera: porównuje dokładny URL w bieżącym oknie.',
      }),
    ]),
    el('fieldset', { className: 'field field--fieldset' }, [
      el('legend', { className: 'field__label', text: 'Tryb porównywania adresów URL' }),
      matchRadios,
    ]),
    el('hr', { className: 'divider' }),
    el('div', { className: 'field' }, [
      el('label', {
        className: 'field__label',
        text: 'Zakres wyszukiwania duplikatów',
        attrs: { for: 'scope-select' },
      }),
      wrapSelect(scopeSelect),
    ]),
  ]);
}

export function buildProtectionCard(ctx: CardContext): HTMLElement {
  const keepSelect = el(
    'select',
    { id: 'keep-select', className: 'field__select', attrs: { name: 'keepStrategy' } },
    (Object.entries(KEEP_STRATEGY_LABELS) as Array<[KeepStrategy, string]>).map(([value, label]) =>
      el('option', {
        text: label,
        attrs: { value, selected: ctx.settings.keepStrategy === value },
      })
    )
  );
  keepSelect.addEventListener('change', () => {
    void ctx.persistPatch({ keepStrategy: keepSelect.value as KeepStrategy }).catch((err) => {
      ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu', 'error');
    });
  });

  const protectPinnedToggle = createToggleRow({
    id: 'protect-pinned',
    label: 'Chroń przypięte karty',
    description: 'Nigdy nie zamykaj automatycznie kart przypiętych do paska.',
    checked: ctx.settings.protectPinned,
    onChange: (checked) => {
      void ctx.persistPatch({ protectPinned: checked }).catch((err) => {
        ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu', 'error');
      });
    },
  });

  const protectAudibleToggle = createToggleRow({
    id: 'protect-audible',
    label: 'Chroń karty odtwarzające dźwięk',
    description: 'Nie zamykaj kart, które aktualnie grają audio lub wideo.',
    checked: ctx.settings.protectAudible,
    onChange: (checked) => {
      void ctx.persistPatch({ protectAudible: checked }).catch((err) => {
        ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu', 'error');
      });
    },
  });

  const whitelistStatus = el('span', {
    className: 'save-status',
    text: 'Auto-zapis włączony',
    attrs: { 'aria-live': 'polite' },
  });

  const whitelistTextarea = el('textarea', {
    id: 'whitelist-input',
    className: 'field__textarea',
    attrs: {
      placeholder: 'localhost\nmail.google.com\ninternal.example.org',
      spellcheck: 'false',
      'aria-describedby': 'whitelist-hint',
    },
  });
  whitelistTextarea.value = ctx.settings.whitelistDomains.join('\n');

  let lastSavedWhitelist = ctx.settings.whitelistDomains.join('\n');
  const saveWhitelistNow = async (normalizeDisplay: boolean) => {
    const existingTimer = ctx.getWhitelistTimer();
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      ctx.setWhitelistTimer(undefined);
    }
    const parsed = parseWhitelistInput(whitelistTextarea.value);
    const serialized = parsed.join('\n');
    if (normalizeDisplay) {
      whitelistTextarea.value = serialized;
    }
    if (serialized === lastSavedWhitelist) {
      whitelistStatus.textContent = 'Zapisano';
      whitelistStatus.className = 'save-status save-status--saved';
      return;
    }

    whitelistStatus.textContent = 'Zapisywanie…';
    whitelistStatus.className = 'save-status';
    try {
      await ctx.persistPatch({ whitelistDomains: parsed }, 'Zapisano białą listę domen', false);
      lastSavedWhitelist = serialized;
      whitelistStatus.textContent = 'Zapisano';
      whitelistStatus.className = 'save-status save-status--saved';
    } catch (err) {
      whitelistStatus.textContent = 'Błąd zapisu';
      whitelistStatus.className = 'save-status save-status--error';
      ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu', 'error');
    }
  };

  whitelistTextarea.addEventListener('input', () => {
    whitelistStatus.textContent = 'Zapisywanie…';
    whitelistStatus.className = 'save-status';
    const existingTimer = ctx.getWhitelistTimer();
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
    }
    ctx.setWhitelistTimer(
      window.setTimeout(() => {
        void saveWhitelistNow(false);
      }, 600)
    );
  });

  whitelistTextarea.addEventListener('blur', () => {
    void saveWhitelistNow(true);
  });

  return el('section', { className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: 'Wybór karty i ochrona' }),
      el('p', {
        className: 'options-card__desc',
        text: 'Decyduje, która kopia pozostanie otwarta podczas czyszczenia duplikatów.',
      }),
    ]),
    el('div', { className: 'field' }, [
      el('label', {
        className: 'field__label',
        text: 'Którą kartę zachować',
        attrs: { for: 'keep-select' },
      }),
      wrapSelect(keepSelect),
    ]),
    el('hr', { className: 'divider' }),
    protectPinnedToggle.element,
    protectAudibleToggle.element,
    el('hr', { className: 'divider' }),
    el('div', { className: 'field' }, [
      el('label', {
        className: 'field__label',
        text: 'Biała lista domen (ignoruj duplikaty)',
        attrs: { for: 'whitelist-input' },
      }),
      whitelistTextarea,
      el('div', { className: 'field-row' }, [
        el('p', {
          id: 'whitelist-hint',
          className: 'field__hint',
          text: 'Jedna domena na linię. Dopasowanie obejmuje również subdomeny.',
        }),
        whitelistStatus,
      ]),
    ]),
  ]);
}

export function buildAutomationCard(ctx: CardContext): HTMLElement {
  const focusExistingToggle = createToggleRow({
    id: 'auto-focus-existing',
    label: 'Przełącz na istniejącą kartę',
    description:
      'Po zamknięciu nowego duplikatu automatycznie przenieś fokus na otwartą już kartę.',
    checked: ctx.settings.autoDedup.focusExisting,
    onChange: (checked) => {
      void ctx.persistPatch({ autoDedup: { focusExisting: checked } }).catch((err) => {
        ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu', 'error');
      });
    },
  });

  const autoDedupToggle = createToggleRow({
    id: 'auto-dedup-enabled',
    label: 'Automatycznie zamykaj nowe duplikaty',
    description:
      'Domyślnie wyłączone (jak w Operze). Gdy włączone, otwarcie już istniejącego URL-a zamknie nową kartę.',
    checked: ctx.settings.autoDedup.enabled,
    onChange: (checked) => {
      focusExistingToggle.input.disabled = !checked;
      void ctx.persistPatch({ autoDedup: { enabled: checked } }).catch((err) => {
        ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu', 'error');
      });
    },
  });
  focusExistingToggle.input.disabled = !ctx.settings.autoDedup.enabled;

  return el('section', { className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: 'Automatyzacja (Auto-dedup)' }),
      el('p', {
        className: 'options-card__desc',
        text: 'Opcjonalna ochrona przed otwieraniem kopii tej samej strony.',
      }),
    ]),
    autoDedupToggle.element,
    focusExistingToggle.element,
  ]);
}

export function buildGroupingCard(ctx: CardContext): HTMLElement {
  const minTabsInput = el('input', {
    id: 'grouping-min-tabs',
    className: 'field__input field__input--number',
    attrs: {
      type: 'number',
      min: 2,
      max: 20,
      step: 1,
      value: ctx.settings.domainGrouping.minTabsPerDomain,
    },
  });
  minTabsInput.addEventListener('change', () => {
    const value = clampMinTabs(Number(minTabsInput.value));
    minTabsInput.value = String(value);
    void ctx.persistPatch({ domainGrouping: { minTabsPerDomain: value } }).catch((err) => {
      ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu', 'error');
    });
  });

  const collapseGroupsToggle = createToggleRow({
    id: 'grouping-collapse',
    label: 'Zwijaj nowo utworzone grupy',
    description: 'Po pogrupowaniu kart domenami od razu zwija grupy na pasku.',
    checked: ctx.settings.domainGrouping.collapseGroups,
    onChange: (checked) => {
      void ctx.persistPatch({ domainGrouping: { collapseGroups: checked } }).catch((err) => {
        ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu', 'error');
      });
    },
  });

  const groupingDetails = el('div', { className: 'field grouping-details' }, [
    el('div', { className: 'field-row' }, [
      el('div', { className: 'field' }, [
        el('label', {
          className: 'field__label',
          text: 'Minimalna liczba kart dla domeny',
          attrs: { for: 'grouping-min-tabs' },
        }),
        el('p', {
          className: 'field__hint',
          text: 'Przypięte karty są zawsze pomijane (ograniczenie grup kart w Chrome).',
        }),
      ]),
      minTabsInput,
    ]),
    collapseGroupsToggle.element,
  ]);

  const setGroupingDetailsState = (enabled: boolean) => {
    minTabsInput.disabled = !enabled;
    collapseGroupsToggle.input.disabled = !enabled;
    groupingDetails.classList.toggle('grouping-details--disabled', !enabled);
  };
  setGroupingDetailsState(ctx.settings.domainGrouping.enabled);

  const domainGroupingToggle = createToggleRow({
    id: 'grouping-enabled',
    label: 'Włącz opcję grupowania kart wg domeny',
    description:
      'Dodaje przyciski „Grupuj wg domeny” / „Rozgrupuj” w popupie oraz pozycję w menu kontekstowym.',
    checked: ctx.settings.domainGrouping.enabled,
    onChange: (checked) => {
      setGroupingDetailsState(checked);
      void ctx.persistPatch({ domainGrouping: { enabled: checked } }).catch((err) => {
        ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu', 'error');
      });
    },
  });

  return el('section', { className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: 'Grupowanie kart domenami (opcja)' }),
      el('p', {
        className: 'options-card__desc',
        text: 'Opcjonalne porządkowanie otwartych kart w natywne grupy Chrome.',
      }),
    ]),
    domainGroupingToggle.element,
    el('hr', { className: 'divider' }),
    groupingDetails,
  ]);
}

export function buildBackupCard(ctx: CardContext): HTMLElement {
  const fileInput = el('input', {
    className: 'visually-hidden',
    attrs: {
      type: 'file',
      accept: '.json,application/json',
      tabindex: '-1',
      'aria-hidden': 'true',
    },
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      ctx.toast.show('Plik jest zbyt duży (maks. 1 MB)', 'error', 3000);
      return;
    }

    let rawText: string;
    try {
      rawText = await file.text();
    } catch {
      ctx.toast.show('Nie udało się odczytać wybranego pliku', 'error', 3000);
      return;
    }

    const parsed = parseSettingsBackup(rawText);
    if (!parsed.ok) {
      ctx.toast.show(parsed.error, 'error', 3600);
      return;
    }

    const previous = structuredClone(ctx.getSettings() ?? ctx.settings);
    try {
      const saved = await ctx.persistPatch(parsed.settings, 'Zaimportowano ustawienia', false);
      ctx.onReplaceSettings(saved);
      ctx.toast.show('Zaimportowano ustawienia i białą listę domen', 'success', {
        durationMs: 6000,
        action: {
          label: 'Cofnij',
          onClick: async () => {
            try {
              const restored = await ctx.persistPatch(
                previous,
                'Przywrócono poprzednie ustawienia',
                false
              );
              ctx.onReplaceSettings(restored);
              ctx.toast.show('Przywrócono poprzednie ustawienia', 'success', 2000);
            } catch (err) {
              ctx.toast.show(
                err instanceof Error ? err.message : 'Nie udało się cofnąć importu',
                'error'
              );
            }
          },
        },
      });
    } catch (err) {
      ctx.toast.show(
        err instanceof Error ? err.message : 'Nie udało się zapisać zaimportowanych ustawień',
        'error'
      );
    }
  });

  const exportSettingsBtn = createButton({
    label: 'Eksportuj ustawienia (.json)',
    icon: 'download',
    variant: 'secondary',
    size: 'sm',
    onClick: () => {
      const current = ctx.getSettings() ?? ctx.settings;
      const content = serializeSettingsBackup(current);
      const filename = buildExportFilename('settings', 'json');
      const ok = downloadTextFile(filename, content, 'application/json;charset=utf-8');
      ctx.toast.show(
        ok ? `Pobrano kopię ustawień (${filename})` : 'Nie udało się pobrać pliku ustawień',
        ok ? 'success' : 'error',
        2600
      );
    },
  });

  const importSettingsBtn = createButton({
    label: 'Importuj ustawienia (.json)',
    icon: 'upload',
    variant: 'secondary',
    size: 'sm',
    onClick: () => {
      fileInput.click();
    },
  });

  const exportScopeSelect = el(
    'select',
    { id: 'export-scope-select', className: 'field__select', attrs: { name: 'exportScope' } },
    [
      el('option', {
        text: 'Wszystkie otwarte karty (wszystkie okna)',
        attrs: { value: 'all' },
      }),
      el('option', {
        text: 'Grupy duplikatów (wszystkie okna)',
        attrs: { value: 'duplicates' },
      }),
    ]
  );

  const exportFormatSelect = el(
    'select',
    { id: 'export-format-select', className: 'field__select', attrs: { name: 'exportFormat' } },
    [
      el('option', { text: 'Markdown (.md)', attrs: { value: 'markdown' } }),
      el('option', { text: 'Lista URL (.txt)', attrs: { value: 'urls' } }),
      el('option', { text: 'JSON (.json)', attrs: { value: 'json' } }),
    ]
  );

  const runTabsExport = async (mode: 'download' | 'copy') => {
    const scope = exportScopeSelect.value as 'all' | 'duplicates';
    const format = exportFormatSelect.value as TabExportFormat;
    let windowId: number | undefined;
    try {
      const win = await chrome.windows?.getCurrent?.();
      windowId = win?.id;
    } catch {
      windowId = undefined;
    }
    try {
      const exportData = await sendExtensionMessage<{
        tabs: TabSnapshot[];
        groups: DuplicateGroup[];
      }>({ type: 'GET_EXPORT_DATA', scope, windowId });
      const exported = formatTabsExport({
        tabs: exportData.tabs,
        groups: scope === 'duplicates' ? exportData.groups : undefined,
        format,
        scope,
      });

      if (exported.count === 0) {
        ctx.toast.show(
          scope === 'duplicates'
            ? 'Brak duplikatów do wyeksportowania'
            : 'Brak otwartych kart do wyeksportowania',
          'info',
          2200
        );
        return;
      }

      if (mode === 'copy') {
        const ok = await copyTextToClipboard(exported.content);
        ctx.toast.show(
          ok
            ? `Skopiowano ${countLabelPl(exported.count, ['kartę', 'karty', 'kart'])}`
            : 'Nie udało się skopiować do schowka',
          ok ? 'success' : 'error',
          2200
        );
        return;
      }

      const prefix = scope === 'duplicates' ? 'duplicates' : 'tabs';
      const filename = buildExportFilename(prefix, exported.extension);
      const ok = downloadTextFile(filename, exported.content, exported.mimeType);
      ctx.toast.show(
        ok
          ? `Wyeksportowano ${countLabelPl(exported.count, ['kartę', 'karty', 'kart'])} (${filename})`
          : 'Nie udało się pobrać pliku eksportu',
        ok ? 'success' : 'error',
        2600
      );
    } catch (err) {
      ctx.toast.show(
        err instanceof Error ? err.message : 'Nie udało się pobrać listy kart',
        'error'
      );
    }
  };

  return el('section', { className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: 'Kopia zapasowa i eksport' }),
      el('p', {
        className: 'options-card__desc',
        text: 'Wszystkie operacje działają w 100% lokalnie — bez wysyłania danych poza przeglądarkę.',
      }),
    ]),
    el('div', { className: 'field' }, [
      el('span', { className: 'field__label', text: 'Ustawienia i biała lista domen' }),
      el('p', {
        className: 'field__hint',
        text: 'Zapisz aktualną konfigurację do pliku JSON lub przywróć ją z kopii zapasowej (maks. 1 MB).',
      }),
      el('div', { className: 'backup-actions' }, [exportSettingsBtn, importSettingsBtn, fileInput]),
    ]),
    el('hr', { className: 'divider' }),
    el('div', { className: 'field' }, [
      el('span', { className: 'field__label', text: 'Eksport otwartych kart i duplikatów' }),
      el('div', { className: 'export-controls' }, [
        el('div', { className: 'field export-controls__field' }, [
          el('label', {
            className: 'visually-hidden',
            text: 'Zakres eksportu kart',
            attrs: { for: 'export-scope-select' },
          }),
          wrapSelect(exportScopeSelect),
        ]),
        el('div', { className: 'field export-controls__field' }, [
          el('label', {
            className: 'visually-hidden',
            text: 'Format eksportu kart',
            attrs: { for: 'export-format-select' },
          }),
          wrapSelect(exportFormatSelect),
        ]),
      ]),
      el('div', { className: 'backup-actions' }, [
        createButton({
          label: 'Pobierz plik',
          icon: 'download',
          variant: 'bezeled',
          size: 'sm',
          onClick: () => void runTabsExport('download'),
        }),
        createButton({
          label: 'Kopiuj',
          icon: 'copy',
          variant: 'secondary',
          size: 'sm',
          onClick: () => void runTabsExport('copy'),
        }),
      ]),
    ]),
  ]);
}

export function buildShortcutsCard(): HTMLElement {
  return el('section', { className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: 'Skróty klawiszowe' }),
      el('p', {
        className: 'options-card__desc',
        text: 'Szybkie akcje bez otwierania popupu. Skróty możesz zmienić w ustawieniach Chrome.',
      }),
    ]),
    el('div', { className: 'shortcut-list' }, [
      el('div', { className: 'shortcut-row' }, [
        el('span', { text: 'Zamknij zduplikowane zakładki' }),
        el('kbd', { className: 'shortcut-kbd', text: 'Alt+Shift+D' }),
      ]),
      el('div', { className: 'shortcut-row' }, [
        el('span', { text: 'Podświetl duplikaty bieżącej zakładki' }),
        el('kbd', { className: 'shortcut-kbd', text: 'Alt+Shift+H' }),
      ]),
    ]),
    el('div', { className: 'field-row' }, [
      el('span', {
        className: 'field__hint',
        text: 'Personalizacja odbywa się na stronie skrótów przeglądarki.',
      }),
      createButton({
        label: 'Zmień skróty w Chrome',
        icon: 'external',
        variant: 'bezeled',
        size: 'sm',
        onClick: () => {
          void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
        },
      }),
    ]),
  ]);
}
