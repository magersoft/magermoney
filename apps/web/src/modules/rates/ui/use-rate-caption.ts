import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatDay, type DateLocale } from '@/shared/dates/format';
import { conversionRates, type RateDay } from '../application/oldest-rate';
import { isStaleRate } from '../domain';

/** Name the oldest quote, plus any other stale quotes in the same total. */
export function useRateCaption(
  rows: () => readonly RateDay[],
  codes: () => string[],
  display: () => string,
) {
  const { t, locale } = useI18n();
  return computed(() =>
    conversionRates(rows(), codes(), display())
      .filter((r, i) => i === 0 || isStaleRate(r.date))
      .map((r) =>
        t(isStaleRate(r.date) ? 'rates.outdated' : 'rates.dated', {
          code: r.base,
          date: formatDay(r.date, locale.value as DateLocale),
        }),
      )
      .join(' · '),
  );
}
