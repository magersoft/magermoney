import { computed, type ComputedRef } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Currency, Money, MonthResult } from '@magermoney/domain';
import { currencyFill } from '@magermoney/ui';
import { formatMoney, type MoneyLocale } from '@/shared/money/format';
import {
  REST,
  reasonLimit,
  reliefScale,
  scaleEnd,
  type ReliefBody,
  type ReliefTint,
} from '@/shared/relief';
import type { CapitalMonth } from '../application/capital-history';

/**
 * Money that is known only as a total has no currency's colour. It is not a
 * lesser record for that: for whoever came from a spreadsheet it is all the
 * years there are. So it is a material of its own, the interface's blue
 * softened, which no currency is painted in.
 */
export const WHOLE: ReliefTint = { l: 0.63, c: 0.105, h: 262 };
/** Several currencies in one layer, each too thin to show. */
const OTHERS: ReliefTint = { l: 0.66, c: 0.02, h: 285 };
const GAINED: ReliefTint = { l: 0.62, c: 0.13, h: 168 };
const TAKEN: ReliefTint = { l: 0.62, c: 0.17, h: 25 };
const RATES: ReliefTint = { l: 0.55, c: 0.03, h: 265 };

export const capitalTint = (code: string | null): ReliefTint =>
  code === null ? WHOLE : code === REST ? OTHERS : currencyFill(code);

/** Why a month's money changed, as the two bars show it. */
export interface Reason {
  id: 'saved' | 'rates';
  label: string;
  amount: Money;
  /** Of the scale; past 1 or -1 the bar is torn off. For drawing only (ADR 0001). */
  at: number;
  tint: ReliefTint;
}

const sizes = (m: CapitalMonth): number[] =>
  (m.parts ? [m.parts.saved, m.parts.rates] : m.change ? [m.change] : []).map((x) =>
    x.amount.toNumber(),
  );

/**
 * The money on the accounts as the relief and the two bars draw it, for every
 * screen that does: Home, the close and a month. One body, one order of the
 * layers and one scale of the reasons, so a month looks the same wherever it
 * is met.
 */
export function useCapitalRelief(
  history: () => readonly CapitalMonth[],
  display: () => Currency | null,
  /** A month that is not among them yet: the one being closed. */
  extra: () => MonthResult | null = () => null,
): {
  /** The largest over all the months stands on the ground, so no layer changes places from day to day. */
  order: ComputedRef<string[]>;
  body: ComputedRef<ReliefBody>;
  scale: ComputedRef<{ limit: string; depth: string }>;
  ticks: ComputedRef<{ month: number; label: string }[]>;
  reasonsOf: (parts: { saved: Money; rates: Money } | null, change: Money | null) => Reason[];
  reasonScale: ComputedRef<{ less: string; zero: string; more: string }>;
} {
  const { t, locale } = useI18n();

  const order = computed(() => {
    const sums = new Map<string, number>();
    for (const m of history())
      for (const h of m.held ?? [])
        sums.set(h.code, (sums.get(h.code) ?? 0) + h.value.amount.toNumber());
    return [...sums].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([code]) => code);
  });

  /* Floats from here on, for drawing only (ADR 0001). */
  const body = computed<ReliefBody>(() => {
    const months = history().map((m) => ({
      id: m.id,
      january: m.month.month === 1,
      state:
        m.total === null
          ? ('gap' as const)
          : m.kind === 'open'
            ? ('open' as const)
            : ('closed' as const),
      layers:
        m.total === null
          ? []
          : m.held
            ? order.value.flatMap((code) => {
                const held = m.held!.find((h) => h.code === code);
                return held ? [{ code, value: held.value.amount.toNumber() }] : [];
              })
            : [{ code: null, value: m.total.amount.toNumber() }],
    }));
    return { months, ...reliefScale(months) };
  });

  /** The end of a scale, in the order every amount beside it is set in. */
  const round = (value: number, signed = false) => {
    const c = display();
    if (!c) return '';
    const { amount, scale } = scaleEnd(value, c.scale);
    return formatMoney(amount, c.code, locale.value as MoneyLocale, {
      kind: c.kind,
      scale,
      signed,
      order: 'label',
    });
  };

  const limit = computed(() => {
    const more = extra();
    return reasonLimit([
      ...history().map(sizes),
      [more?.saved, more?.revaluation].flatMap((x) => (x ? [x.amount.toNumber()] : [])),
    ]);
  });
  const at = (m: Money) => (limit.value > 0 ? m.amount.toNumber() / limit.value : 0);

  return {
    order,
    body,
    scale: computed(() => ({ limit: round(body.value.limit), depth: round(-body.value.depth) })),
    ticks: computed(() =>
      history().flatMap((m, i) =>
        i === 0 || m.month.month === 1 ? [{ month: i, label: String(m.month.year) }] : [],
      ),
    ),
    reasonsOf: (parts, change) => {
      if (parts)
        return [
          {
            id: 'saved',
            label: t(parts.saved.isNegative() ? 'dashboard.capital.taken' : 'close.result.saved'),
            amount: parts.saved,
            at: at(parts.saved),
            tint: parts.saved.isNegative() ? TAKEN : GAINED,
          },
          {
            id: 'rates',
            label: t('close.result.revaluation'),
            amount: parts.rates,
            at: at(parts.rates),
            tint: RATES,
          },
        ];
      if (!change) return [];
      return [
        {
          id: 'saved',
          label: t('close.result.savedWithRates'),
          amount: change,
          at: at(change),
          tint: RATES,
        },
      ];
    },
    reasonScale: computed(() => ({
      less: round(-limit.value),
      zero: '0',
      more: round(limit.value, true),
    })),
  };
}
