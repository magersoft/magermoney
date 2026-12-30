import { routeComponent } from '@/shared/layout/route-fallback';

/**
 * Public API of the savings module. It owns no data: the screen composes the
 * goals and assets modules through their barrels, exactly as the Plan screen
 * composes income, expenses and budgets. The month close and a closed month
 * live here too: they compose the snapshots data with the accounts' balance
 * sheet, which a data module may not do.
 */
export const SavingsPage = routeComponent(() => import('./ui/SavingsPage.vue'));
export const CloseMonthPage = routeComponent(() => import('./ui/CloseMonthPage.vue'));
export const MonthResultPage = routeComponent(() => import('./ui/MonthResultPage.vue'));
export const IncomeHistoryPage = routeComponent(() => import('./ui/IncomeHistoryPage.vue'));
