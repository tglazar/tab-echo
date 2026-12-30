import { estimateAutoSnapshotsBytes } from '../shared/auto-snapshots';
import {
  DOMAIN_QUERY_PRESETS,
  getPresetIdForDomain,
  isPresetRuleModified,
  normalizeRuleDomain,
  parseKeepParamsInput,
  resetPresetRules,
  updateDomainQueryRuleParams,
} from '../shared/domain-rules';
import {
  MAX_IMPORT_FILE_BYTES,
  MAX_SYNC_SETTINGS_BYTES,
  buildExportFilename,
  formatTabsExport,
  parseSettingsBackup,
  serializeSettingsBackup,
  type SessionExportFormat,
  type TabExportFormat,
} from '../shared/export-import';
import {
  detectSystemLocale,
  getDensityModeLabel,
  getKeepStrategyLabel,
  getLanguageModeLabel,
  getOpenSurfaceLabel,
  getResolvedLocaleName,
  getScopeLabel,
  getThemeModeLabel,
  t,
  tCount,
} from '../shared/i18n';
import { clampMinTabs, parseWhitelistInput } from '../shared/settings';
import {
  DEFAULT_LAZY_RESTORE_THRESHOLD,
  MAX_DOMAIN_QUERY_RULES,
  type AutoSnapshot,
  type AutoSnapshotIntervalMinutes,
  type AutoSnapshotSettings,
  type CaptureAutoSnapshotResult,
  type DedupScope,
  type DensityMode,
  type DomainQueryPresetId,
  type DomainQueryRule,
  type DuplicateGroup,
  type KeepStrategy,
  type LanguageMode,
  type OpenSurface,
  type TabEchoSettings,
  type TabEchoSettingsPatch,
  type TabSnapshot,
  type ThemeMode,
  type UrlMatchMode,
} from '../shared/types';
import {
  analyzeUrlNormalization,
  type UrlNormalizationDetail,
  type UrlTestVerdict,
} from '../shared/url-tester';
import { copyTextToClipboard } from '../ui/clipboard';
import { createButton } from '../ui/components/button';
import { createIcon, el, type IconName } from '../ui/components/dom';
import { attachSegmentedIndicator } from '../ui/components/tab-indicator';
import { createTextSwapLabels } from '../ui/components/text-swap';
import type { ToastController } from '../ui/components/toast';
import { createToggleRow } from '../ui/components/toggle-switch';
import { downloadTextFile } from '../ui/download';
import { applyLanguage } from '../ui/locale';
import { sendExtensionMessage } from '../ui/messaging';
import {
  createSessionsFileInput,
  importSavedSessionsFromFile,
  runSavedSessionsExport,
} from '../ui/session-io';
import { applyDensity, applyTheme } from '../ui/theme';
import { formatExactDateTime, formatRelativeTime } from '../ui/time';

const MATCH_MODE_OPTIONS: Array<{
  value: UrlMatchMode;
  titleKey:
    | 'options.matching.exact.title'
    | 'options.matching.ignoreHash.title'
    | 'options.matching.stripTracking.title'
    | 'options.matching.ignoreQuery.title';
  descKey:
    | 'options.matching.exact.desc'
    | 'options.matching.ignoreHash.desc'
    | 'options.matching.stripTracking.desc'
    | 'options.matching.ignoreQuery.desc';
}> = [
  {
    value: 'exact',
    titleKey: 'options.matching.exact.title',
    descKey: 'options.matching.exact.desc',
  },
  {
    value: 'ignore-hash',
    titleKey: 'options.matching.ignoreHash.title',
    descKey: 'options.matching.ignoreHash.desc',
  },
  {
    value: 'strip-tracking',
    titleKey: 'options.matching.stripTracking.title',
    descKey: 'options.matching.stripTracking.desc',
  },
  {
    value: 'ignore-query',
    titleKey: 'options.matching.ignoreQuery.title',
    descKey: 'options.matching.ignoreQuery.desc',
  },
];

const THEME_OPTIONS: readonly ThemeMode[] = ['system', 'light', 'dark'];

const SURFACE_OPTIONS: Array<{ value: OpenSurface; icon: IconName }> = [
  { value: 'popup', icon: 'popup-window' },
  { value: 'sidepanel', icon: 'side-panel' },
];

const SCOPE_ORDER: readonly DedupScope[] = ['window', 'tab-group', 'all-windows'];
const KEEP_STRATEGY_ORDER: readonly KeepStrategy[] = [
  'active-or-oldest',
  'active-or-newest',
  'last-accessed',
  'oldest',
  'newest',
];

export interface CardContext {
  settings: TabEchoSettings;
  getSettings: () => TabEchoSettings | null;
  setLanguageLocal: (mode: LanguageMode) => void;
  setThemeLocal: (mode: ThemeMode) => void;
  setDensityLocal: (mode: DensityMode) => void;
  setSurfaceLocal: (mode: OpenSurface) => void;
  persistPatch: (
    patch: TabEchoSettingsPatch,
    successMsg?: string,
    showToast?: boolean
  ) => Promise<TabEchoSettings>;
  onReplaceSettings: (
    settings: TabEchoSettings,
    options?: { focusSelector?: string; anchorSelector?: string }
  ) => void;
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
  labelledById: string;
  describedById?: string;
  options: Array<{
    value: T;
    label: string;
    icon?: IconName;
  }>;
  initialValue: T;
  getCurrentValue: () => T;
  onSelect: (value: T) => void;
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
    className: 'segmented-control segmented-control--compact',
    attrs: {
      role: 'radiogroup',
      'aria-labelledby': config.labelledById,
      'aria-describedby': config.describedById,
    },
  });

  const indicator = attachSegmentedIndicator(group);

  const sync = (activeValue: T) => {
    for (const [value, btn] of buttons.entries()) {
      const active = value === activeValue;
      btn.setAttribute('aria-checked', String(active));
      btn.setAttribute('tabindex', active ? '0' : '-1');
    }
    indicator.sync();
  };

  for (const opt of config.options) {
    const active = config.initialValue === opt.value;
    const children: Array<Node | null> = [
      opt.icon ? createIcon(opt.icon, 14) : null,
      el('span', { text: opt.label }),
    ];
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
      children
    );
    btn.addEventListener('click', () => config.onSelect(opt.value));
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
      config.onSelect(nextValue);
      buttons.get(nextValue)?.focus({ preventScroll: true });
    }
  });

  return { group, sync };
}

function createMiniWindowMock(scheme: 'light' | 'dark'): HTMLElement {
  return el('span', { className: `theme-mock theme-mock--${scheme}` }, [
    el('span', { className: 'theme-mock__chrome' }, [
      el('span', { className: 'theme-mock__dots' }, [
        el('span', { className: 'theme-mock__dot' }),
        el('span', { className: 'theme-mock__dot' }),
        el('span', { className: 'theme-mock__dot' }),
      ]),
      el('span', { className: 'theme-mock__bar' }),
    ]),
    el('span', { className: 'theme-mock__body' }, [
      el('span', { className: 'theme-mock__card' }, [
        el('span', { className: 'theme-mock__row' }, [
          el('span', { className: 'theme-mock__accent' }),
          el('span', { className: 'theme-mock__line theme-mock__line--long' }),
        ]),
        el('span', { className: 'theme-mock__row' }, [
          el('span', { className: 'theme-mock__pill' }),
          el('span', { className: 'theme-mock__line theme-mock__line--mid' }),
        ]),
        el('span', { className: 'theme-mock__row' }, [
          el('span', { className: 'theme-mock__pill' }),
          el('span', { className: 'theme-mock__line theme-mock__line--short' }),
        ]),
      ]),
    ]),
  ]);
}

function createThemeTileGroup(config: {
  labelledById: string;
  initialValue: ThemeMode;
  getCurrentValue: () => ThemeMode;
  onSelect: (value: ThemeMode) => void;
}): {
  group: HTMLElement;
  sync: (value: ThemeMode) => void;
} {
  const buttons = new Map<ThemeMode, HTMLButtonElement>();

  const group = el('div', {
    className: 'theme-tiles',
    attrs: {
      role: 'radiogroup',
      'aria-labelledby': config.labelledById,
    },
  });

  const sync = (activeValue: ThemeMode) => {
    for (const [value, btn] of buttons.entries()) {
      const active = value === activeValue;
      btn.setAttribute('aria-checked', String(active));
      btn.setAttribute('tabindex', active ? '0' : '-1');
    }
  };

  for (const value of THEME_OPTIONS) {
    const active = config.initialValue === value;
    const preview =
      value === 'system'
        ? el(
            'span',
            {
              className: 'theme-tile__preview theme-tile__preview--system',
              attrs: { 'aria-hidden': 'true' },
            },
            [
              el('span', { className: 'theme-tile__half theme-tile__half--light' }, [
                createMiniWindowMock('light'),
              ]),
              el('span', { className: 'theme-tile__half theme-tile__half--dark' }, [
                createMiniWindowMock('dark'),
              ]),
            ]
          )
        : el(
            'span',
            {
              className: `theme-tile__preview theme-tile__preview--${value}`,
              attrs: { 'aria-hidden': 'true' },
            },
            [createMiniWindowMock(value)]
          );

    const btn = el(
      'button',
      {
        className: 'theme-tile',
        attrs: {
          type: 'button',
          role: 'radio',
          'aria-checked': String(active),
          tabindex: active ? '0' : '-1',
        },
      },
      [preview, el('span', { className: 'theme-tile__label', text: getThemeModeLabel(value) })]
    );
    btn.addEventListener('click', () => config.onSelect(value));
    buttons.set(value, btn);
    group.append(btn);
  }

  group.addEventListener('keydown', (event) => {
    const index = THEME_OPTIONS.indexOf(config.getCurrentValue());
    let nextValue: ThemeMode | undefined;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextValue = THEME_OPTIONS[(index + 1) % THEME_OPTIONS.length];
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextValue = THEME_OPTIONS[(index - 1 + THEME_OPTIONS.length) % THEME_OPTIONS.length];
    } else if (event.key === 'Home') {
      nextValue = THEME_OPTIONS[0];
    } else if (event.key === 'End') {
      nextValue = THEME_OPTIONS[THEME_OPTIONS.length - 1];
    }

    if (nextValue !== undefined) {
      event.preventDefault();
      config.onSelect(nextValue);
      buttons.get(nextValue)?.focus({ preventScroll: true });
    }
  });

  return { group, sync };
}

export function buildAppearanceCard(ctx: CardContext): {
  card: HTMLElement;
  syncLanguageControls: (mode: LanguageMode) => void;
  syncThemeControls: (mode: ThemeMode) => void;
  syncDensityControls: (mode: DensityMode) => void;
} {
  const themeControl = createThemeTileGroup({
    labelledById: 'theme-label',
    initialValue: ctx.settings.theme,
    getCurrentValue: () => ctx.getSettings()?.theme ?? 'system',
    onSelect: (mode) => {
      const previous = ctx.getSettings()?.theme ?? 'system';
      applyTheme(mode);
      ctx.setThemeLocal(mode);
      themeControl.sync(mode);
      void ctx
        .persistPatch({ theme: mode }, t('options.theme.toast', { theme: getThemeModeLabel(mode) }))
        .catch((err) => {
          applyTheme(previous);
          ctx.setThemeLocal(previous);
          themeControl.sync(previous);
          ctx.toast.show(err instanceof Error ? err.message : t('error.themeSave'), 'error');
        });
    },
  });

  const detectedLocale = detectSystemLocale();
  const languageSelect = el(
    'select',
    {
      id: 'language-select',
      className: 'field__select field__select--compact',
      attrs: {
        name: 'language',
        'aria-describedby': 'language-hint',
      },
    },
    [
      el('option', {
        text: t('options.language.optionSystem', {
          locale: getResolvedLocaleName(detectedLocale),
        }),
        attrs: { value: 'system', selected: ctx.settings.language === 'system' },
      }),
      el('option', {
        text: 'English',
        attrs: { value: 'en', selected: ctx.settings.language === 'en' },
      }),
      el('option', {
        text: 'Polski',
        attrs: { value: 'pl', selected: ctx.settings.language === 'pl' },
      }),
    ]
  );

  languageSelect.addEventListener('change', () => {
    const mode = languageSelect.value as LanguageMode;
    const current = ctx.getSettings() ?? ctx.settings;
    const previous = current.language;
    if (previous === mode) return;
    applyLanguage(mode);
    ctx.setLanguageLocal(mode);
    const nextLocal: TabEchoSettings = { ...current, language: mode };
    ctx.onReplaceSettings(nextLocal, {
      focusSelector: '#language-select',
      anchorSelector: '#language-select',
    });
    void ctx
      .persistPatch(
        { language: mode },
        t('toast.languageChanged', { language: getLanguageModeLabel(mode) })
      )
      .catch((err) => {
        applyLanguage(previous);
        ctx.setLanguageLocal(previous);
        ctx.onReplaceSettings(
          { ...nextLocal, language: previous },
          { anchorSelector: '#language-select' }
        );
        ctx.toast.show(err instanceof Error ? err.message : t('error.languageSave'), 'error');
      });
  });

  const languageSelectWrap = el('div', { className: 'select-wrap select-wrap--compact' }, [
    languageSelect,
    el('span', { className: 'select-wrap__icon', attrs: { 'aria-hidden': 'true' } }, [
      createIcon('chevron-down', 14),
    ]),
  ]);

  const compactToggle = createToggleRow({
    id: 'density-compact',
    label: t('options.density.label'),
    description: t('options.density.hint'),
    checked: ctx.settings.density === 'compact',
    onChange: (checked) => {
      const mode: DensityMode = checked ? 'compact' : 'comfortable';
      const previous = ctx.getSettings()?.density ?? 'comfortable';
      applyDensity(mode);
      ctx.setDensityLocal(mode);
      void ctx
        .persistPatch(
          { density: mode },
          t('options.density.toast', { density: getDensityModeLabel(mode) })
        )
        .catch((err) => {
          applyDensity(previous);
          ctx.setDensityLocal(previous);
          compactToggle.setChecked(previous === 'compact');
          ctx.toast.show(err instanceof Error ? err.message : t('error.densitySave'), 'error');
        });
    },
  });

  const surfaceControl = createSegmentedRadioGroup<OpenSurface>({
    labelledById: 'surface-label',
    describedById: 'surface-hint',
    options: SURFACE_OPTIONS.map((opt) => ({
      value: opt.value,
      label: getOpenSurfaceLabel(opt.value),
      icon: opt.icon,
    })),
    initialValue: ctx.settings.openSurface,
    getCurrentValue: () => ctx.getSettings()?.openSurface ?? 'popup',
    onSelect: (surface) => {
      const previous = ctx.getSettings()?.openSurface ?? 'popup';
      ctx.setSurfaceLocal(surface);
      surfaceControl.sync(surface);
      void ctx
        .persistPatch(
          { openSurface: surface },
          t('options.surface.toast', { surface: getOpenSurfaceLabel(surface) })
        )
        .catch((err) => {
          ctx.setSurfaceLocal(previous);
          surfaceControl.sync(previous);
          ctx.toast.show(err instanceof Error ? err.message : t('error.surfaceSave'), 'error');
        });
    },
  });

  const card = el('section', { id: 'appearance', className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: t('options.appearance.title') }),
      el('p', {
        className: 'options-card__desc',
        text: t('options.appearance.desc'),
      }),
    ]),
    el('div', { className: 'field' }, [
      el('span', { id: 'theme-label', className: 'field__label', text: t('options.theme.label') }),
      themeControl.group,
    ]),
    el('div', { className: 'setting-list' }, [
      el('div', { className: 'setting-row' }, [
        el('div', { className: 'setting-row__info' }, [
          el('label', {
            className: 'field__label',
            text: t('options.language.label'),
            attrs: { for: 'language-select' },
          }),
          el('p', {
            id: 'language-hint',
            className: 'field__hint',
            text: t('options.language.hint'),
          }),
        ]),
        el('div', { className: 'setting-row__control' }, [languageSelectWrap]),
      ]),
      el('div', { className: 'setting-row setting-row--toggle' }, [compactToggle.element]),
      el('div', { className: 'setting-row' }, [
        el('div', { className: 'setting-row__info' }, [
          el('span', {
            id: 'surface-label',
            className: 'field__label',
            text: t('options.surface.label'),
          }),
          el('p', {
            id: 'surface-hint',
            className: 'field__hint',
            text: t('options.surface.hint'),
          }),
        ]),
        el('div', { className: 'setting-row__control' }, [surfaceControl.group]),
      ]),
    ]),
  ]);

  return {
    card,
    syncLanguageControls: (mode) => {
      languageSelect.value = mode;
    },
    syncThemeControls: (mode) => {
      themeControl.sync(mode);
    },
    syncDensityControls: (mode) => {
      compactToggle.setChecked(mode === 'compact');
    },
  };
}

const PRESET_LABEL_KEYS: Record<
  DomainQueryPresetId,
  | 'options.domainRules.preset.youtube'
  | 'options.domainRules.preset.google'
  | 'options.domainRules.preset.google-docs'
  | 'options.domainRules.preset.notion'
> = {
  youtube: 'options.domainRules.preset.youtube',
  google: 'options.domainRules.preset.google',
  'google-docs': 'options.domainRules.preset.google-docs',
  notion: 'options.domainRules.preset.notion',
};

function isDomainRulesModeActive(mode: UrlMatchMode): boolean {
  return mode === 'strip-tracking' || mode === 'ignore-query';
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function buildMatchingCard(ctx: CardContext): HTMLElement {
  const inactiveNote = el(
    'div',
    {
      id: 'domain-rules-inactive-note',
      className: 'domain-rules__note',
      attrs: {
        role: 'note',
        hidden: isDomainRulesModeActive(ctx.settings.matchMode),
      },
    },
    [
      el('span', { className: 'domain-rules__note-icon', attrs: { 'aria-hidden': 'true' } }, [
        createIcon('alert-triangle', 15),
      ]),
      el('span', {
        className: 'domain-rules__note-text',
        text: t('options.domainRules.inactiveNote'),
      }),
    ]
  );

  const rulesBody = el('div', {
    className: 'domain-rules__body',
  });

  let activeMatchMode: UrlMatchMode = ctx.settings.matchMode;
  let refreshTester: () => void = () => undefined;

  const syncDomainRulesModeState = (mode: UrlMatchMode) => {
    activeMatchMode = mode;
    inactiveNote.hidden = isDomainRulesModeActive(mode);
    refreshTester();
  };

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
        syncDomainRulesModeState(opt.value);
        void ctx.persistPatch({ matchMode: opt.value }).catch((err) => {
          const fallback = ctx.getSettings()?.matchMode ?? ctx.settings.matchMode;
          syncDomainRulesModeState(fallback);
          ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
        });
      }
    });
    matchRadios.append(
      el('label', { className: 'radio-card' }, [
        input,
        el('span', {}, [
          el('span', { className: 'radio-card__title', text: t(opt.titleKey) }),
          el('span', { className: 'radio-card__desc', text: t(opt.descKey) }),
        ]),
      ])
    );
  }

  const scopeSelect = el(
    'select',
    { id: 'scope-select', className: 'field__select', attrs: { name: 'scope' } },
    SCOPE_ORDER.map((value) =>
      el('option', {
        text: getScopeLabel(value),
        attrs: { value, selected: ctx.settings.scope === value },
      })
    )
  );
  scopeSelect.addEventListener('change', () => {
    void ctx.persistPatch({ scope: scopeSelect.value as DedupScope }).catch((err) => {
      ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
    });
  });

  const getCurrentRules = (): DomainQueryRule[] =>
    ctx.getSettings()?.domainQueryRules ?? ctx.settings.domainQueryRules;

  const exceedsSyncLimit = (nextRules: DomainQueryRule[]): boolean => {
    const base = ctx.getSettings() ?? ctx.settings;
    const candidate: TabEchoSettings = { ...base, domainQueryRules: nextRules };
    return utf8ByteLength(JSON.stringify(candidate)) > MAX_SYNC_SETTINGS_BYTES;
  };

  const formatParamsPillText = (keepParams: readonly string[]): string =>
    keepParams.length > 0
      ? t('options.domainRules.keepBadge', { params: keepParams.join(', ') })
      : t('options.domainRules.stripAllBadge');

  const presetsList = el('ul', { className: 'domain-rules__list' });
  const customList = el('ul', { className: 'domain-rules__list' });
  const customEmpty = el('p', {
    className: 'domain-rules__empty',
    text: t('options.domainRules.emptyCustom'),
  });
  const formError = el('p', {
    id: 'domain-rule-error',
    className: 'domain-rules__error',
    attrs: { role: 'alert', hidden: true },
  });

  const showFormError = (msg: string | null) => {
    if (msg) {
      formError.textContent = msg;
      formError.hidden = false;
    } else {
      formError.textContent = '';
      formError.hidden = true;
    }
  };

  const persistRules = async (
    nextRules: DomainQueryRule[],
    successMsg?: string
  ): Promise<boolean> => {
    if (exceedsSyncLimit(nextRules)) {
      showFormError(t('options.domainRules.errorSyncQuota'));
      return false;
    }
    showFormError(null);
    await ctx.persistPatch({ domainQueryRules: nextRules }, successMsg);
    refreshTester();
    return true;
  };

  let editingPresetId: DomainQueryPresetId | null = null;

  const focusPresetEditButton = (presetId: DomainQueryPresetId) => {
    const btn = presetsList.querySelector<HTMLButtonElement>(`[data-preset-edit="${presetId}"]`);
    btn?.focus({ preventScroll: true });
  };

  const renderPresetRows = (options?: {
    focusEditInput?: boolean;
    restoreEditBtnFor?: DomainQueryPresetId;
  }) => {
    const rules = getCurrentRules();
    const byDomain = new Map(rules.map((rule) => [rule.domain, rule]));
    const items = DOMAIN_QUERY_PRESETS.map((preset) => {
      const existing = byDomain.get(preset.domain);
      const enabled = existing ? existing.enabled : false;
      const keepParams = existing ? existing.keepParams : preset.keepParams;
      const isModified = isPresetRuleModified(existing, preset);
      const isEditing = editingPresetId === preset.id;
      const presetName = t(PRESET_LABEL_KEYS[preset.id]);

      const toggle = el('input', {
        id: `domain-preset-${preset.id}`,
        className: 'switch-input',
        attrs: {
          type: 'checkbox',
          role: 'switch',
          checked: enabled,
          'aria-label': t('options.domainRules.presetToggleAria', {
            name: presetName,
            domain: preset.domain,
          }),
        },
      });

      toggle.addEventListener('change', () => {
        const previousRules = getCurrentRules().map((r) => ({
          ...r,
          keepParams: [...r.keepParams],
        }));
        const hasExisting = previousRules.some((r) => r.domain === preset.domain);
        const nextRules = hasExisting
          ? previousRules.map((r) =>
              r.domain === preset.domain ? { ...r, enabled: toggle.checked } : r
            )
          : [
              ...previousRules,
              {
                domain: preset.domain,
                keepParams: [...preset.keepParams],
                enabled: toggle.checked,
              },
            ];

        void persistRules(nextRules).then(
          (saved) => {
            if (!saved) {
              toggle.checked = !toggle.checked;
            }
          },
          (err) => {
            toggle.checked = !toggle.checked;
            ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
          }
        );
      });

      const editBtn = createButton({
        icon: 'pencil',
        iconSize: 13,
        variant: 'icon',
        size: 'xs',
        title: t('options.domainRules.editPresetTitle'),
        ariaLabel: t('options.domainRules.editPresetAria', {
          name: presetName,
          domain: preset.domain,
        }),
        className: 'domain-rules__edit',
        onClick: () => {
          if (editingPresetId === preset.id) {
            editingPresetId = null;
            renderPresetRows({ restoreEditBtnFor: preset.id });
            return;
          }
          editingPresetId = preset.id;
          renderPresetRows({ focusEditInput: true });
        },
      });
      editBtn.dataset.presetEdit = preset.id;
      editBtn.setAttribute('aria-expanded', String(isEditing));

      const headingChildren: HTMLElement[] = [
        el('span', { className: 'domain-rules__name', text: presetName }),
        el('span', { className: 'domain-rules__domain', text: preset.domain }),
      ];
      if (isModified) {
        headingChildren.push(
          el('span', {
            className: 'domain-rules__pill domain-rules__pill--modified',
            text: t('options.domainRules.modifiedBadge'),
          })
        );
      }

      const rowMetaChildren: HTMLElement[] = [
        el('div', { className: 'domain-rules__heading' }, headingChildren),
      ];
      if (!isEditing) {
        rowMetaChildren.push(
          el('span', {
            className: 'domain-rules__pill',
            text: formatParamsPillText(keepParams),
          })
        );
      }

      const rowHeader = el('div', { className: 'domain-rules__item-row' }, [
        el('div', { className: 'domain-rules__meta' }, rowMetaChildren),
        el('div', { className: 'domain-rules__actions' }, [editBtn, toggle]),
      ]);

      if (!isEditing) {
        return el('li', { className: 'domain-rules__item' }, [rowHeader]);
      }

      const presetErrorId = `domain-preset-error-${preset.id}`;
      const presetError = el('p', {
        id: presetErrorId,
        className: 'domain-rules__error',
        attrs: { role: 'alert', hidden: true },
      });

      const showPresetError = (msg: string | null) => {
        if (msg) {
          presetError.textContent = msg;
          presetError.hidden = false;
        } else {
          presetError.textContent = '';
          presetError.hidden = true;
        }
      };

      const editInput = el('input', {
        id: `domain-preset-input-${preset.id}`,
        className: 'field__input domain-rules__input',
        attrs: {
          type: 'text',
          placeholder: t('options.domainRules.paramsPlaceholder'),
          'aria-label': t('options.domainRules.editPresetInputAria', {
            name: presetName,
            domain: preset.domain,
          }),
          'aria-describedby': presetErrorId,
          spellcheck: 'false',
          autocomplete: 'off',
        },
      });
      editInput.value = keepParams.join(', ');
      editInput.addEventListener('input', () => showPresetError(null));

      const cancelEdit = () => {
        editingPresetId = null;
        renderPresetRows({ restoreEditBtnFor: preset.id });
      };

      const editForm = el('form', { className: 'domain-rules__preset-form' }, [
        el('div', { className: 'domain-rules__preset-controls' }, [
          editInput,
          el('div', { className: 'domain-rules__preset-actions' }, [
            createButton({
              label: t('options.domainRules.savePresetBtn'),
              variant: 'primary',
              size: 'xs',
              type: 'submit',
            }),
            createButton({
              label: t('options.domainRules.cancelPresetBtn'),
              variant: 'ghost',
              size: 'xs',
              onClick: cancelEdit,
            }),
          ]),
        ]),
        presetError,
      ]);

      editForm.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          cancelEdit();
        }
      });

      editForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const currentRules = getCurrentRules();
        const currentExisting = currentRules.find((r) => r.domain === preset.domain);
        if (!currentExisting && currentRules.length >= MAX_DOMAIN_QUERY_RULES) {
          showPresetError(
            t('options.domainRules.errorLimitReached', { max: MAX_DOMAIN_QUERY_RULES })
          );
          return;
        }
        const parsedParams = parseKeepParamsInput(editInput.value);
        const nextRules = updateDomainQueryRuleParams(
          currentRules,
          preset.domain,
          parsedParams,
          currentExisting ? currentExisting.enabled : false
        );
        if (exceedsSyncLimit(nextRules)) {
          showPresetError(t('options.domainRules.errorSyncQuota'));
          return;
        }
        showPresetError(null);
        void ctx
          .persistPatch(
            { domainQueryRules: nextRules },
            t('options.domainRules.toastUpdated', { name: presetName })
          )
          .then(
            () => {
              editingPresetId = null;
              renderPresetRows({ restoreEditBtnFor: preset.id });
              refreshTester();
            },
            (err) => {
              ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
            }
          );
      });

      return el('li', { className: 'domain-rules__item domain-rules__item--editing' }, [
        rowHeader,
        editForm,
      ]);
    });

    presetsList.replaceChildren(...items);
    if (options?.focusEditInput && editingPresetId) {
      const editInput = presetsList.querySelector<HTMLInputElement>(
        `#domain-preset-input-${editingPresetId}`
      );
      editInput?.focus({ preventScroll: true });
      editInput?.select();
    } else if (options?.restoreEditBtnFor) {
      focusPresetEditButton(options.restoreEditBtnFor);
    }
  };

  const renderCustomRows = () => {
    const customRules = getCurrentRules().filter(
      (rule) => getPresetIdForDomain(rule.domain) === null
    );
    customEmpty.hidden = customRules.length > 0;
    customList.hidden = customRules.length === 0;

    const items = customRules.map((rule, index) => {
      const toggle = el('input', {
        className: 'switch-input',
        attrs: {
          type: 'checkbox',
          role: 'switch',
          checked: rule.enabled,
          'aria-label': t('options.domainRules.ruleToggleAria', { domain: rule.domain }),
        },
      });
      toggle.addEventListener('change', () => {
        const nextRules = getCurrentRules().map((r) =>
          r.domain === rule.domain ? { ...r, enabled: toggle.checked } : r
        );
        void persistRules(nextRules).then(
          (saved) => {
            if (!saved) toggle.checked = !toggle.checked;
          },
          (err) => {
            toggle.checked = !toggle.checked;
            ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
          }
        );
      });

      const removeBtn = createButton({
        icon: 'trash',
        iconSize: 13,
        variant: 'icon',
        size: 'xs',
        title: t('options.domainRules.removeRuleTitle'),
        ariaLabel: t('options.domainRules.removeRuleAria', { domain: rule.domain }),
        className: 'domain-rules__remove',
        onClick: () => {
          const nextRules = getCurrentRules().filter((r) => r.domain !== rule.domain);
          void persistRules(
            nextRules,
            t('options.domainRules.toastRemoved', { domain: rule.domain })
          ).then(
            (saved) => {
              if (saved) {
                renderCustomRows();
                const remainingButtons =
                  customList.querySelectorAll<HTMLButtonElement>('.domain-rules__remove');
                if (remainingButtons.length > 0) {
                  const targetIndex = Math.min(index, remainingButtons.length - 1);
                  remainingButtons[targetIndex]?.focus({ preventScroll: true });
                } else {
                  domainInput.focus({ preventScroll: true });
                }
              }
            },
            (err) => {
              ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
            }
          );
        },
      });

      return el('li', { className: 'domain-rules__item' }, [
        el('div', { className: 'domain-rules__meta' }, [
          el('div', { className: 'domain-rules__heading' }, [
            el('span', {
              className: 'domain-rules__domain domain-rules__domain--primary',
              text: rule.domain,
            }),
          ]),
          el('span', {
            className: 'domain-rules__pill',
            text: formatParamsPillText(rule.keepParams),
          }),
        ]),
        el('div', { className: 'domain-rules__actions' }, [toggle, removeBtn]),
      ]);
    });
    customList.replaceChildren(...items);
  };

  const resetPresetsBtn = createButton({
    label: t('options.domainRules.resetPresetsBtn'),
    variant: 'ghost',
    size: 'xs',
    onClick: () => {
      const nextRules = resetPresetRules(getCurrentRules());
      void persistRules(nextRules, t('options.domainRules.resetPresetsToast')).then(
        (saved) => {
          if (saved) {
            editingPresetId = null;
            renderPresetRows();
            renderCustomRows();
          }
        },
        (err) => {
          ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
        }
      );
    },
  });

  const domainInput = el('input', {
    id: 'domain-rule-domain',
    className: 'field__input domain-rules__input',
    attrs: {
      type: 'text',
      placeholder: t('options.domainRules.domainPlaceholder'),
      'aria-label': t('options.domainRules.domainAria'),
      'aria-describedby': 'domain-rule-hint domain-rule-error',
      spellcheck: 'false',
      autocomplete: 'off',
    },
  });

  const paramsInput = el('input', {
    id: 'domain-rule-params',
    className: 'field__input domain-rules__input',
    attrs: {
      type: 'text',
      placeholder: t('options.domainRules.paramsPlaceholder'),
      'aria-label': t('options.domainRules.paramsAria'),
      'aria-describedby': 'domain-rule-hint domain-rule-error',
      spellcheck: 'false',
      autocomplete: 'off',
    },
  });

  const addRuleForm = el('form', { className: 'domain-rules__form' }, [
    domainInput,
    paramsInput,
    createButton({
      label: t('options.domainRules.addBtn'),
      variant: 'secondary',
      size: 'sm',
      type: 'submit',
      className: 'domain-rules__add-btn',
    }),
  ]);

  domainInput.addEventListener('input', () => showFormError(null));
  paramsInput.addEventListener('input', () => showFormError(null));

  addRuleForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const normalizedDomain = normalizeRuleDomain(domainInput.value);
    if (!normalizedDomain) {
      showFormError(t('options.domainRules.errorInvalidDomain'));
      domainInput.focus();
      return;
    }

    const currentRules = getCurrentRules();
    if (currentRules.some((r) => r.domain === normalizedDomain)) {
      showFormError(t('options.domainRules.errorDuplicateDomain', { domain: normalizedDomain }));
      domainInput.focus();
      return;
    }

    if (currentRules.length >= MAX_DOMAIN_QUERY_RULES) {
      showFormError(t('options.domainRules.errorLimitReached', { max: MAX_DOMAIN_QUERY_RULES }));
      return;
    }

    const keepParams = parseKeepParamsInput(paramsInput.value);
    const nextRules: DomainQueryRule[] = [
      ...currentRules,
      { domain: normalizedDomain, keepParams, enabled: true },
    ];

    void persistRules(nextRules, t('options.domainRules.toastSaved')).then(
      (saved) => {
        if (saved) {
          domainInput.value = '';
          paramsInput.value = '';
          renderPresetRows();
          renderCustomRows();
          domainInput.focus();
        }
      },
      (err) => {
        ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
      }
    );
  });

  renderPresetRows();
  renderCustomRows();

  const urlAInput = el('input', {
    id: 'url-tester-a',
    className: 'field__input domain-rules__input',
    attrs: {
      type: 'text',
      inputmode: 'url',
      placeholder: t('options.tester.urlAPlaceholder'),
      'aria-label': t('options.tester.urlALabel'),
      spellcheck: 'false',
      autocomplete: 'off',
    },
  });

  const urlBInput = el('input', {
    id: 'url-tester-b',
    className: 'field__input domain-rules__input',
    attrs: {
      type: 'text',
      inputmode: 'url',
      placeholder: t('options.tester.urlBPlaceholder'),
      'aria-label': t('options.tester.urlBLabel'),
      spellcheck: 'false',
      autocomplete: 'off',
    },
  });

  const testerResult = el('div', {
    className: 'url-tester__result',
    attrs: {
      role: 'status',
      'aria-live': 'polite',
      'aria-label': t('options.tester.resultAria'),
    },
  });

  const renderVerdictBadge = (verdict: UrlTestVerdict): HTMLElement => {
    const config: Record<
      Exclude<UrlTestVerdict, 'empty'>,
      { icon: IconName; label: string; mod: string }
    > = {
      match: {
        icon: 'check',
        label: t('options.tester.verdictMatch'),
        mod: 'url-tester__verdict--match',
      },
      different: {
        icon: 'x',
        label: t('options.tester.verdictDifferent'),
        mod: 'url-tester__verdict--different',
      },
      single: {
        icon: 'link',
        label: t('options.tester.verdictSingle'),
        mod: 'url-tester__verdict--single',
      },
      ignored: {
        icon: 'shield',
        label: t('options.tester.verdictIgnored'),
        mod: 'url-tester__verdict--ignored',
      },
      invalid: {
        icon: 'x',
        label: t('options.tester.verdictInvalid'),
        mod: 'url-tester__verdict--invalid',
      },
    };
    const meta = config[verdict as Exclude<UrlTestVerdict, 'empty'>];
    return el('div', { className: `url-tester__verdict ${meta.mod}` }, [
      createIcon(meta.icon, 13),
      el('span', { text: meta.label }),
    ]);
  };

  const renderDetailRow = (label: string, detail: UrlNormalizationDetail): HTMLElement => {
    const children: HTMLElement[] = [
      el('span', { className: 'url-tester__row-label', text: label }),
    ];
    if (detail.status === 'ok' && detail.normalizedUrl) {
      children.push(el('p', { className: 'url-tester__output', text: detail.normalizedUrl }));
      const chips: HTMLElement[] = [];
      if (detail.matchedRule) {
        chips.push(
          el('span', {
            className: 'url-tester__chip url-tester__chip--rule',
            text: t('options.tester.matchedRule', { domain: detail.matchedRule.domain }),
          })
        );
      }
      if (detail.keptParams.length > 0) {
        chips.push(
          el('span', {
            className: 'url-tester__chip url-tester__chip--kept',
            text: t('options.tester.keptParams', { params: detail.keptParams.join(', ') }),
          })
        );
      }
      if (detail.strippedParams.length > 0) {
        chips.push(
          el('span', {
            className: 'url-tester__chip url-tester__chip--stripped',
            text: t('options.tester.strippedParams', {
              params: detail.strippedParams.join(', '),
            }),
          })
        );
      }
      if (chips.length > 0) {
        children.push(el('div', { className: 'url-tester__chips' }, chips));
      }
    } else if (detail.status === 'ignored') {
      children.push(
        el('p', {
          className: 'url-tester__output url-tester__output--muted',
          text: t('options.tester.statusIgnored'),
        })
      );
    } else if (detail.status === 'invalid') {
      children.push(
        el('p', {
          className: 'url-tester__output url-tester__output--muted',
          text: t('options.tester.statusInvalid'),
        })
      );
    }
    return el('div', { className: 'url-tester__row' }, children);
  };

  refreshTester = () => {
    const analysis = analyzeUrlNormalization(urlAInput.value, urlBInput.value, {
      matchMode: activeMatchMode,
      domainQueryRules: getCurrentRules(),
    });
    if (analysis.verdict === 'empty') {
      testerResult.replaceChildren(
        el('p', { className: 'url-tester__empty', text: t('options.tester.emptyHint') })
      );
      return;
    }

    const rows: HTMLElement[] = [];
    if (analysis.urlA.status !== 'empty') {
      rows.push(renderDetailRow(t('options.tester.urlALabel'), analysis.urlA));
    }
    if (analysis.urlB.status !== 'empty') {
      rows.push(renderDetailRow(t('options.tester.urlBLabel'), analysis.urlB));
    }
    testerResult.replaceChildren(
      renderVerdictBadge(analysis.verdict),
      el('div', { className: 'url-tester__rows' }, rows)
    );
  };

  urlAInput.addEventListener('input', refreshTester);
  urlBInput.addEventListener('input', refreshTester);
  refreshTester();

  rulesBody.append(
    el('div', { className: 'domain-rules__group' }, [
      el('span', {
        className: 'domain-rules__sublabel',
        text: t('options.domainRules.presetsLabel'),
      }),
      presetsList,
    ]),
    el('div', { className: 'domain-rules__group' }, [
      el('span', {
        className: 'domain-rules__sublabel',
        text: t('options.domainRules.customLabel'),
      }),
      customEmpty,
      customList,
      addRuleForm,
      el('p', {
        id: 'domain-rule-hint',
        className: 'field__hint',
        text: t('options.domainRules.addHint'),
      }),
      formError,
    ])
  );

  return el('section', { id: 'matching', className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: t('options.matching.title') }),
      el('p', {
        className: 'options-card__desc',
        text: t('options.matching.desc'),
      }),
    ]),
    el('fieldset', { className: 'field field--fieldset' }, [
      el('legend', { className: 'field__label', text: t('options.matching.modeLegend') }),
      matchRadios,
    ]),
    el('hr', { className: 'divider' }),
    el('div', { className: 'field' }, [
      el('label', {
        className: 'field__label',
        text: t('options.matching.scopeLabel'),
        attrs: { for: 'scope-select' },
      }),
      wrapSelect(scopeSelect),
    ]),
    el('hr', { className: 'divider' }),
    el('div', { className: 'field domain-rules' }, [
      el('div', { className: 'domain-rules__header' }, [
        el('span', { className: 'field__label', text: t('options.domainRules.title') }),
        resetPresetsBtn,
      ]),
      el('p', { className: 'field__hint', text: t('options.domainRules.desc') }),
      inactiveNote,
      rulesBody,
    ]),
    el('hr', { className: 'divider' }),
    el('div', { className: 'field url-tester' }, [
      el('span', { className: 'field__label', text: t('options.tester.title') }),
      el('p', { className: 'field__hint', text: t('options.tester.desc') }),
      el('div', { className: 'url-tester__inputs' }, [
        el('div', { className: 'url-tester__field' }, [
          el('label', {
            className: 'url-tester__sublabel',
            text: t('options.tester.urlALabel'),
            attrs: { for: 'url-tester-a' },
          }),
          urlAInput,
        ]),
        el('div', { className: 'url-tester__field' }, [
          el('label', {
            className: 'url-tester__sublabel',
            text: t('options.tester.urlBLabel'),
            attrs: { for: 'url-tester-b' },
          }),
          urlBInput,
        ]),
      ]),
      testerResult,
    ]),
  ]);
}

export function buildProtectionCard(ctx: CardContext): HTMLElement {
  const keepSelect = el(
    'select',
    { id: 'keep-select', className: 'field__select', attrs: { name: 'keepStrategy' } },
    KEEP_STRATEGY_ORDER.map((value) =>
      el('option', {
        text: getKeepStrategyLabel(value),
        attrs: { value, selected: ctx.settings.keepStrategy === value },
      })
    )
  );
  keepSelect.addEventListener('change', () => {
    void ctx.persistPatch({ keepStrategy: keepSelect.value as KeepStrategy }).catch((err) => {
      ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
    });
  });

  const protectPinnedToggle = createToggleRow({
    id: 'protect-pinned',
    label: t('options.protection.pinnedLabel'),
    description: t('options.protection.pinnedDesc'),
    checked: ctx.settings.protectPinned,
    onChange: (checked) => {
      void ctx.persistPatch({ protectPinned: checked }).catch((err) => {
        ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
      });
    },
  });

  const protectAudibleToggle = createToggleRow({
    id: 'protect-audible',
    label: t('options.protection.audibleLabel'),
    description: t('options.protection.audibleDesc'),
    checked: ctx.settings.protectAudible,
    onChange: (checked) => {
      void ctx.persistPatch({ protectAudible: checked }).catch((err) => {
        ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
      });
    },
  });

  const protectSplitViewToggle = createToggleRow({
    id: 'protect-split-view',
    label: t('options.protection.splitViewLabel'),
    description: t('options.protection.splitViewDesc'),
    checked: ctx.settings.protectSplitView,
    onChange: (checked) => {
      void ctx.persistPatch({ protectSplitView: checked }).catch((err) => {
        ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
      });
    },
  });

  const whitelistStatus = el('span', {
    className: 'save-status',
    text: t('options.protection.autoSaveOn'),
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
      whitelistStatus.textContent = t('options.protection.saved');
      whitelistStatus.className = 'save-status save-status--saved';
      return;
    }

    whitelistStatus.textContent = t('options.protection.saving');
    whitelistStatus.className = 'save-status';
    try {
      await ctx.persistPatch(
        { whitelistDomains: parsed },
        t('options.protection.whitelistToast'),
        false
      );
      lastSavedWhitelist = serialized;
      whitelistStatus.textContent = t('options.protection.saved');
      whitelistStatus.className = 'save-status save-status--saved';
    } catch (err) {
      whitelistStatus.textContent = t('error.saveSettings');
      whitelistStatus.className = 'save-status save-status--error';
      ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
    }
  };

  whitelistTextarea.addEventListener('input', () => {
    whitelistStatus.textContent = t('options.protection.saving');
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

  return el('section', { id: 'protection', className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: t('options.protection.title') }),
      el('p', {
        className: 'options-card__desc',
        text: t('options.protection.desc'),
      }),
    ]),
    el('div', { className: 'field' }, [
      el('label', {
        className: 'field__label',
        text: t('options.protection.keepLabel'),
        attrs: { for: 'keep-select' },
      }),
      wrapSelect(keepSelect),
    ]),
    el('hr', { className: 'divider' }),
    protectPinnedToggle.element,
    protectAudibleToggle.element,
    protectSplitViewToggle.element,
    el('hr', { className: 'divider' }),
    el('div', { className: 'field' }, [
      el('label', {
        className: 'field__label',
        text: t('options.protection.whitelistLabel'),
        attrs: { for: 'whitelist-input' },
      }),
      whitelistTextarea,
      el('div', { className: 'field-row' }, [
        el('p', {
          id: 'whitelist-hint',
          className: 'field__hint',
          text: t('options.protection.whitelistHint'),
        }),
        whitelistStatus,
      ]),
    ]),
  ]);
}

export function buildAutomationCard(ctx: CardContext): HTMLElement {
  const focusExistingToggle = createToggleRow({
    id: 'auto-focus-existing',
    label: t('options.automation.focusLabel'),
    description: t('options.automation.focusDesc'),
    checked: ctx.settings.autoDedup.focusExisting,
    onChange: (checked) => {
      void ctx.persistPatch({ autoDedup: { focusExisting: checked } }).catch((err) => {
        ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
      });
    },
  });

  const autoDedupToggle = createToggleRow({
    id: 'auto-dedup-enabled',
    label: t('options.automation.enabledLabel'),
    description: t('options.automation.enabledDesc'),
    checked: ctx.settings.autoDedup.enabled,
    onChange: (checked) => {
      focusExistingToggle.input.disabled = !checked;
      void ctx.persistPatch({ autoDedup: { enabled: checked } }).catch((err) => {
        ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
      });
    },
  });
  focusExistingToggle.input.disabled = !ctx.settings.autoDedup.enabled;

  const skipAlreadyOpenToggle = createToggleRow({
    id: 'skip-open-on-restore',
    label: t('options.automation.skipOpenLabel'),
    description: t('options.automation.skipOpenDesc'),
    checked: ctx.settings.skipAlreadyOpenOnRestore,
    onChange: (checked) => {
      void ctx.persistPatch({ skipAlreadyOpenOnRestore: checked }).catch((err) => {
        skipAlreadyOpenToggle.setChecked(!checked);
        ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
      });
    },
  });

  const lazyRestoreToggle = createToggleRow({
    id: 'lazy-restore-large-sessions',
    label: t('options.automation.lazyRestoreLabel', {
      threshold: DEFAULT_LAZY_RESTORE_THRESHOLD,
    }),
    description: t('options.automation.lazyRestoreDesc'),
    checked: ctx.settings.lazyRestoreOnLargeSessions,
    onChange: (checked) => {
      void ctx.persistPatch({ lazyRestoreOnLargeSessions: checked }).catch((err) => {
        lazyRestoreToggle.setChecked(!checked);
        ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
      });
    },
  });

  return el('section', { id: 'automation', className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: t('options.automation.title') }),
      el('p', {
        className: 'options-card__desc',
        text: t('options.automation.desc'),
      }),
    ]),
    autoDedupToggle.element,
    focusExistingToggle.element,
    el('hr', { className: 'divider' }),
    skipAlreadyOpenToggle.element,
    lazyRestoreToggle.element,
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
      ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
    });
  });

  const collapseGroupsToggle = createToggleRow({
    id: 'grouping-collapse',
    label: t('options.grouping.collapseLabel'),
    description: t('options.grouping.collapseDesc'),
    checked: ctx.settings.domainGrouping.collapseGroups,
    onChange: (checked) => {
      void ctx.persistPatch({ domainGrouping: { collapseGroups: checked } }).catch((err) => {
        ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
      });
    },
  });

  const groupingDetails = el('div', { className: 'field grouping-details' }, [
    el('div', { className: 'field-row' }, [
      el('div', { className: 'field' }, [
        el('label', {
          className: 'field__label',
          text: t('options.grouping.minTabsLabel'),
          attrs: { for: 'grouping-min-tabs' },
        }),
        el('p', {
          className: 'field__hint',
          text: t('options.grouping.minTabsHint'),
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
    label: t('options.grouping.enabledLabel'),
    description: t('options.grouping.enabledDesc'),
    checked: ctx.settings.domainGrouping.enabled,
    onChange: (checked) => {
      setGroupingDetailsState(checked);
      void ctx.persistPatch({ domainGrouping: { enabled: checked } }).catch((err) => {
        ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
      });
    },
  });

  return el('section', { id: 'grouping', className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: t('options.grouping.title') }),
      el('p', {
        className: 'options-card__desc',
        text: t('options.grouping.desc'),
      }),
    ]),
    domainGroupingToggle.element,
    el('hr', { className: 'divider' }),
    groupingDetails,
  ]);
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1023.5) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb < 10 ? 2 : 1)} MB`;
}

function formatSnapshotMeta(windows: number, tabs: number): string {
  return t('snapshots.meta', {
    windows: tCount(windows, 'window'),
    tabs: tCount(tabs, 'tabNom'),
  });
}

const SNAPSHOT_INTERVAL_OPTIONS: Array<{
  value: AutoSnapshotIntervalMinutes;
  labelKey:
    | 'options.autoSnapshots.interval15'
    | 'options.autoSnapshots.interval30'
    | 'options.autoSnapshots.interval60';
}> = [
  { value: 15, labelKey: 'options.autoSnapshots.interval15' },
  { value: 30, labelKey: 'options.autoSnapshots.interval30' },
  { value: 60, labelKey: 'options.autoSnapshots.interval60' },
];

const SNAPSHOT_MAX_OPTIONS = [10, 20, 30, 50] as const;

export function buildBackupCard(
  ctx: CardContext,
  initialSnapshots: readonly AutoSnapshot[] = [],
  onAutoSnapshotsChanged?: (snapshots: readonly AutoSnapshot[]) => void
): {
  card: HTMLElement;
  syncAutoSnapshotControls: (autoSnapshot: AutoSnapshotSettings) => void;
  refreshAutoSnapshotsStatus: (snapshots?: readonly AutoSnapshot[]) => void;
  dispose: () => void;
} {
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
      ctx.toast.show(t('options.backup.fileTooLarge'), 'error', 3000);
      return;
    }

    let rawText: string;
    try {
      rawText = await file.text();
    } catch {
      ctx.toast.show(t('error.readFile'), 'error', 3000);
      return;
    }

    const parsed = parseSettingsBackup(rawText);
    if (!parsed.ok) {
      ctx.toast.show(parsed.error, 'error', 3600);
      return;
    }

    const previous = structuredClone(ctx.getSettings() ?? ctx.settings);
    try {
      const saved = await ctx.persistPatch(
        parsed.settings,
        t('options.backup.settingsImported'),
        false
      );
      ctx.onReplaceSettings(saved);
      ctx.toast.show(t('options.backup.settingsImported'), 'success', {
        durationMs: 6000,
        action: {
          label: t('common.undo'),
          onClick: async () => {
            try {
              const restored = await ctx.persistPatch(previous, t('options.resetUndone'), false);
              ctx.onReplaceSettings(restored);
              ctx.toast.show(t('options.resetUndone'), 'success', 2000);
            } catch (err) {
              ctx.toast.show(err instanceof Error ? err.message : t('error.undoImport'), 'error');
            }
          },
        },
      });
    } catch (err) {
      ctx.toast.show(err instanceof Error ? err.message : t('error.saveImportedSettings'), 'error');
    }
  });

  const exportSettingsBtn = createButton({
    label: t('options.backup.exportSettingsBtn'),
    icon: 'download',
    variant: 'secondary',
    size: 'sm',
    onClick: () => {
      const current = ctx.getSettings() ?? ctx.settings;
      const content = serializeSettingsBackup(current);
      const filename = buildExportFilename('settings', 'json');
      const ok = downloadTextFile(filename, content, 'application/json;charset=utf-8');
      ctx.toast.show(
        ok ? t('options.backup.settingsDownloaded', { filename }) : t('error.downloadSettings'),
        ok ? 'success' : 'error',
        2600
      );
    },
  });

  const importSettingsBtn = createButton({
    label: t('options.backup.importSettingsBtn'),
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
        text: t('options.backup.scopeAll'),
        attrs: { value: 'all' },
      }),
      el('option', {
        text: t('options.backup.scopeDuplicates'),
        attrs: { value: 'duplicates' },
      }),
    ]
  );

  const exportFormatSelect = el(
    'select',
    { id: 'export-format-select', className: 'field__select', attrs: { name: 'exportFormat' } },
    [
      el('option', { text: t('options.backup.formatMarkdown'), attrs: { value: 'markdown' } }),
      el('option', { text: t('options.backup.formatUrls'), attrs: { value: 'urls' } }),
      el('option', { text: t('options.backup.formatJson'), attrs: { value: 'json' } }),
    ]
  );

  const runTabsExport = async (mode: 'download' | 'copy'): Promise<boolean> => {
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
          scope === 'duplicates' ? t('options.backup.noDuplicates') : t('options.backup.noTabs'),
          'info',
          2200
        );
        return false;
      }

      if (mode === 'copy') {
        const ok = await copyTextToClipboard(exported.content);
        ctx.toast.show(
          ok
            ? t('toast.copiedItems', { count: tCount(exported.count, 'tab') })
            : t('error.copyClipboard'),
          ok ? 'success' : 'error',
          2200
        );
        return ok;
      }

      const prefix = scope === 'duplicates' ? 'duplicates' : 'tabs';
      const filename = buildExportFilename(prefix, exported.extension);
      const ok = downloadTextFile(filename, exported.content, exported.mimeType);
      ctx.toast.show(
        ok
          ? t('toast.exportedTabs', { count: tCount(exported.count, 'tab'), filename })
          : t('error.downloadExport'),
        ok ? 'success' : 'error',
        2600
      );
      return ok;
    } catch (err) {
      ctx.toast.show(err instanceof Error ? err.message : t('error.fetchTabs'), 'error');
      return false;
    }
  };

  const createCopySwapButton = (onCopy: () => Promise<boolean>): HTMLButtonElement => {
    const iconWrap = el('span', { className: 'btn__icon', attrs: { 'aria-hidden': 'true' } }, [
      createIcon('copy', 15),
    ]);
    const swap = createTextSwapLabels(t('options.backup.copyBtn'), t('options.backup.copiedBtn'));
    let resetTimer: number | undefined;
    const btn = el(
      'button',
      {
        className: 'btn btn--secondary btn--sm',
        attrs: { type: 'button', 'aria-label': t('options.backup.copyBtn') },
      },
      [iconWrap, swap.element]
    );
    btn.addEventListener('click', () => {
      void onCopy().then((ok) => {
        if (!ok) return;
        if (resetTimer !== undefined) {
          window.clearTimeout(resetTimer);
        }
        iconWrap.replaceChildren(createIcon('check', 15));
        swap.setState(1);
        btn.setAttribute('aria-label', t('options.backup.copiedBtn'));
        resetTimer = window.setTimeout(() => {
          resetTimer = undefined;
          iconWrap.replaceChildren(createIcon('copy', 15));
          swap.setState(0);
          btn.setAttribute('aria-label', t('options.backup.copyBtn'));
        }, 1800);
      });
    });
    return btn;
  };

  const sessionsFormatSelect = el(
    'select',
    {
      id: 'sessions-export-format-select',
      className: 'field__select',
      attrs: { name: 'sessionsExportFormat' },
    },
    [
      el('option', { text: t('options.backup.sessionsFormatJson'), attrs: { value: 'json' } }),
      el('option', { text: t('options.backup.sessionsFormatOneTab'), attrs: { value: 'onetab' } }),
      el('option', { text: t('options.backup.sessionsFormatUrls'), attrs: { value: 'urls' } }),
    ]
  );

  const sessionsFileInput = createSessionsFileInput((file) => {
    void importSavedSessionsFromFile(file, ctx.toast);
  });

  const importSessionsBtn = createButton({
    label: t('options.backup.importSessionsBtn'),
    icon: 'upload',
    variant: 'secondary',
    size: 'sm',
    onClick: () => {
      sessionsFileInput.click();
    },
  });
  importSessionsBtn.id = 'import-sessions-btn';

  let snapshotsState: readonly AutoSnapshot[] = initialSnapshots;
  let snapshotActionBusy = false;
  let clearSnapshotsConfirmTimer: number | undefined;
  let isConfirmingClearSnapshots = false;
  let renderedClearMode: 'idle' | 'confirm' | null = null;
  let idleClearBtn: HTMLButtonElement | null = null;
  let confirmCancelBtn: HTMLButtonElement | null = null;
  let confirmClearBtn: HTMLButtonElement | null = null;

  const autoSnapshotsToggle = createToggleRow({
    id: 'auto-snapshots-enabled',
    label: t('options.autoSnapshots.enabledLabel'),
    description: t('options.autoSnapshots.enabledDesc'),
    checked: ctx.settings.autoSnapshot.enabled,
    onChange: (checked) => {
      void ctx.persistPatch({ autoSnapshot: { enabled: checked } }).catch((err) => {
        autoSnapshotsToggle.setChecked(!checked);
        ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
      });
    },
  });

  const snapshotIntervalSelect = el(
    'select',
    {
      id: 'auto-snapshots-interval',
      className: 'field__select',
      attrs: { name: 'autoSnapshotInterval' },
    },
    SNAPSHOT_INTERVAL_OPTIONS.map((opt) =>
      el('option', {
        text: t(opt.labelKey),
        attrs: {
          value: opt.value,
          selected: ctx.settings.autoSnapshot.intervalMinutes === opt.value,
        },
      })
    )
  );
  snapshotIntervalSelect.addEventListener('change', () => {
    const previous =
      ctx.getSettings()?.autoSnapshot.intervalMinutes ?? ctx.settings.autoSnapshot.intervalMinutes;
    const next = Number(snapshotIntervalSelect.value) as AutoSnapshotIntervalMinutes;
    void ctx.persistPatch({ autoSnapshot: { intervalMinutes: next } }).catch((err) => {
      snapshotIntervalSelect.value = String(previous);
      ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
    });
  });

  const buildMaxOptionValues = (currentMax: number): number[] => {
    const values = new Set<number>(SNAPSHOT_MAX_OPTIONS);
    values.add(currentMax);
    return Array.from(values).sort((a, b) => a - b);
  };

  const snapshotMaxSelect = el(
    'select',
    {
      id: 'auto-snapshots-max',
      className: 'field__select',
      attrs: { name: 'autoSnapshotMax' },
    },
    buildMaxOptionValues(ctx.settings.autoSnapshot.maxSnapshots).map((value) =>
      el('option', {
        text: String(value),
        attrs: {
          value,
          selected: ctx.settings.autoSnapshot.maxSnapshots === value,
        },
      })
    )
  );

  const ensureMaxOptionPresent = (max: number) => {
    if (!snapshotMaxSelect.querySelector(`option[value="${max}"]`)) {
      snapshotMaxSelect.replaceChildren(
        ...buildMaxOptionValues(max).map((value) =>
          el('option', {
            text: String(value),
            attrs: { value, selected: value === max },
          })
        )
      );
    }
    snapshotMaxSelect.value = String(max);
  };

  const snapshotStatusEl = el('p', {
    id: 'auto-snapshots-status',
    className: 'auto-snapshots__status',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });

  const clearActionsWrap = el('div', { className: 'auto-snapshots__clear-controls' });

  const captureNowBtn = createButton({
    label: t('options.autoSnapshots.captureNowBtn'),
    icon: 'bookmark-plus',
    variant: 'bezeled',
    size: 'sm',
    onClick: () => {
      void handleCaptureSnapshotNow();
    },
  });
  captureNowBtn.id = 'capture-auto-snapshot-btn';

  const resetClearConfirmTimer = () => {
    if (clearSnapshotsConfirmTimer !== undefined) {
      window.clearTimeout(clearSnapshotsConfirmTimer);
      clearSnapshotsConfirmTimer = undefined;
    }
  };

  const renderClearActions = () => {
    const isEmpty = snapshotsState.length === 0;
    if (isEmpty && isConfirmingClearSnapshots) {
      isConfirmingClearSnapshots = false;
      resetClearConfirmTimer();
    }

    const nextMode: 'idle' | 'confirm' = isConfirmingClearSnapshots ? 'confirm' : 'idle';
    if (renderedClearMode === nextMode) {
      if (nextMode === 'idle' && idleClearBtn) {
        idleClearBtn.disabled = snapshotActionBusy || isEmpty;
      } else if (nextMode === 'confirm') {
        if (confirmCancelBtn) confirmCancelBtn.disabled = snapshotActionBusy;
        if (confirmClearBtn) confirmClearBtn.disabled = snapshotActionBusy;
      }
      return;
    }

    renderedClearMode = nextMode;
    if (nextMode === 'idle') {
      confirmCancelBtn = null;
      confirmClearBtn = null;
      const clearBtn = createButton({
        label: t('options.autoSnapshots.clearAllBtn'),
        icon: 'trash',
        variant: 'secondary',
        size: 'sm',
        disabled: snapshotActionBusy || isEmpty,
        onClick: () => {
          if (snapshotsState.length === 0 || snapshotActionBusy) return;
          isConfirmingClearSnapshots = true;
          renderClearActions();
          confirmCancelBtn?.focus();
          resetClearConfirmTimer();
          clearSnapshotsConfirmTimer = window.setTimeout(() => {
            const hadFocusInside = clearActionsWrap.contains(document.activeElement);
            isConfirmingClearSnapshots = false;
            clearSnapshotsConfirmTimer = undefined;
            renderClearActions();
            if (hadFocusInside) {
              idleClearBtn?.focus({ preventScroll: true });
            }
          }, 5000);
        },
      });
      clearBtn.id = 'clear-auto-snapshots-btn';
      idleClearBtn = clearBtn;
      clearActionsWrap.replaceChildren(clearBtn);
      return;
    }

    idleClearBtn = null;
    const cancelBtn = createButton({
      label: t('common.cancel'),
      variant: 'ghost',
      size: 'sm',
      disabled: snapshotActionBusy,
      onClick: () => {
        isConfirmingClearSnapshots = false;
        resetClearConfirmTimer();
        renderClearActions();
        idleClearBtn?.focus({ preventScroll: true });
      },
    });
    cancelBtn.dataset.clearAction = 'cancel';

    const confirmBtn = createButton({
      label: t('options.autoSnapshots.clearConfirmBtn'),
      variant: 'danger-solid',
      size: 'sm',
      disabled: snapshotActionBusy,
      onClick: () => {
        void handleClearSnapshotsNow();
      },
    });
    confirmBtn.dataset.clearAction = 'confirm';

    confirmCancelBtn = cancelBtn;
    confirmClearBtn = confirmBtn;
    clearActionsWrap.replaceChildren(cancelBtn, confirmBtn);
  };

  const setSnapshotBusy = (busy: boolean) => {
    snapshotActionBusy = busy;
    captureNowBtn.disabled = busy;
    renderClearActions();
  };

  const refreshAutoSnapshotsStatus = (nextSnapshots?: readonly AutoSnapshot[]) => {
    if (nextSnapshots !== undefined) {
      snapshotsState = nextSnapshots;
    }
    const count = snapshotsState.length;
    if (count === 0) {
      const nextText = t('options.autoSnapshots.statusEmpty');
      if (snapshotStatusEl.textContent !== nextText) {
        snapshotStatusEl.textContent = nextText;
      }
      if (snapshotStatusEl.hasAttribute('title')) {
        snapshotStatusEl.removeAttribute('title');
      }
    } else {
      const latest = snapshotsState[0]!;
      const max =
        ctx.getSettings()?.autoSnapshot.maxSnapshots ?? ctx.settings.autoSnapshot.maxSnapshots;
      const size = formatBytes(estimateAutoSnapshotsBytes(snapshotsState));
      const relativeTime = formatRelativeTime(latest.createdAt);
      const nextText = t('options.autoSnapshots.statusSummary', {
        count,
        max,
        size,
        time: relativeTime,
      });
      if (snapshotStatusEl.textContent !== nextText) {
        snapshotStatusEl.textContent = nextText;
      }
      const nextTitle = formatExactDateTime(latest.createdAt);
      if (snapshotStatusEl.title !== nextTitle) {
        snapshotStatusEl.title = nextTitle;
      }
    }
    renderClearActions();
  };

  const syncAutoSnapshotControls = (autoSnapshot: AutoSnapshotSettings) => {
    autoSnapshotsToggle.setChecked(autoSnapshot.enabled);
    snapshotIntervalSelect.value = String(autoSnapshot.intervalMinutes);
    ensureMaxOptionPresent(autoSnapshot.maxSnapshots);
    refreshAutoSnapshotsStatus();
  };

  snapshotMaxSelect.addEventListener('change', () => {
    const previous =
      ctx.getSettings()?.autoSnapshot.maxSnapshots ?? ctx.settings.autoSnapshot.maxSnapshots;
    const next = Number(snapshotMaxSelect.value);
    void ctx
      .persistPatch({ autoSnapshot: { maxSnapshots: next } })
      .then(() => {
        refreshAutoSnapshotsStatus();
      })
      .catch((err) => {
        ensureMaxOptionPresent(previous);
        ctx.toast.show(err instanceof Error ? err.message : t('error.saveSettings'), 'error');
      });
  });

  const handleCaptureSnapshotNow = async () => {
    if (snapshotActionBusy) return;
    setSnapshotBusy(true);
    try {
      const res = await sendExtensionMessage<CaptureAutoSnapshotResult>({
        type: 'CAPTURE_AUTO_SNAPSHOT',
      });
      switch (res.status) {
        case 'saved': {
          const meta = res.snapshot
            ? formatSnapshotMeta(res.snapshot.windowCount, res.snapshot.tabCount)
            : '';
          ctx.toast.show(t('toast.snapshotSaved', { meta }), 'success', 2600);
          break;
        }
        case 'refreshed': {
          const meta = res.snapshot
            ? formatSnapshotMeta(res.snapshot.windowCount, res.snapshot.tabCount)
            : '';
          ctx.toast.show(t('toast.snapshotRefreshed', { meta }), 'success', 2400);
          break;
        }
        case 'unchanged':
          ctx.toast.show(t('toast.snapshotUnchanged'), 'info', 2200);
          break;
        case 'empty':
          ctx.toast.show(t('toast.snapshotEmpty'), 'info', 2200);
          break;
        case 'quota_error':
          ctx.toast.show(t('toast.snapshotQuotaError'), 'error', 3600);
          break;
        case 'skipped_startup_guard':
          ctx.toast.show(t('toast.snapshotStartupGuard'), 'info', 2800);
          break;
        case 'skipped_disabled':
          ctx.toast.show(t('toast.snapshotCaptureError'), 'info', 2400);
          break;
      }
      try {
        const fresh = await sendExtensionMessage<AutoSnapshot[]>({ type: 'GET_AUTO_SNAPSHOTS' });
        onAutoSnapshotsChanged?.(fresh);
        refreshAutoSnapshotsStatus(fresh);
      } catch {
        // storage.onChanged will still sync if available
      }
    } catch (err) {
      ctx.toast.show(err instanceof Error ? err.message : t('toast.snapshotCaptureError'), 'error');
    } finally {
      setSnapshotBusy(false);
    }
  };

  const handleClearSnapshotsNow = async () => {
    if (snapshotActionBusy) return;
    resetClearConfirmTimer();
    isConfirmingClearSnapshots = false;
    setSnapshotBusy(true);
    let cleared = false;
    try {
      await sendExtensionMessage<null>({ type: 'CLEAR_AUTO_SNAPSHOTS' });
      onAutoSnapshotsChanged?.([]);
      refreshAutoSnapshotsStatus([]);
      cleared = true;
      ctx.toast.show(t('toast.snapshotCleared'), 'success', 2000);
    } catch (err) {
      ctx.toast.show(err instanceof Error ? err.message : t('toast.snapshotClearError'), 'error');
    } finally {
      setSnapshotBusy(false);
      if (cleared) {
        captureNowBtn.focus({ preventScroll: true });
      }
    }
  };

  refreshAutoSnapshotsStatus(initialSnapshots);

  const card = el('section', { id: 'backup', className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: t('options.backup.title') }),
      el('p', {
        className: 'options-card__desc',
        text: t('options.backup.desc'),
      }),
    ]),
    el('div', { className: 'field' }, [
      el('span', { className: 'field__label', text: t('options.backup.settingsLabel') }),
      el('p', {
        className: 'field__hint',
        text: t('options.backup.settingsHint'),
      }),
      el('div', { className: 'backup-actions' }, [exportSettingsBtn, importSettingsBtn, fileInput]),
    ]),
    el('hr', { className: 'divider' }),
    el('div', { className: 'field' }, [
      el('span', { className: 'field__label', text: t('options.backup.exportTabsLabel') }),
      el('div', { className: 'export-controls' }, [
        el('div', { className: 'field export-controls__field' }, [
          el('label', {
            className: 'visually-hidden',
            text: t('options.backup.scopeAria'),
            attrs: { for: 'export-scope-select' },
          }),
          wrapSelect(exportScopeSelect),
        ]),
        el('div', { className: 'field export-controls__field' }, [
          el('label', {
            className: 'visually-hidden',
            text: t('options.backup.formatAria'),
            attrs: { for: 'export-format-select' },
          }),
          wrapSelect(exportFormatSelect),
        ]),
      ]),
      el('div', { className: 'backup-actions' }, [
        createButton({
          label: t('options.backup.downloadBtn'),
          icon: 'download',
          variant: 'bezeled',
          size: 'sm',
          onClick: () => void runTabsExport('download'),
        }),
        createCopySwapButton(() => runTabsExport('copy')),
      ]),
    ]),
    el('hr', { className: 'divider' }),
    el('div', { id: 'saved-sessions-backup', className: 'field' }, [
      el('span', { className: 'field__label', text: t('options.backup.sessionsLabel') }),
      el('p', {
        className: 'field__hint',
        text: t('options.backup.sessionsHint'),
      }),
      el('div', { className: 'field export-controls__field' }, [
        el('label', {
          className: 'visually-hidden',
          text: t('options.backup.sessionsFormatAria'),
          attrs: { for: 'sessions-export-format-select' },
        }),
        wrapSelect(sessionsFormatSelect),
      ]),
      el('div', { className: 'backup-actions' }, [
        createButton({
          label: t('options.backup.downloadBtn'),
          icon: 'download',
          variant: 'bezeled',
          size: 'sm',
          onClick: () =>
            void runSavedSessionsExport({
              format: sessionsFormatSelect.value as SessionExportFormat,
              mode: 'download',
              toast: ctx.toast,
            }),
        }),
        createCopySwapButton(() =>
          runSavedSessionsExport({
            format: sessionsFormatSelect.value as SessionExportFormat,
            mode: 'copy',
            toast: ctx.toast,
          })
        ),
        importSessionsBtn,
        sessionsFileInput,
      ]),
    ]),
    el('hr', { className: 'divider' }),
    el('div', { id: 'auto-snapshots', className: 'field auto-snapshots' }, [
      el('div', { className: 'auto-snapshots__header' }, [
        el('h3', {
          className: 'field__label auto-snapshots__title',
          text: t('options.autoSnapshots.title'),
        }),
        el('p', {
          className: 'field__hint',
          text: t('options.autoSnapshots.desc'),
        }),
      ]),
      autoSnapshotsToggle.element,
      el('div', { className: 'auto-snapshots__controls' }, [
        el('div', { className: 'field export-controls__field' }, [
          el('label', {
            className: 'field__label',
            text: t('options.autoSnapshots.intervalLabel'),
            attrs: { for: 'auto-snapshots-interval' },
          }),
          wrapSelect(snapshotIntervalSelect),
        ]),
        el('div', { className: 'field export-controls__field' }, [
          el('label', {
            className: 'field__label',
            text: t('options.autoSnapshots.maxSnapshotsLabel'),
            attrs: { for: 'auto-snapshots-max' },
          }),
          wrapSelect(snapshotMaxSelect),
        ]),
      ]),
      snapshotStatusEl,
      el('div', { className: 'backup-actions auto-snapshots__actions' }, [
        captureNowBtn,
        clearActionsWrap,
      ]),
      el('p', { className: 'auto-snapshots__privacy', attrs: { role: 'note' } }, [
        el(
          'span',
          { className: 'auto-snapshots__privacy-icon', attrs: { 'aria-hidden': 'true' } },
          [createIcon('shield', 14)]
        ),
        el('span', { text: t('options.autoSnapshots.privacyNote') }),
      ]),
    ]),
  ]);

  return {
    card,
    syncAutoSnapshotControls,
    refreshAutoSnapshotsStatus,
    dispose: resetClearConfirmTimer,
  };
}

export function buildShortcutsCard(): HTMLElement {
  return el('section', { id: 'shortcuts', className: 'options-card' }, [
    el('div', { className: 'options-card__header' }, [
      el('h2', { className: 'options-card__title', text: t('options.shortcuts.title') }),
      el('p', {
        className: 'options-card__desc',
        text: t('options.shortcuts.desc'),
      }),
    ]),
    el('div', { className: 'shortcut-list' }, [
      el('div', { className: 'shortcut-row' }, [
        el('span', { text: t('options.shortcuts.closeDuplicates') }),
        el('kbd', { className: 'shortcut-kbd', text: 'Alt+Shift+D' }),
      ]),
      el('div', { className: 'shortcut-row' }, [
        el('span', { text: t('options.shortcuts.highlightDuplicates') }),
        el('kbd', { className: 'shortcut-kbd', text: 'Alt+Shift+H' }),
      ]),
    ]),
    el('div', { className: 'field-row' }, [
      el('span', {
        className: 'field__hint',
        text: t('options.shortcuts.hint'),
      }),
      createButton({
        label: t('options.shortcuts.button'),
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
