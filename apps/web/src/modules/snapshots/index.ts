/**
 * Public API of the snapshots module: the closed and imported months, the
 * close and the retake, and the read models over them, the relief of the
 * capital among them. It owns no screens (the close flow is in `savings`, the
 * reminder in `dashboard`).
 *
 * There is no `offline.ts`: neither write is registered for the offline queue
 * (ADR 0012), and the composition root needs none of its keys.
 */
export { toSnapshot } from './domain/mappers';
export {
  SNAPSHOTS_KEY,
  upcomingWords,
  useClosableMonth,
  useSnapshots,
} from './application/use-snapshots';
export { useCloseMonth } from './application/use-close-month';
export { useRetake } from './application/use-retake';
export { useMonthResults } from './application/use-month-results';
export { useSavingsHistory } from './application/use-savings-history';
export type { SavedMonth } from './application/use-savings-history';
export { useMonthSavings } from './application/use-month-savings';
export { useCapitalHistory } from './application/use-capital-history';
export type { CapitalMonth } from './application/capital-history';
export { capitalTint, useCapitalRelief } from './ui/use-capital-relief';
export type { MonthSaving } from './application/use-month-savings';
export { useClosePreview } from './application/use-close-preview';
export type { Unpriced } from './application/unpriced';
