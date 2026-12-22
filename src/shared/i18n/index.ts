import { pluralizeEn, pluralizePl } from '../pluralize';
import type {
  DedupScope,
  DensityMode,
  KeepStrategy,
  LanguageMode,
  OpenSurface,
  ThemeMode,
} from '../types';
import { EN_MESSAGES, EN_PLURALS } from './en';
import { PL_MESSAGES, PL_PLURALS } from './pl';

export type ResolvedLocale = 'en' | 'pl';
export type MessageKey = keyof typeof EN_MESSAGES;
export type PluralKey = keyof typeof EN_PLURALS;

const MESSAGE_DICTS: Record<ResolvedLocale, Record<MessageKey, string>> = {
  en: EN_MESSAGES,
  pl: PL_MESSAGES,
};

const INTERPOLATION_RE = /\{([a-zA-Z0-9_]+)\}/g;

export function detectSystemLocale(): ResolvedLocale {
  const uiLang =
    typeof globalThis.chrome?.i18n?.getUILanguage === 'function'
      ? globalThis.chrome.i18n.getUILanguage()
      : '';
  const navLang =
    typeof globalThis.navigator?.language === 'string' ? globalThis.navigator.language : '';
  const raw = (uiLang || navLang).trim().toLowerCase();
  if (raw === 'pl' || raw.startsWith('pl-') || raw.startsWith('pl_')) {
    return 'pl';
  }
  return 'en';
}

export function resolveLocale(mode: LanguageMode): ResolvedLocale {
  if (mode === 'en' || mode === 'pl') return mode;
  return detectSystemLocale();
}

let activeLocale: ResolvedLocale = detectSystemLocale();

export function getLocale(): ResolvedLocale {
  return activeLocale;
}

export function setLocale(locale: ResolvedLocale): void {
  activeLocale = locale;
}

export function setLanguageMode(mode: LanguageMode): ResolvedLocale {
  const resolved = resolveLocale(mode);
  activeLocale = resolved;
  return resolved;
}

export function t(
  key: MessageKey,
  params?: Record<string, string | number>,
  locale: ResolvedLocale = activeLocale
): string {
  const template = MESSAGE_DICTS[locale][key];
  if (!params) return template;
  return template.replace(INTERPOLATION_RE, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match
  );
}

export function pluralize(
  count: number,
  key: PluralKey,
  locale: ResolvedLocale = activeLocale
): string {
  return locale === 'pl'
    ? pluralizePl(count, PL_PLURALS[key])
    : pluralizeEn(count, EN_PLURALS[key]);
}

export function tCount(
  count: number,
  key: PluralKey,
  locale: ResolvedLocale = activeLocale
): string {
  return `${count} ${pluralize(count, key, locale)}`;
}

export function getLanguageModeLabel(mode: LanguageMode, locale?: ResolvedLocale): string {
  return t(`label.language.${mode}`, undefined, locale);
}

export function getThemeModeLabel(mode: ThemeMode, locale?: ResolvedLocale): string {
  return t(`label.theme.${mode}`, undefined, locale);
}

export function getDensityModeLabel(mode: DensityMode, locale?: ResolvedLocale): string {
  return t(`label.density.${mode}`, undefined, locale);
}

export function getOpenSurfaceLabel(surface: OpenSurface, locale?: ResolvedLocale): string {
  return t(`label.surface.${surface}`, undefined, locale);
}

export function getScopeLabel(scope: DedupScope, locale?: ResolvedLocale): string {
  return t(`label.scope.${scope}`, undefined, locale);
}

export function getKeepStrategyLabel(strategy: KeepStrategy, locale?: ResolvedLocale): string {
  return t(`label.keep.${strategy}`, undefined, locale);
}

export function getResolvedLocaleName(
  target: ResolvedLocale,
  locale: ResolvedLocale = activeLocale
): string {
  return t(`label.locale.${target}`, undefined, locale);
}

export function getResolvedLocaleGenitiveName(
  target: ResolvedLocale,
  locale: ResolvedLocale = activeLocale
): string {
  return t(`label.localeGen.${target}`, undefined, locale);
}
