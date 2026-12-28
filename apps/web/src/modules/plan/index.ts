import { routeComponent } from '@/shared/layout/route-fallback';

/** Public API of the plan module: one screen that hosts the income, expenses and budgets segments. */
export const loadPlanPage = () => import('./ui/PlanPage.vue');
export const PlanPage = routeComponent(loadPlanPage);
/** The "+" sheet: the three forms behind one segment. Composed here, where the three modules already meet. */
export { default as OperationSheet } from './ui/OperationSheet.vue';
