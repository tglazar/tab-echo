const rtf =
  typeof Intl !== 'undefined' && typeof Intl.RelativeTimeFormat === 'function'
    ? new Intl.RelativeTimeFormat('pl', { numeric: 'auto' })
    : null;

const shortDateFormatter =
  typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function'
    ? new Intl.DateTimeFormat('pl', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

const fullDateFormatter =
  typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function'
    ? new Intl.DateTimeFormat('pl', {
        dateStyle: 'medium',
        timeStyle: 'medium',
      })
    : null;

export function formatRelativeTimePl(timestamp: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.round((now - timestamp) / 1000));
  if (diffSec < 45) return 'przed chwilą';

  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) {
    return rtf ? rtf.format(-diffMin, 'minute') : `${diffMin} min temu`;
  }

  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) {
    return rtf ? rtf.format(-diffHours, 'hour') : `${diffHours} godz. temu`;
  }

  return shortDateFormatter
    ? shortDateFormatter.format(timestamp)
    : new Date(timestamp).toLocaleString('pl');
}

export function formatExactDateTimePl(timestamp: number): string {
  return fullDateFormatter
    ? fullDateFormatter.format(timestamp)
    : new Date(timestamp).toLocaleString('pl');
}
