import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { computed, defineComponent, h, ref, type Component, type Ref } from 'vue';
import type { Router } from 'vue-router';
import { leaks } from '@magermoney/ui/test/leaks';
import AccountFormPage from '../src/modules/accounts/ui/AccountFormPage.vue';
import AssetFormPage from '../src/modules/assets/ui/AssetFormPage.vue';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import GoalFormPage from '../src/modules/goals/ui/GoalFormPage.vue';
import IncomeSourceFormPage from '../src/modules/income/ui/IncomeSourceFormPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { PRIVACY_KEY } from '../src/shared/privacy';
import RevealPrompt from '../src/shared/privacy/RevealPrompt.vue';
import { amountsSwitch, wholePage } from './fixtures/hidden-amounts.js';
import { sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';

/**
 * Two questions can be asked over a started form: «leave without saving?» and
 * «show amounts?». They never stand over each other, neither says what was
 * typed, and either gives the person back the place they were in.
 */
const ID = '11111111-1111-4111-8111-111111111111';
const thing = { id: ID, name: 'Thing', currency: 'USD', icon: null, color: null, archivedAt: null };
const period = { activeFrom: '2026-01-01', activeTo: null };
const FORMS: [
  path: string,
  list: string,
  screen: Component,
  row: object,
  /** What is hidden and can be changed, by its test id. */
  secret: string,
  name: string,
][] = [
  [`/accounts/${ID}/edit`, '/accounts', AccountFormPage, acc(ID, 'USD'), 'form-note', 'form-name'],
  [
    `/plan/income/${ID}/edit`,
    '/income-sources',
    IncomeSourceFormPage,
    { ...sourceDto, id: ID },
    'source-gross',
    'source-name',
  ],
  [
    `/plan/expenses/${ID}/edit`,
    '/expenses',
    ExpenseFormPage,
    {
      ...period,
      id: ID,
      categoryId: '22222222-2222-4222-8222-222222222222',
      name: 'Rent',
      amount: '14',
      currency: 'USD',
      period: 'monthly',
      billingDay: null,
      billingMonth: null,
      isEssential: false,
    },
    'expense-amount',
    'expense-name',
  ],
  [
    `/plan/budgets/${ID}/edit`,
    '/budgets',
    BudgetFormPage,
    { ...period, id: ID, name: 'Food', icon: null, monthlyLimit: '14', currency: 'USD' },
    'budget-limit',
    'budget-name',
  ],
  [
    `/goals/${ID}/edit`,
    '/goals',
    GoalFormPage,
    { ...thing, targetAmount: '14', targetDate: null, achievedAt: null, sortOrder: 0 },
    'goal-target',
    'goal-name',
  ],
  [
    `/assets/${ID}/edit`,
    '/assets',
    AssetFormPage,
    {
      ...thing,
      countsInTotal: false,
      acquiredOn: null,
      purchasePrice: '14',
      value: '14',
      valuedOn: '2026-01-01',
    },
    'asset-price',
    'asset-name',
  ],
];
const GOAL = FORMS[4]!;

const body = () => new DOMWrapper(document.body);
const get = (id: string) => body().get(`[data-testid="${id}"]`);
const has = (id: string) => body().find(`[data-testid="${id}"]`).exists();
const control = (id: string) => get(id).get('input, textarea');
const focused = () => document.activeElement;
/** A closing dialog hands the focus back a timer after it is gone. */
async function settle() {
  for (let i = 0; i < 4; i++) {
    await flushPromises();
    await new Promise((r) => setTimeout(r, 2));
  }
}

let masked: Ref<boolean>;
let writes: string[];
let mounted: VueWrapper | undefined;
async function open([path, list, screen, row]: (typeof FORMS)[number]): Promise<Router> {
  resetDisplayCurrency();
  masked = ref(false);
  writes = [];
  const Root = defineComponent(
    () => () => h('div', [h(RevealPrompt), h('main', [h(screen)]), h('a', { id: 'tab' }, 'Plan')]),
  );
  const { wrapper, router } = await mountAt(
    Root,
    path,
    apiOf((asked, init) => {
      if (init?.method && init.method !== 'GET') writes.push(asked);
      return asked.split('?')[0] === list ? json([row]) : undefined;
    }),
    {
      global: {
        provide: {
          [PRIVACY_KEY as symbol]: {
            masked,
            saved: computed(() => true),
            tabOnly: computed(() => false),
            enabled: ref(false),
            covered: ref(false),
            revealHere: () => (masked.value = false),
          },
        },
      },
    },
  );
  mounted = wrapper as VueWrapper;
  router.addRoute({ path: '/public', component: { template: '<i />' }, meta: { public: true } });
  await settle();
  return router;
}
async function hide() {
  masked.value = true;
  await settle();
}

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  amountsSwitch();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe.each(FORMS)('a started form: %s', (...form) => {
  const [, , , , secret, name] = form;

  it('asks before it is left in the same words whatever hidden amount was typed', async () => {
    const pages = new Set<string>();
    for (const amount of ['7654321', '98765432']) {
      const router = await open(form);
      await control(secret).setValue(amount);
      // The control: shown, what was typed is there to be found.
      expect(leaks(document, [amount])).not.toEqual([]);
      await hide();
      void router.push('/settings');
      await settle();
      expect(has('form-leave')).toBe(true);
      expect(leaks(document, [amount])).toEqual([]);
      pages.add(wholePage());
      mounted!.unmount();
      document.body.innerHTML = '';
    }
    expect(pages.size).toBe(1);
  });

  it('is where it was after «stay»: what was typed, and the place in it', async () => {
    const router = await open(form);
    await control(name).setValue('Моё');
    (control(name).element as HTMLElement).focus();
    await hide();
    void router.push('/settings');
    await settle();
    expect(focused()?.closest('[role="alertdialog"]')).not.toBeNull();
    await get('form-stay').trigger('click');
    await settle();
    expect((control(name).element as HTMLInputElement).value).toBe('Моё');
    expect(focused()).toBe(control(name).element);
  });
});

describe('the way back over the question to show amounts', () => {
  async function askedToShow() {
    const router = await open(GOAL);
    await router.push('/goals');
    await router.push(GOAL[0]);
    await settle();
    await control('goal-target').setValue('7654321');
    await hide();
    const hidden = get('goal-target').get('button').element as HTMLElement;
    hidden.focus();
    hidden.click();
    await settle();
    expect(has('reveal-amounts')).toBe(true);
    return router;
  }

  it('puts the question away and leaves the person in the form', async () => {
    const router = await askedToShow();
    router.back();
    await settle();
    expect(has('reveal-amounts')).toBe(false);
    expect(has('form-leave')).toBe(false);
    expect(router.currentRoute.value.path).toBe(GOAL[0]);
    expect(focused()).toBe(get('goal-target').get('button').element);

    // The next one is about the screen, and asks its own question.
    router.back();
    await settle();
    expect(has('form-leave')).toBe(true);
    expect(has('reveal-amounts')).toBe(false);
    await get('form-stay').trigger('click');
    await settle();
    masked.value = false;
    await settle();
    expect((control('goal-target').element as HTMLInputElement).value.replace(/\D/g, '')).toBe(
      '7654321',
    );
    expect(writes).toEqual([]);
  });

  it('does not keep anybody from signing in again', async () => {
    const router = await askedToShow();
    await router.push('/public');
    await settle();
    expect(router.currentRoute.value.path).toBe('/public');
    expect(body().find('[role="alertdialog"]').exists()).toBe(false);
  });
});

it('gives the focus back to a link that was pressed and not focused, as in Safari', async () => {
  const router = await open(GOAL);
  await control('goal-name').setValue('Моё');
  (focused() as HTMLElement).blur();
  const tab = document.querySelector<HTMLElement>('#tab')!;
  tab.setAttribute('href', '#');
  tab.addEventListener('click', (e) => {
    e.preventDefault();
    void router.push('/plan');
  });
  tab.click();
  await settle();
  expect(has('form-leave')).toBe(true);
  await get('form-stay').trigger('click');
  await settle();
  expect(focused()).toBe(tab);
});

it('goes to signing in over its own question, and takes it away', async () => {
  const router = await open(GOAL);
  await control('goal-name').setValue('Моё');
  void router.push('/settings');
  await settle();
  expect(has('form-leave')).toBe(true);
  await router.push('/public');
  await settle();
  expect(router.currentRoute.value.path).toBe('/public');
  expect(body().find('[role="alertdialog"]').exists()).toBe(false);
});
