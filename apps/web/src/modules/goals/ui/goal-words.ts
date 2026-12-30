import type { ComposerTranslation } from 'vue-i18n';
import type { GoalForecast, GoalOutlook, Money } from '@magermoney/domain';
import { formatDay, formatMonthOfYear, type DateLocale } from '@/shared/dates/format';
import { formatMoney, formatOwnMoney } from '@/shared/money/format';

/** What a goal's outlook is in words. The first line is the answer, the rest is what to do about it. */
export interface GoalWords {
  tone: 'good' | 'bad' | 'plain';
  verdict: string;
  advice: string | null;
  /** «ноября 2028», where the forecast is said beside the deadline and not in the verdict. */
  about: string | null;
  /** The verdict is still being worked out, and will be longer than what is said now. */
  pending?: boolean;
}

/** Longer than a year is said in years: «Опоздаете на 27 месяцев» has to be worked out. */
const YEAR = 12;

function lateness(months: number, t: ComposerTranslation): string {
  const years = Math.floor(months / YEAR);
  const rest = months % YEAR;
  const inYears = t('goals.outlook.years', { n: years }, years);
  const inMonths = t('goals.outlook.months', { n: rest }, rest);
  if (years === 0) return inMonths;
  return rest === 0 ? inYears : t('goals.outlook.lateBoth', { years: inYears, months: inMonths });
}

/**
 * The outlook as sentences, for the card and the goal's own screen alike.
 *
 * A forecast names a month and never a day: it is what the last months come to
 * and not a promise. The deadline is the person's own, so it is said exactly.
 *
 * Only for a page that shows amounts: every word here is worked out from them.
 */
export function goalWords(
  outlook: GoalOutlook,
  /** Where the history the pace is measured by has got to. */
  pace: 'ready' | 'loading' | 'failed',
  t: ComposerTranslation,
  locale: DateLocale,
): GoalWords {
  const money = (m: Money) => formatOwnMoney(m, locale);
  /** What to put aside a month, and what is: whole units where the outlook made them so. */
  const monthlyOf = (m: Money) =>
    formatMoney(m.toString(), m.currency.code, locale, {
      ...m.currency,
      scale: m.amount.isInteger() ? 0 : m.currency.scale,
    });
  const plain = (verdict: string, advice: string | null = null): GoalWords => ({
    tone: 'plain',
    verdict,
    advice,
    about: null,
    ...(pace === 'loading' && verdict === t('goals.outlook.pending') ? { pending: true } : {}),
  });

  if (outlook.kind === 'reached')
    return {
      ...plain(
        outlook.over.round().isZero()
          ? t('goals.outlook.reached')
          : t('goals.outlook.reachedOver', { over: money(outlook.over) }),
      ),
      tone: 'good',
    };
  if (outlook.kind === 'wasReached')
    return plain(
      t('goals.outlook.wasReached', { date: formatDay(outlook.at, locale) }),
      outlook.short && t('goals.outlook.short', { short: money(outlook.short) }),
    );
  if (outlook.kind === 'unknown') return plain(t('goals.outlook.unknown'));

  const { forecast, monthly, deadline } = outlook;
  const month = forecast.kind === 'date' ? formatMonthOfYear(forecast.on, locale) : null;
  const waiting = pace !== 'ready' && isUnmeasured(forecast);

  /** Why there is no month, or which one it is. */
  const forecastWords = (): string => {
    if (forecast.kind === 'date') return t('goals.outlook.about', { month: month! });
    if (pace === 'loading' && waiting) return t('goals.outlook.pending');
    if (pace === 'failed' && waiting) return t('goals.outlook.journalFailed');
    switch (forecast.reason) {
      case 'no_accounts':
        return t('goals.outlook.noAccounts');
      case 'not_enough_history':
        return t('goals.outlook.noHistory');
      case 'not_advancing':
        return t('goals.outlook.still');
      case 'too_far':
        return t('goals.outlook.far');
    }
  };

  if (deadline === null)
    return plain(
      forecastWords(),
      forecast.kind === 'date' && monthly?.amount.gt(0)
        ? t('goals.outlook.monthly', { monthly: monthlyOf(monthly) })
        : null,
    );
  if (deadline.state === 'passed')
    return {
      ...plain(t('goals.outlook.passed', { left: money(outlook.left) }), forecastWords()),
      tone: 'bad',
    };

  const { state, lateBy, lastMonth } = deadline;
  const needed = lastMonth ? money(deadline.needed) : monthlyOf(deadline.needed);
  if (state === 'unclear') {
    const save = t(lastMonth ? 'goals.outlook.lastMonth' : 'goals.outlook.save', { needed });
    if (waiting) return plain(forecastWords(), save);
    return forecast.kind === 'none' && forecast.reason === 'no_accounts'
      ? plain(forecastWords(), save)
      : plain(t('goals.outlook.unclear'), `${save} ${forecastWords()}`);
  }
  const advice = lastMonth
    ? t('goals.outlook.lastMonth', { needed })
    : monthly?.amount.gt(0)
      ? t(state === 'onTime' ? 'goals.outlook.enough' : 'goals.outlook.more', {
          needed,
          monthly: monthlyOf(monthly),
        })
      : t('goals.outlook.save', { needed });
  if (state === 'onTime')
    return { tone: 'good', verdict: t('goals.outlook.onTime'), advice, about: month };
  return {
    tone: 'bad',
    verdict:
      lateBy === null
        ? t(
            forecast.kind === 'none' && forecast.reason === 'too_far'
              ? 'goals.outlook.lateFar'
              : 'goals.outlook.lateStill',
          )
        : lateBy === 0
          ? t('goals.outlook.lateLess')
          : t('goals.outlook.late', { by: lateness(lateBy, t) }),
    advice,
    about: month,
  };
}

const isUnmeasured = (forecast: GoalForecast) =>
  forecast.kind === 'none' && forecast.reason === 'not_enough_history';
