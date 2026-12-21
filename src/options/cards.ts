import { clampMinTabs, parseWhitelistInput } from '../shared/settings';
import {
  KEEP_STRATEGY_LABELS,
  OPEN_SURFACE_LABELS,
  SCOPE_LABELS,
  THEME_MODE_LABELS,
  type DedupScope,
  type KeepStrategy,
  type OpenSurface,
  type TabEchoSettings,
  type TabEchoSettingsPatch,
  type ThemeMode,
  type UrlMatchMode,
} from '../shared/types';
import { createButton } from '../ui/components/button';
import { createIcon, el, type IconName } from '../ui/components/dom';
import type { ToastController } from '../ui/components/toast';
import { createToggleRow } from '../ui/components/toggle-switch';
import { applyTheme, getSystemScheme } from '../ui/theme';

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

const SURFACE_OPTIONS: Array<{ value: OpenSurface; icon: IconName }> = [
  { value: 'popup', icon: 'popup-window' },
  { value: 'sidepanel', icon: 'side-panel' },
];

export interface CardContext {
  settings: TabEchoSettings;
  getSettings: () => TabEchoSettings | null;
  setThemeLocal: (mode: ThemeMode) => void;
  persistPatch: (
    patch: TabEchoSettingsPatch,
    successMsg?: string,
    showToast?: boolean
  ) => Promise<TabEchoSettings>;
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

export function buildAppearanceCard(ctx: CardContext): {
  card: HTMLElement;
  syncThemeControls: (mode: ThemeMode) => void;
  updateThemeHint: () => void;
} {
  const themeButtons = new Map<ThemeMode, HTMLButtonElement>();
  const themeHint = el('p', { className: 'field__hint' });
  const themeGroup = el('div', {
    className: 'segmented-control segmented-control--lg',
    attrs: { role: 'radiogroup', 'aria-label': 'Motyw interfejsu' },
  });

  const refreshThemeHint = () => {
    const scheme = getSystemScheme() === 'dark' ? 'ciemnego' : 'jasnego';
    themeHint.textContent =
      ctx.getSettings()?.theme === 'system'
        ? `Tryb systemowy korzysta obecnie z motywu ${scheme}.`
        : `Motyw systemu: ${getSystemScheme() === 'dark' ? 'ciemny' : 'jasny'}. Ręczny wybór jest zapamiętany.`;
  };

  const applyThemeSelectionUi = (mode: ThemeMode) => {
    for (const [value, btn] of themeButtons.entries()) {
      const active = value === mode;
      btn.setAttribute('aria-checked', String(active));
      btn.setAttribute('tabindex', active ? '0' : '-1');
    }
    refreshThemeHint();
  };

  const selectTheme = (mode: ThemeMode, focusButton = false) => {
    const previous = ctx.getSettings()?.theme ?? 'system';
    applyTheme(mode);
    ctx.setThemeLocal(mode);
    applyThemeSelectionUi(mode);
    if (focusButton) themeButtons.get(mode)?.focus();
    void ctx.persistPatch({ theme: mode }, `Motyw: ${THEME_MODE_LABELS[mode]}`).catch((err) => {
      applyTheme(previous);
      ctx.setThemeLocal(previous);
      applyThemeSelectionUi(previous);
      ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu motywu', 'error');
    });
  };

  for (const opt of THEME_OPTIONS) {
    const btn = el(
      'button',
      {
        className: 'segmented-control__item',
        attrs: {
          type: 'button',
          role: 'radio',
          'aria-checked': String(ctx.settings.theme === opt.value),
          tabindex: ctx.settings.theme === opt.value ? '0' : '-1',
        },
      },
      [createIcon(opt.icon, 14), el('span', { text: THEME_MODE_LABELS[opt.value] })]
    );
    btn.addEventListener('click', () => selectTheme(opt.value));
    themeButtons.set(opt.value, btn);
    themeGroup.append(btn);
  }

  themeGroup.addEventListener('keydown', (event) => {
    const order: ThemeMode[] = ['system', 'light', 'dark'];
    const current = ctx.getSettings()?.theme ?? 'system';
    const index = order.indexOf(current);
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      selectTheme(order[(index + 1) % order.length], true);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      selectTheme(order[(index - 1 + order.length) % order.length], true);
    } else if (event.key === 'Home') {
      event.preventDefault();
      selectTheme(order[0], true);
    } else if (event.key === 'End') {
      event.preventDefault();
      selectTheme(order[order.length - 1], true);
    }
  });

  refreshThemeHint();

  const surfaceButtons = new Map<OpenSurface, HTMLButtonElement>();
  const surfaceGroup = el('div', {
    className: 'segmented-control segmented-control--lg',
    attrs: { role: 'radiogroup', 'aria-label': 'Domyślny widok po kliknięciu ikony' },
  });

  const applySurfaceSelectionUi = (surface: OpenSurface) => {
    for (const [value, btn] of surfaceButtons.entries()) {
      const active = value === surface;
      btn.setAttribute('aria-checked', String(active));
      btn.setAttribute('tabindex', active ? '0' : '-1');
    }
  };

  const selectSurface = (surface: OpenSurface, focusButton = false) => {
    const previous = ctx.getSettings()?.openSurface ?? 'popup';
    applySurfaceSelectionUi(surface);
    if (focusButton) surfaceButtons.get(surface)?.focus();
    void ctx
      .persistPatch({ openSurface: surface }, `Domyślny widok: ${OPEN_SURFACE_LABELS[surface]}`)
      .catch((err) => {
        applySurfaceSelectionUi(previous);
        ctx.toast.show(err instanceof Error ? err.message : 'Błąd zapisu widoku', 'error');
      });
  };

  for (const opt of SURFACE_OPTIONS) {
    const btn = el(
      'button',
      {
        className: 'segmented-control__item',
        attrs: {
          type: 'button',
          role: 'radio',
          'aria-checked': String(ctx.settings.openSurface === opt.value),
          tabindex: ctx.settings.openSurface === opt.value ? '0' : '-1',
        },
      },
      [createIcon(opt.icon, 14), el('span', { text: OPEN_SURFACE_LABELS[opt.value] })]
    );
    btn.addEventListener('click', () => selectSurface(opt.value));
    surfaceButtons.set(opt.value, btn);
    surfaceGroup.append(btn);
  }

  surfaceGroup.addEventListener('keydown', (event) => {
    const order: OpenSurface[] = ['popup', 'sidepanel'];
    const current = ctx.getSettings()?.openSurface ?? 'popup';
    const index = order.indexOf(current);
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      selectSurface(order[(index + 1) % order.length], true);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      selectSurface(order[(index - 1 + order.length) % order.length], true);
    } else if (event.key === 'Home') {
      event.preventDefault();
      selectSurface(order[0], true);
    } else if (event.key === 'End') {
      event.preventDefault();
      selectSurface(order[order.length - 1], true);
    }
  });

  const card = el('section', { className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: 'Wygląd i wyświetlanie' }),
      el('p', {
        className: 'options-card__desc',
        text: 'Wybierz motyw kolorystyczny oraz domyślny sposób otwierania rozszerzenia.',
      }),
    ]),
    el('div', { className: 'field' }, [
      el('span', { className: 'field__label', text: 'Motyw interfejsu' }),
      themeGroup,
      themeHint,
    ]),
    el('hr', { className: 'divider' }),
    el('div', { className: 'field' }, [
      el('span', { className: 'field__label', text: 'Domyślny widok po kliknięciu ikony' }),
      surfaceGroup,
      el('p', {
        className: 'field__hint',
        text: 'Panel boczny pozostaje otwarty obok stron podczas przeglądania i porządkowania kart. W każdej chwili możesz go też otworzyć przyciskiem w nagłówku popupu.',
      }),
    ]),
  ]);

  return { card, syncThemeControls: applyThemeSelectionUi, updateThemeHint: refreshThemeHint };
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
    (Object.entries(KEEP_STRATEGY_LABELS) as Array<[KeepStrategy, string]>).map(
      ([value, label]) =>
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
    description: 'Po zamknięciu nowego duplikatu automatycznie przenieś fokus na otwartą już kartę.',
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
