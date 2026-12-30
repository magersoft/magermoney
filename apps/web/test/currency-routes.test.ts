import { expect, it } from 'vitest';
import { router } from '../src/app/router';

it('requires a decision about display conversion on every new screen', () => {
  const named = router.getRoutes().filter((r) => !r.redirect);
  const names = (switchable: boolean) =>
    named
      .filter((r) => !!r.meta?.displayCurrency === switchable)
      .map((r) => r.name)
      .sort();
  expect(names(true)).toEqual(
    [
      'accounts',
      'account',
      'transfers',
      'plan',
      'income-source',
      'income-history',
      'savings',
      'goal',
      'asset',
      'close-month',
      'month-result',
      'rates',
    ].sort(),
  );
  expect(names(false)).toEqual(
    [
      'home',
      'account-new',
      'account-edit',
      'income-source-new',
      'income-source-edit',
      'expense-new',
      'expense-edit',
      'budget-new',
      'budget-edit',
      'budget',
      'spends-without-budget',
      'spend-edit',
      'goal-new',
      'goal-edit',
      'asset-new',
      'asset-edit',
      'settings',
      'currencies',
      'notifications',
      'device-lock',
      'first-run',
      'first-run-new',
      'first-run-edit',
      'sign-in',
      'auth-callback',
    ].sort(),
  );
});
