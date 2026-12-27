import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { computed, defineComponent, h, ref, type Component, type Ref } from 'vue';
import { useRoute, type Router } from 'vue-router';
import { halfWrite } from '@magermoney/ui/test/half-written';
import { leaks } from '@magermoney/ui/test/leaks';
import ru from '../src/locales/ru.json';
import AccountFormPage from '../src/modules/accounts/ui/AccountFormPage.vue';
import AssetFormPage from '../src/modules/assets/ui/AssetFormPage.vue';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import GoalFormPage from '../src/modules/goals/ui/GoalFormPage.vue';
import IncomeSourceFormPage from '../src/modules/income/ui/IncomeSourceFormPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { PRIVACY_KEY } from '../src/shared/privacy';
import RevealPrompt from '../src/shared/privacy/RevealPrompt.vue';
import { amountsSwitch, stillClock, wholePage } from './fixtures/hidden-amounts.js';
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
/** What the server says to a write; without it a write is accepted at once. */
let answer: (() => Promise<Response>) | undefined;
let mounted: VueWrapper | undefined;
async function open([path, list, screen, row]: (typeof FORMS)[number], at = path): Promise<Router> {
  resetDisplayCurrency();
  masked = ref(false);
  writes = [];
  const Root = defineComponent(() => {
    const route = useRoute();
    /* As in the app: the form is there for as long as the address is its own. */
    const here = () => (route.path === at ? [h(screen)] : []);
    return () => h('div', [h(RevealPrompt), h('main', here()), h('a', { id: 'tab' }, 'Plan')]);
  });
  const base = apiOf((asked) => (asked.split('?')[0] === list ? json([row]) : undefined));
  const { wrapper, router } = await mountAt(
    Root,
    at,
    async (asked, init) => {
      if (!init?.method || init.method === 'GET') return base(asked, init);
      writes.push(asked);
      return answer ? answer() : json({ ...row, ...JSON.parse(String(init.body)) });
    },
    {
      global: {
        provide: {
          [PRIVACY_KEY as symbol]: {
            masked,
            closed: ref(false),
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
  answer = undefined;
  mounted?.unmount();
  mounted = undefined;
  amountsSwitch();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe.each(FORMS)('a started form: %s', (...form) => {
  const [, , , , secret, name] = form;

  it('asks before it is left in the same words whatever hidden amount was typed', async () => {
    stillClock();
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

describe('the way out of a started form', () => {
  const at = (router: Router) => router.currentRoute.value.path;
  /** «Планы», «Цели», the form: the places the person came through. */
  async function started() {
    const router = await open(GOAL);
    for (const path of ['/plan', '/goals', GOAL[0]]) await router.push(path);
    await settle();
    await control('goal-name').setValue('Моё');
    return router;
  }
  const answerWith = async (id: 'form-leave' | 'form-stay') => {
    await get(id).trigger('click');
    await settle();
  };

  it('leads where the person was going, whatever was asked before it', async () => {
    const router = await started();
    await hide();
    await body().get('form').trigger('submit');
    await settle();
    expect(has('reveal-amounts')).toBe(true);
    router.back();
    await settle();
    expect(has('reveal-amounts')).toBe(false);

    void router.push('/accounts');
    await settle();
    await answerWith('form-leave');
    expect(at(router)).toBe('/accounts');
  });

  it('goes back as many steps as were asked for', async () => {
    const router = await started();
    router.go(-2);
    await settle();
    await answerWith('form-leave');
    expect(at(router)).toBe('/plan');
    router.forward();
    await settle();
    expect(at(router)).toBe('/goals');
  });

  it('is not back over the question: that puts the question away', async () => {
    const router = await started();
    router.back();
    await settle();
    expect(has('form-leave')).toBe(true);
    router.back();
    await settle();
    expect(has('form-leave')).toBe(false);
    expect(at(router)).toBe(GOAL[0]);
    expect((control('goal-name').element as HTMLInputElement).value).toBe('Моё');
  });

  it('does not come back into the form by the way back', async () => {
    const router = await started();
    void router.push('/accounts');
    await settle();
    await answerWith('form-leave');
    router.back();
    await settle();
    expect(at(router)).toBe('/goals');
  });

  describe('while it is being saved', () => {
    let settleWrite!: (r: Response) => void;
    async function saving() {
      const router = await started();
      answer = () => new Promise((resolve) => (settleWrite = resolve));
      await body().get('form').trigger('submit');
      await settle();
      expect(writes).toHaveLength(1);
      return router;
    }
    const saved = () => json({ ...GOAL[3], name: 'Моё' });
    const question = () => get('form-leave').element.closest('[role="alertdialog"]')!.textContent;

    it('does not say that what was typed is lost', async () => {
      const router = await saving();
      void router.push('/accounts');
      await settle();
      expect(question()).toContain(ru.form.leaveSendingBody);
      expect(question()).not.toContain(ru.form.leaveBody);
      settleWrite(json({ error: { code: 'internal', message: '' } }, 500));
      await settle();
      expect(question()).toContain(ru.form.leaveBody);
      expect(question()).not.toContain(ru.form.leaveSendingBody);
    });

    it('does not bring the person back once it is saved', async () => {
      const router = await saving();
      void router.push('/accounts');
      await settle();
      await answerWith('form-leave');
      expect(at(router)).toBe('/accounts');
      settleWrite(saved());
      await settle();
      expect(at(router)).toBe('/accounts');
    });

    it('does not turn the person around while the next screen is loading', async () => {
      const router = await saving();
      let arrive!: () => void;
      router.addRoute({
        path: '/slow',
        component: { template: '<i />' },
        beforeEnter: () => new Promise((resolve) => (arrive = () => resolve())),
      });
      void router.push('/slow');
      await settle();
      await answerWith('form-leave');
      settleWrite(saved());
      await settle();
      arrive();
      await settle();
      expect(at(router)).toBe('/slow');
    });

    it('goes on by itself if it is saved before the question is answered', async () => {
      const router = await saving();
      void router.push('/accounts');
      await settle();
      settleWrite(saved());
      await settle();
      expect(has('form-leave')).toBe(false);
      expect(at(router)).toBe(`/goals/${ID}`);
    });

    it('goes on by itself when the way out was refused and the person stayed', async () => {
      const router = await saving();
      let refuse!: () => void;
      router.addRoute({
        path: '/closed',
        component: { template: '<i />' },
        beforeEnter: () => new Promise((resolve) => (refuse = () => resolve(false))),
      });
      void router.push('/closed');
      await settle();
      await answerWith('form-leave');
      refuse();
      await settle();
      expect(at(router)).toBe(GOAL[0]);
      settleWrite(saved());
      await settle();
      expect(at(router)).toBe(`/goals/${ID}`);
    });
  });
});

/* What cannot be read never reaches the form's values, and is written by the person all the same. */
describe('a form holding only what cannot be read', () => {
  const asks = async (router: Router) => {
    void router.push('/settings');
    await settle();
    return has('form-leave');
  };
  const AMOUNTS = FORMS.filter(([, list]) => list !== '/accounts').map(
    ([path, list, screen, row, secret, name]) => ({
      what: secret,
      form: [path, list, screen, row, secret, name] as (typeof FORMS)[number],
      at: list === '/budgets' ? path : path.replace(`${ID}/edit`, 'new'),
      id: secret,
    }),
  );
  it.each([
    ...AMOUNTS,
    { what: 'form-opening', form: FORMS[0]!, at: '/accounts/new', id: 'form-opening' },
  ])('asks over an amount that is no amount: $what', async ({ form, at, id }) => {
    const router = await open(form, at);
    await control(id).setValue('abc');
    expect(await asks(router)).toBe(true);
  });

  it.each([
    ['goal-date', GOAL, '/goals/new'],
    ['asset-acquired', FORMS[5]!, '/assets/new'],
    ['source-active-to', FORMS[1]!, '/plan/income/new'],
    ['expense-active-to', FORMS[2]!, '/plan/expenses/new'],
    ['budget-active-to', FORMS[3]!, FORMS[3]![0]],
    ['budget-active-to', FORMS[3]!, '/plan/budgets/new'],
  ] as const)('asks over a date half written: $0 at $2', async (id, form, at) => {
    const router = await open(form as (typeof FORMS)[number], at);
    /* Without a word from the browser: that is how a date with no year is typed. */
    halfWrite(control(id).element);
    expect(await asks(router)).toBe(true);
  });
});

it('gives way to signing in when the session ended under its question', async () => {
  const router = await open(GOAL);
  await control('goal-name').setValue('Моё');
  void router.push('/settings');
  await settle();
  expect(has('form-leave')).toBe(true);
  router.beforeEach((to) => (to.path === '/public' ? true : '/public'));
  await get('form-leave').trigger('click');
  await settle();
  expect(router.currentRoute.value.path).toBe('/public');
  expect(body().find('[role="alertdialog"]').exists()).toBe(false);
});
