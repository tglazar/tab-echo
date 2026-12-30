import { t, tCount } from '../shared/i18n';
import { getStaleAgeDays } from '../shared/stale-tabs';
import { hasValidLastAccessed } from '../shared/utils';
import { formatExactDateTime } from '../ui/time';

export function createStaleAgePill(
  lastAccessed: number | undefined,
  now: number
): { label: string; title: string } | undefined {
  if (!hasValidLastAccessed(lastAccessed)) return undefined;
  const days = getStaleAgeDays(lastAccessed, now);
  return {
    label: t('stale.ageBadge', { days }),
    title: t('stale.ageTitle', {
      time: formatExactDateTime(lastAccessed),
      days: tCount(days, 'day'),
    }),
  };
}
