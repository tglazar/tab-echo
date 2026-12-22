import { getLocale, t, type ResolvedLocale } from '../shared/i18n';

interface LocaleFormatters {
  rtf: Intl.RelativeTimeFormat | null;
  shortDate: Intl.DateTimeFormat | null;
  fullDate: Intl.DateTimeFormat | null;
}

const formatterCache = new Map<ResolvedLocale, LocaleFormatters>();

function getFormatters(locale: ResolvedLocale): LocaleFormatters {
  const cached = formatterCache.get(locale);
  if (cached) return cached;

  const formatters: LocaleFormatters = {
    rtf:
      typeof Intl !== 'undefined' && typeof Intl.RelativeTimeFormat === 'function'
        ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
        : null,
    shortDate:
      typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function'
        ? new Intl.DateTimeFormat(locale, {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          })
        : null,
    fullDate:
      typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function'
        ? new Intl.DateTimeFormat(locale, {
            dateStyle: 'medium',
            timeStyle: 'medium',
          })
        : null,
  };
  formatterCache.set(locale, formatters);
  return formatters;
}

export function formatRelativeTime(
  timestamp: number,
  now = Date.now(),
  locale: ResolvedLocale = getLocale()
): string {
  const diffSec = Math.max(0, Math.round((now - timestamp) / 1000));
  if (diffSec < 45) return t('time.justNow', undefined, locale);

  const { rtf, shortDate } = getFormatters(locale);

  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) {
    return rtf ? rtf.format(-diffMin, 'minute') : t('time.minutesAgo', { count: diffMin }, locale);
  }

  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) {
    return rtf ? rtf.format(-diffHours, 'hour') : t('time.hoursAgo', { count: diffHours }, locale);
  }

  return shortDate ? shortDate.format(timestamp) : new Date(timestamp).toLocaleString(locale);
}

export function formatExactDateTime(
  timestamp: number,
  locale: ResolvedLocale = getLocale()
): string {
  const { fullDate } = getFormatters(locale);
  return fullDate ? fullDate.format(timestamp) : new Date(timestamp).toLocaleString(locale);
}
