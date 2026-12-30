import { routeComponent } from '@/shared/layout/route-fallback';

/** Public API of the dashboard module. It owns no data: a read model over the other modules. */
export { useDashboard } from './application/use-dashboard';
export {
  buildDashboard,
  type DashboardModel,
  type DashboardInput,
} from './application/build-dashboard';
export const DashboardPage = routeComponent(() => import('./ui/DashboardPage.vue'));
/** What has gone from the accounts, for the Budgets tab: the same number as on Home. */
export { default as GoneFromAccounts } from './ui/GoneFromAccounts.vue';
