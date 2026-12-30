import { DashboardPage } from '@/modules/dashboard';
import { createWebHistory, type Router, type RouteRecordRaw } from 'vue-router';
import { pageReloader } from '@/shared/layout/reload';
import { isChunkLoadError } from '@/shared/layout/route-fallback';
import { createSteadyRouter } from '@/shared/layout/steady-router';

/**
 * Pages are reached through each module's public API, so a route never points
 * inside a module. Everything is private unless `meta.public` says otherwise —
 * the guard defaults to closed, so a new screen cannot leak by omission.
 *
 * A static segment (`/accounts/new`) is declared before the `:id` that would
 * otherwise match it.
 *
 * Every screen carries `meta.title`, the message key of its name, for the tab
 * when the screen gives the bar nothing more precise: the home screen, the
 * sheets a link opens, sign-in, a screen whose name is still loading.
 */
export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    component: DashboardPage,
    meta: { title: 'dashboard.title', wide: true },
  },
  {
    path: '/accounts',
    name: 'accounts',
    component: () => import('@/modules/accounts').then((m) => m.AccountsScreen),
    meta: { displayCurrency: true, title: 'accounts.title', wide: true },
  },
  {
    path: '/accounts/new',
    name: 'account-new',
    component: () => import('@/modules/accounts').then((m) => m.AccountFormPage),
    meta: { title: 'accounts.form.createTitle' },
  },
  {
    path: '/accounts/:id',
    name: 'account',
    component: () => import('@/modules/accounts').then((m) => m.AccountsScreen),
    meta: { displayCurrency: true, title: 'accounts.detailTitle', wide: true },
  },
  {
    path: '/accounts/:id/edit',
    name: 'account-edit',
    component: () => import('@/modules/accounts').then((m) => m.AccountFormPage),
    meta: { title: 'accounts.form.editTitle' },
  },
  {
    path: '/transfers',
    name: 'transfers',
    component: () => import('@/modules/transfers').then((m) => m.TransfersPage),
    meta: { displayCurrency: true, title: 'transfers.title' },
  },
  {
    path: '/plan',
    name: 'plan',
    component: () => import('@/modules/plan').then((m) => m.PlanPage),
    meta: { displayCurrency: true, title: 'plan.title', wide: true },
  },
  {
    path: '/plan/income/new',
    name: 'income-source-new',
    component: () => import('@/modules/income').then((m) => m.IncomeSourceFormPage),
    meta: { title: 'income.form.createTitle' },
  },
  {
    path: '/plan/income/:id',
    name: 'income-source',
    component: () => import('@/modules/income').then((m) => m.IncomeSourcePage),
    meta: { displayCurrency: true, title: 'income.detailTitle' },
  },
  {
    path: '/plan/income/:id/edit',
    name: 'income-source-edit',
    component: () => import('@/modules/income').then((m) => m.IncomeSourceFormPage),
    meta: { title: 'income.form.editTitle' },
  },
  {
    path: '/plan/expenses/new',
    name: 'expense-new',
    component: () => import('@/modules/expenses').then((m) => m.ExpenseFormPage),
    meta: { title: 'expenses.form.createTitle' },
  },
  {
    path: '/plan/expenses/:id/edit',
    name: 'expense-edit',
    component: () => import('@/modules/expenses').then((m) => m.ExpenseFormPage),
    meta: { title: 'expenses.form.editTitle' },
  },
  {
    path: '/plan/budgets/new',
    name: 'budget-new',
    component: () => import('@/modules/budgets').then((m) => m.BudgetFormPage),
    meta: { title: 'budgets.form.createTitle' },
  },
  {
    path: '/plan/budgets/none',
    name: 'spends-without-budget',
    component: () => import('@/modules/plan').then((m) => m.LooseSpendsPage),
    meta: { title: 'budgets.title' },
  },
  {
    path: '/plan/budgets/:id',
    name: 'budget',
    component: () => import('@/modules/plan').then((m) => m.BudgetPage),
    meta: { title: 'budgets.detailTitle' },
  },
  {
    path: '/plan/budgets/:id/edit',
    name: 'budget-edit',
    component: () => import('@/modules/budgets').then((m) => m.BudgetFormPage),
    meta: { title: 'budgets.form.editTitle' },
  },
  {
    path: '/plan/spends/:id/edit',
    name: 'spend-edit',
    component: () => import('@/modules/plan').then((m) => m.SpendFormPage),
    meta: { title: 'write.kind.spend' },
  },
  {
    path: '/goals',
    name: 'savings',
    component: () => import('@/modules/savings').then((m) => m.SavingsPage),
    meta: { displayCurrency: true, title: 'savings.title', wide: true },
  },
  {
    path: '/close',
    name: 'close-month',
    component: () => import('@/modules/savings').then((m) => m.CloseMonthPage),
    meta: { displayCurrency: true, title: 'close.screenTitle' },
  },
  {
    path: '/results/income',
    name: 'income-history',
    component: () => import('@/modules/savings').then((m) => m.IncomeHistoryPage),
    meta: { displayCurrency: true, title: 'results.income.title', wide: true },
  },
  {
    path: '/results/:month',
    name: 'month-result',
    component: () => import('@/modules/savings').then((m) => m.MonthResultPage),
    meta: { displayCurrency: true, title: 'results.screenTitle', wide: true },
  },
  {
    path: '/goals/new',
    name: 'goal-new',
    component: () => import('@/modules/goals').then((m) => m.GoalFormPage),
    meta: { title: 'goals.form.newTitle' },
  },
  {
    path: '/goals/:id',
    name: 'goal',
    component: () => import('@/modules/goals').then((m) => m.GoalPage),
    meta: { displayCurrency: true, title: 'goals.detailTitle' },
  },
  {
    path: '/goals/:id/edit',
    name: 'goal-edit',
    component: () => import('@/modules/goals').then((m) => m.GoalFormPage),
    meta: { title: 'goals.form.editTitle' },
  },
  {
    path: '/assets/new',
    name: 'asset-new',
    component: () => import('@/modules/assets').then((m) => m.AssetFormPage),
    meta: { title: 'assets.form.newTitle' },
  },
  {
    path: '/assets/:id',
    name: 'asset',
    component: () => import('@/modules/assets').then((m) => m.AssetPage),
    meta: { displayCurrency: true, title: 'assets.detailTitle' },
  },
  {
    path: '/assets/:id/edit',
    name: 'asset-edit',
    component: () => import('@/modules/assets').then((m) => m.AssetFormPage),
    meta: { title: 'assets.form.editTitle' },
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('@/modules/profile').then((m) => m.SettingsPage),
    meta: { title: 'settings.title', wide: true },
  },
  {
    path: '/settings/currencies',
    name: 'currencies',
    component: () => import('@/modules/currencies').then((m) => m.CurrenciesPage),
    meta: { title: 'currencies.title' },
  },
  {
    path: '/settings/rates',
    name: 'rates',
    component: () => import('@/modules/rates').then((m) => m.RatesPage),
    meta: { displayCurrency: true, title: 'rates.title' },
  },
  {
    path: '/settings/notifications',
    name: 'notifications',
    component: () => import('@/modules/notifications').then((m) => m.NotificationsPage),
    meta: { title: 'settings.notifications' },
  },
  {
    path: '/settings/lock',
    name: 'device-lock',
    component: () => import('@/modules/device-lock').then((m) => m.DeviceLockPage),
    meta: { title: 'lockSettings.title' },
  },
  // Rates had a tab of its own in phase 2; bookmarks and the installed PWA's history still point here.
  { path: '/rates', redirect: '/settings/rates' },
  {
    path: '/start/:step?',
    name: 'first-run',
    component: () => import('@/modules/onboarding').then((m) => m.FirstRunPage),
    meta: { title: 'firstRun.title', quickAdd: false },
  },
  /* The module's own form, inside the question it answers. */
  {
    path: '/start/:step/new',
    name: 'first-run-new',
    component: () => import('@/modules/onboarding').then((m) => m.FirstRunPage),
    meta: { title: 'firstRun.title', quickAdd: false },
  },
  {
    path: '/start/:step/:id/edit',
    name: 'first-run-edit',
    component: () => import('@/modules/onboarding').then((m) => m.FirstRunPage),
    meta: { title: 'firstRun.title', quickAdd: false },
  },
  {
    path: '/sign-in',
    name: 'sign-in',
    component: () => import('@/modules/auth').then((m) => m.SignInPage),
    meta: { public: true, title: 'auth.signIn.title' },
  },
  {
    path: '/auth/callback',
    name: 'auth-callback',
    component: () => import('@/modules/auth').then((m) => m.AuthCallbackPage),
    meta: { public: true, title: 'auth.signIn.title' },
  },
];

export const router = createSteadyRouter({
  history: createWebHistory(),
  routes,
  /*
   * A screen opens at its top, or at the part of it a link is about, which
   * brings itself into view, and one gone back to opens where it was left. A
   * change of the query alone is the same screen: a tab, a filter or a step
   * decides for itself.
   */
  scrollBehavior: (to, from, saved) =>
    saved ??
    (to.path === from.path || (to.hash && document.querySelector(to.hash)) ? false : { top: 0 }),
});

/** The path a full page load was already spent on, kept across that load. */
export const RELOAD_MARKER = 'mm:chunk-reload';

/**
 * Records that this path is about to cost a full page load, and answers whether
 * it is the first one. A stale precache or an asset that is simply gone would
 * otherwise fail again after the reload and reload again, forever, showing
 * nothing — so the marker has to outlive the reload, which is what
 * `sessionStorage` is for. If it refuses to store anything there is no way to
 * bound the loop at all, and the error screen beats an endless white one.
 */
function claimReload(path: string): boolean {
  try {
    if (sessionStorage.getItem(RELOAD_MARKER) === path) return false;
    sessionStorage.setItem(RELOAD_MARKER, path);
    return true;
  } catch {
    return false;
  }
}

function releaseReload(): void {
  try {
    sessionStorage.removeItem(RELOAD_MARKER);
  } catch {
    /* Nothing was stored, so nothing has to be cleared. */
  }
}

/**
 * A module barrel that fails to load takes the navigation down with it, before
 * any screen exists to show a fallback. After a deploy that means the file is
 * gone, and the only cure is the new `index.html`: go to the target with a full
 * page load instead of leaving the person on a dead link — but once only. The
 * second failure is allowed to surface, so `RouteError` renders and the person
 * gets a sentence and a button instead of a reload loop.
 *
 * A page being left is not that case: Safari cancels the imports still on their
 * way and reports each as a file that failed, and a full page load from here
 * would take the person back from the address they have just opened.
 *
 * Exported so a test can install it on a router of its own: there is no public
 * way to make the app's router fail on demand.
 */
export function installChunkReload(target: Router): void {
  let leaving = false;
  window.addEventListener('beforeunload', () => {
    leaving = true;
    // Still running a second later means the page stayed, a download for one.
    setTimeout(() => (leaving = false), 1_000);
  });
  target.onError((error, to) => {
    if (leaving || !isChunkLoadError(error)) return;
    if (claimReload(to.fullPath)) pageReloader.assign(to.fullPath);
  });
  // Arriving anywhere means the chunks are being served again.
  target.afterEach(releaseReload);
}

installChunkReload(router);
