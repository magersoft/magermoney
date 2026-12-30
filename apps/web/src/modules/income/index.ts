import { routeComponent, routeForm } from '@/shared/layout/route-fallback';

/** Public API of the income module: Income sources, their pay schedule, and the Inflows that actually arrived. */

export { toIncomeSource, toInflow } from './domain/mappers';
export {
  useIncomeSources,
  useIncomeSource,
  useNamedSources,
  INCOME_SOURCES_KEY,
} from './application/use-income-sources';
export {
  useCreateIncomeSource,
  useUpdateIncomeSource,
  useDeleteIncomeSource,
} from './application/use-income-source-mutations';
export { useInflows, INFLOWS_KEY, inflowsKey, type InflowParams } from './application/use-inflows';
export { useUnsavedInflow } from './application/use-unsaved-inflow';
export { useUpdateInflow, useDeleteInflow } from './application/use-inflow-mutations';
export { CREATE_INFLOW_KEY, registerIncomeMutations, type CreateInflowVars } from './offline';
export { useCreateInflow } from './application/use-inflow-mutations';

export { default as PaydayActions } from './ui/PaydayActions.vue';
export { usePaydayMark } from './application/payday';
export { payDaysLabel } from './domain/labels';
export { default as IncomeSegment } from './ui/IncomeSegment.vue';
export { default as InflowRow } from './ui/InflowRow.vue';
/** Money that arrived, as the sheet the "+" raises and the source's screen reuses. */
export { default as InflowSheet } from './ui/InflowSheet.vue';
/** Routed screens, async: the Plan screen imports this barrel statically for `IncomeSegment`. */
export const IncomeSourcePage = routeComponent(() => import('./ui/IncomeSourcePage.vue'));
export const IncomeSourceFormPage = routeForm(() => import('./ui/IncomeSourceFormPage.vue'));
export { useLegacyIncome, LEGACY_INCOME_KEY } from './application/use-legacy-income';
