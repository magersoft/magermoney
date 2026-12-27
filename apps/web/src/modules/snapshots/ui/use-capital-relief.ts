import { computed, type ComputedRef } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Currency, Money, MonthResult } from '@magermoney/domain';
import { amountsHidden, currencyFill } from '@magermoney/ui';
import { formatMoney, type MoneyLocale } from '@/shared/money/format';
import {
  REST,
  reasonLimit,
  reasonReach,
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
  /** -1..1 of the scale these two are on. For drawing only (ADR 0001). */
  at: number;
  tint: ReliefTint;
}

export interface Why {
  reasons: Reason[];
  scale: { less: string; zero: string; more: string };
}

const sizes = (m: CapitalMonth): number[] =>
  m.parts ? [m.parts.saved, m.parts.rates].map((x) => x.amount.toNumber()) : [];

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
  /** What the ends of the relief's scale are, written out. */
  ends: ComputedRef<{ top: string; bottom: string }>;
  ticks: ComputedRef<{ month: number; label: string }[]>;
  /** The two bars of a month and the scale under them; null for a change nobody can split. */
  why: (parts: { saved: Money; rates: Money } | null) => Why | null;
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
      more?.saved && more.revaluation
        ? [more.saved, more.revaluation].map((x) => x.amount.toNumber())
        : [],
    ]);
  });

  return {
    order,
    body,
    ends: computed(() => ({ top: round(body.value.limit), bottom: round(-body.value.depth) })),
    ticks: computed(() =>
      history().flatMap((m, i) =>
        i === 0 || m.month.month === 1 ? [{ month: i, label: String(m.month.year) }] : [],
      ),
    ),
    why: (parts) => {
      if (!parts) return null;
      const { saved, rates } = parts;
      const reach = reasonReach(
        limit.value,
        [saved, rates].map((m) => m.amount.toNumber()),
      );
      /* Which way it went is an amount too: hidden, both reasons read and stand the same. */
      const hidden = amountsHidden();
      const at = (m: Money) => (reach > 0 && !hidden ? m.amount.toNumber() / reach : 0);
      const taken = !hidden && saved.isNegative();
      return {
        reasons: [
          {
            id: 'saved',
            label: t(taken ? 'dashboard.capital.taken' : 'close.result.saved'),
            amount: saved,
            at: at(saved),
            tint: taken ? TAKEN : GAINED,
          },
          {
            id: 'rates',
            label: t('close.result.revaluation'),
            amount: rates,
            at: at(rates),
            tint: RATES,
          },
        ],
        scale: { less: round(-reach), zero: '0', more: round(reach, true) },
      };
    },
  };
}
