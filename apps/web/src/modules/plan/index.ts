import { defineAsyncComponent } from 'vue';
import { routeComponent, routeForm } from '@/shared/layout/route-fallback';

/** Public API of the plan module: one screen that hosts the income, expenses and budgets segments. */
export const PlanPage = routeComponent(() => import('./ui/PlanPage.vue'));
/** What was recorded under one Budget, and what was recorded under none. */
export const BudgetPage = routeComponent(() => import('./ui/BudgetPage.vue'));
export const LooseSpendsPage = routeComponent(() => import('./ui/LooseSpendsPage.vue'));
export const SpendFormPage = routeForm(() => import('./ui/SpendFormPage.vue'));
/** The "+" sheet: the four forms behind one segment. Composed here, where the modules already meet. */
export { default as OperationSheet } from './ui/OperationSheet.vue';

export const SpendSheet = defineAsyncComponent(() => import('./ui/SpendSheet.vue'));
export const RefusedSpend = defineAsyncComponent(() => import('./ui/RefusedSpend.vue'));
