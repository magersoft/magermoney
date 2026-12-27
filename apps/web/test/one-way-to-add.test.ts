import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Component } from 'vue';
import { flushPromises, type VueWrapper } from '@vue/test-utils';
import PlanPage from '../src/modules/plan/ui/PlanPage.vue';
import SavingsPage from '../src/modules/savings/ui/SavingsPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { sourceDto } from './fixtures/income.js';
import { apiOf, json, mountAt } from './fixtures/income-mount.js';
import { novemberClosed } from './fixtures/snapshots.js';

/**
 * P-5: one way to add on the open screen. Filled, it is the bar's «Добавить»;
 * with nothing there yet it is the button in the middle, and the bar has none.
 * The "+" of the navigation records what happened and is not one of them.
 */
const uuid = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const period = { activeFrom: '2020-01-01', activeTo: null };
const FILLED: Record<string, unknown[]> = {
  '/income-sources': [
    { ...sourceDto, currency: 'EUR', grossAmount: '2700', taxRate: '0', commissionRate: '0' },
  ],
  '/expense-categories': [{ id: uuid(1), name: 'Home', icon: null, sortOrder: 0 }],
  '/expenses': [
    {
      id: uuid(2),
      categoryId: uuid(1),
      name: 'Rent',
      amount: '950',
      currency: 'EUR',
      period: 'monthly',
      billingDay: 1,
      billingMonth: null,
      isEssential: true,
      ...period,
    },
  ],
  '/budgets': [
    { id: uuid(3), name: 'Food', icon: null, monthlyLimit: '400', currency: 'EUR', ...period },
  ],
  '/goals': [
    {
      id: uuid(4),
      name: 'Flat',
      icon: null,
      color: null,
      targetAmount: '6000',
      currency: 'EUR',
      targetDate: null,
      achievedAt: null,
      archivedAt: null,
      sortOrder: 0,
    },
  ],
  '/assets': [
    {
      id: uuid(5),
      name: 'Bike',
      icon: null,
      color: null,
      currency: 'EUR',
      countsInTotal: true,
      acquiredOn: '2024-03-02',
      purchasePrice: '900',
      archivedAt: null,
      value: '700',
      valuedOn: '2026-09-01',
    },
  ],
};

const TABS: [string, Component, string, string, string][] = [
  ['income', PlanPage, '/plan', '/income-sources', 'Добавить источник дохода'],
  ['expenses', PlanPage, '/plan?tab=expenses', '/expenses', 'Добавить расход'],
  ['budgets', PlanPage, '/plan?tab=budgets', '/budgets', 'Добавить бюджет'],
  ['goals', SavingsPage, '/goals', '/goals', 'Добавить цель'],
  ['assets', SavingsPage, '/goals?tab=assets', '/assets', 'Добавить актив'],
];

let w: VueWrapper | undefined;
const open = async (screen: Component, at: string, data: Record<string, unknown[]>) => {
  resetDisplayCurrency();
  const api = apiOf((path) => {
    const body = data[path.split('?')[0]!];
    return body ? json(body) : undefined;
  });
  w = (await mountAt(screen, at, api, {}, true)).wrapper;
  await flushPromises();
};
const bar = () =>
  [...document.querySelectorAll('header button')].filter((b) =>
    /-add$/.test(b.getAttribute('data-testid') ?? ''),
  );
/** Whatever leads to a form of something new, on the screen itself. */
const inside = () => [...document.querySelectorAll('main a[href$="/new"]')];

const norm = (id: string) =>
  document.querySelector(`[data-testid="${id}"]`)?.textContent?.replace(/\s+/g, ' ').trim();

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-27T09:00:00') }));
afterEach(() => {
  w?.unmount();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('one way to add on the open screen', () => {
  it.each(TABS)('%s: filled, it is in the bar', async (_, screen, at, _list, name) => {
    await open(screen, at, FILLED);
    expect(bar().map((b) => b.getAttribute('aria-label'))).toEqual([name]);
    expect(inside()).toEqual([]);
  });

  it.each(TABS)('%s: empty, it is in the middle', async (_, screen, at, list) => {
    await open(screen, at, { ...FILLED, [list]: [] });
    expect(bar()).toEqual([]);
    expect(inside()).toHaveLength(1);
  });

  it('follows the tab from an empty list to a filled one and back', async () => {
    await open(PlanPage, '/plan?tab=expenses', { ...FILLED, '/budgets': [] });
    const seen = async (tab: string) => {
      document.querySelector<HTMLElement>(`[data-value="${tab}"]`)!.click();
      await flushPromises();
      return [bar()[0]?.getAttribute('aria-label') ?? null, inside().length];
    };
    expect(await seen('budgets')).toEqual([null, 1]);
    expect(await seen('income')).toEqual(['Добавить источник дохода', 0]);
    expect(await seen('budgets')).toEqual([null, 1]);
    expect(await seen('expenses')).toEqual(['Добавить расход', 0]);
  });

  it('is none in the bar on Итоги, whatever was open before', async () => {
    await open(SavingsPage, '/goals', FILLED);
    expect(bar()).toHaveLength(1);
    document.querySelector<HTMLElement>('[data-value="results"]')!.click();
    await flushPromises();
    expect(bar()).toEqual([]);
  });

  it('keeps the bar’s when everything there has ended', async () => {
    const ended = (FILLED['/expenses'] as object[]).map((e) => ({ ...e, activeTo: '2021-01-01' }));
    await open(PlanPage, '/plan?tab=expenses', { ...FILLED, '/expenses': ended });
    expect([bar().length, inside().length]).toEqual([1, 0]);
    expect(norm('expenses-empty-month')).toBe('В этом месяце ничего не списывается.');
  });
});

describe('what the plan leaves', () => {
  it('is one figure on all three ledgers: the income less the expenses and the limits', async () => {
    const said: (string | undefined)[] = [];
    for (const at of ['/plan', '/plan?tab=expenses', '/plan?tab=budgets']) {
      await open(PlanPage, at, FILLED);
      said.push(norm('plan-remainder-rule'));
      w!.unmount();
      document.body.innerHTML = '';
    }
    w = undefined;
    expect(new Set(said).size).toBe(1);
    expect(said[0]).toContain('остаётся после трат');
    expect(said[0]!.replace(/\s/g, '')).toContain('1350,00');
  });

  it('is no figure without an income, only what to do about it', async () => {
    await open(PlanPage, '/plan?tab=expenses', { ...FILLED, '/income-sources': [] });
    expect(norm('plan-remainder-rule')).toBe('Добавьте источник дохода, чтобы видеть остаток');
  });

  it('says how long it has been since the last close once that is more than a month', async () => {
    const closed = (takenOn: string) => ({
      ...FILLED,
      '/snapshots': [{ ...novemberClosed, takenOn }],
    });
    await open(PlanPage, '/plan?tab=expenses', closed('2026-11-13'));
    expect(norm('plan-remainder-long')).toBe('План на месяц, а с закрытия уже 44 дня');
    w!.unmount();
    document.body.innerHTML = '';
    await open(PlanPage, '/plan?tab=expenses', closed('2026-11-22'));
    expect(norm('plan-remainder-rule')).toBeTruthy();
    expect(norm('plan-remainder-long')).toBeUndefined();
  });
});
