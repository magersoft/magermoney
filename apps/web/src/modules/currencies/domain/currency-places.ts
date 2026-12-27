import type { CurrencyUsage } from '@magermoney/contracts';

/** A screen of the app that lists records of one kind, and how many of them are in the currency. */
export interface CurrencyPlace {
  readonly kind: keyof CurrencyUsage;
  readonly count: number;
  readonly to: string;
}

/**
 * Where the records are, in the order of the app's own navigation. An inflow
 * is read on its source's screen, so both of them lead to the list of sources.
 */
const SCREENS: readonly (readonly [keyof CurrencyUsage, string])[] = [
  ['accounts', '/accounts'],
  /* The archive is folded at the foot of the list, so the way there unfolds it. */
  ['archivedAccounts', '/accounts?archive=open'],
  ['incomeSources', '/plan?tab=income'],
  ['inflows', '/plan?tab=income'],
  ['expenses', '/plan?tab=expenses'],
  ['budgets', '/plan?tab=budgets'],
  ['goals', '/goals?tab=goals'],
  ['assets', '/goals?tab=assets'],
];

export const placesOf = (usage: CurrencyUsage): CurrencyPlace[] =>
  SCREENS.filter(([kind]) => usage[kind] > 0).map(([kind, to]) => ({
    kind,
    count: usage[kind],
    to,
  }));

/** Lists that fold what has ended away, so a count there can be larger than what is in sight. */
const FOLDS_ENDED = new Set<keyof CurrencyUsage>(['incomeSources', 'expenses', 'budgets']);
export const mayHaveEnded = (places: readonly CurrencyPlace[]): boolean =>
  places.some((p) => FOLDS_ENDED.has(p.kind));
