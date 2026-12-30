import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { onlineManager, QueryClient } from '@tanstack/vue-query';
import type { Component } from 'vue';
import { AccountColorPicker, announce, CountrySelect, useToast } from '@magermoney/ui';
import { finishWriting, halfWrite } from '@magermoney/ui/test/half-written';
import ru from '../src/locales/ru.json';
import { defaultQueryOptions } from '../src/app/query.js';
import AccountFormPage from '../src/modules/accounts/ui/AccountFormPage.vue';
import AssetFormPage from '../src/modules/assets/ui/AssetFormPage.vue';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import GoalFormPage from '../src/modules/goals/ui/GoalFormPage.vue';
import IncomeSourceFormPage from '../src/modules/income/ui/IncomeSourceFormPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { lateAnswers } from '../src/shared/api/late-answers.js';
import { pickCurrency } from './fixtures/currency-picker.js';
import { amountsSwitch } from './fixtures/hidden-amounts.js';
import { sourceDto } from './fixtures/income.js';
import { acc, apiOf, cur, json, mountAt, profile } from './fixtures/income-mount.js';

/**
 * What every form of an entity keeps to, asked of all six at once: what is
 * typed is never written over or lost, a date with a part missing is never sent
 * as an empty one, and a save that does not go through says so in words.
 */

vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { ...actual, announce: vi.fn(actual.announce), useToast: () => ({ toast }) };
});

const ID = '11111111-1111-4111-8111-111111111111';
const CATEGORY = '22222222-2222-4222-8222-222222222222';
const thing = { id: ID, icon: null, color: null, archivedAt: null, currency: 'USD' };
const period = { activeFrom: '2026-01-01', activeTo: null };
const category = {
  id: CATEGORY,
  name: 'Жильё',
  icon: null,
  color: null,
  sortOrder: 0,
  archivedAt: null,
};

type Page = Pick<DOMWrapper<Element>, 'get' | 'find'>;
const page = (): Page => new DOMWrapper(document.body);
const field = (id: string) => page().get(`[data-testid="${id}"] input`);
const valueOf = (id: string) => (field(id).element as HTMLInputElement).value;
const type = (id: string, value: string) => field(id).setValue(value);

interface Form {
  thing: string;
  screen: Component;
  list: string;
  edit: string;
  row: { id: string; name: string };
  form: string;
  name: string;
  currency: string;
  amount: string;
  /** Every date on it, by its test id, and what an empty one is sent as. */
  dates: [testId: string, sentAs: string, whenEmpty: null | 'refused'][];
  /** Writes what a new one cannot do without. */
  fresh: { path: string; fill: () => Promise<unknown> };
}

const FORMS: Form[] = [
  {
    thing: 'an account',
    screen: AccountFormPage,
    list: '/accounts',
    edit: `/accounts/${ID}/edit`,
    row: acc(ID, 'USD', {
      kind: 'card',
      cardType: 'debit',
      cardExpires: '2028-02-29',
    }) as Form['row'],
    form: 'account-form',
    name: 'form-name',
    currency: 'form-currency',
    amount: 'form-opening',
    dates: [['form-card-expires', 'cardExpires', null]],
    fresh: {
      path: '/accounts/new',
      fill: async () => {
        await type('form-name', 'Моё');
        await type('form-bank', 'Банк');
        /* Its list of every country is opened in `AccountFormPage.test.ts`; here it costs more than the form. */
        mounted!.getComponent(CountrySelect).vm.$emit('update:modelValue', 'RU');
        await flushPromises();
      },
    },
  },
  {
    thing: 'an income source',
    screen: IncomeSourceFormPage,
    list: '/income-sources',
    edit: `/plan/income/${ID}/edit`,
    row: { ...sourceDto, id: ID, activeTo: '2027-02-28' } as Form['row'],
    form: 'source-form',
    name: 'source-name',
    currency: 'source-currency',
    amount: 'source-gross',
    dates: [
      ['source-active-from', 'activeFrom', 'refused'],
      ['source-active-to', 'activeTo', null],
    ],
    fresh: { path: '/plan/income/new', fill: () => type('source-name', 'Моё') },
  },
  {
    thing: 'an expense',
    screen: ExpenseFormPage,
    list: '/expenses',
    edit: `/plan/expenses/${ID}/edit`,
    row: {
      ...period,
      id: ID,
      categoryId: CATEGORY,
      name: 'Аренда',
      amount: '1400',
      currency: 'USD',
      period: 'monthly',
      billingDay: null,
      billingMonth: null,
      isEssential: false,
      activeTo: '2027-02-28',
    } as Form['row'],
    form: 'expense-form',
    name: 'expense-name',
    currency: 'expense-currency',
    amount: 'expense-amount',
    dates: [
      ['expense-active-from', 'activeFrom', 'refused'],
      ['expense-active-to', 'activeTo', null],
    ],
    fresh: {
      path: '/plan/expenses/new',
      fill: async () => {
        await type('expense-name', 'Моё');
        await type('expense-amount', '25');
        await type('expense-category', 'Жильё');
      },
    },
  },
  {
    thing: 'a budget',
    screen: BudgetFormPage,
    list: '/budgets',
    edit: `/plan/budgets/${ID}/edit`,
    row: {
      ...period,
      id: ID,
      name: 'Еда',
      icon: null,
      monthlyLimit: '1000',
      currency: 'USD',
      activeTo: '2027-02-28',
    } as Form['row'],
    form: 'budget-form',
    name: 'budget-name',
    currency: 'budget-currency',
    amount: 'budget-limit',
    dates: [
      ['budget-active-from', 'activeFrom', 'refused'],
      ['budget-active-to', 'activeTo', null],
    ],
    fresh: {
      path: '/plan/budgets/new',
      fill: async () => {
        await type('budget-name', 'Моё');
        await type('budget-limit', '25');
      },
    },
  },
  {
    thing: 'a goal',
    screen: GoalFormPage,
    list: '/goals',
    edit: `/goals/${ID}/edit`,
    row: {
      ...thing,
      name: 'Машина',
      targetAmount: '10000',
      targetDate: '2027-02-28',
      achievedAt: null,
      sortOrder: 0,
    } as Form['row'],
    form: 'goal-form',
    name: 'goal-name',
    currency: 'goal-currency',
    amount: 'goal-target',
    dates: [['goal-date', 'targetDate', null]],
    fresh: {
      path: '/goals/new',
      fill: async () => {
        await type('goal-name', 'Моё');
        await type('goal-target', '500');
      },
    },
  },
  {
    thing: 'an asset',
    screen: AssetFormPage,
    list: '/assets',
    edit: `/assets/${ID}/edit`,
    row: {
      ...thing,
      name: 'Часы',
      countsInTotal: false,
      acquiredOn: '2025-02-28',
      purchasePrice: null,
      value: null,
      valuedOn: null,
    } as Form['row'],
    form: 'asset-form',
    name: 'asset-name',
    currency: 'asset-currency',
    amount: 'asset-price',
    dates: [['asset-acquired', 'acquiredOn', null]],
    fresh: { path: '/assets/new', fill: () => type('asset-name', 'Моё') },
  },
];

const settle = async () => {
  for (let i = 0; i < 5; i++) await flushPromises();
};
const submit = async (form: Form) => {
  await page().get(`[data-testid="${form.form}"]`).trigger('submit');
  await settle();
};
const alert = () => page().find('[data-testid="form-words"] [role="alert"]');

interface Setup {
  /** What the server says to each write, in turn; then it accepts. */
  answers?: (() => Response)[];
  routes?: (path: string, init?: RequestInit) => Response | Promise<Response> | undefined;
  client?: QueryClient;
  /** Given by a test whose answers depend on what has been written so far. */
  writes?: Record<string, unknown>[];
}
let mounted: VueWrapper | undefined;
async function open(form: Form, at: string, setup: Setup = {}) {
  const { answers = [], routes, client, writes = [] } = setup;
  let row: object = form.row;
  const base = apiOf((path, init) => {
    if (init?.method && init.method !== 'GET') {
      const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
      writes.push(body);
      const answer = answers.shift();
      return answer ? answer() : json({ ...form.row, ...body, id: ID });
    }
    if (path.split('?')[0] === form.list) return json([row]);
    if (path.startsWith('/expense-categories')) return json([category]);
    return undefined;
  });
  const { wrapper, router } = await mountAt(
    form.screen,
    at,
    async (path, init) => (await routes?.(path, init)) ?? base(path, init),
    {},
    true,
    client,
  );
  mounted = wrapper;
  await settle();
  return { wrapper, router, writes, changeRecord: (over: object) => (row = { ...row, ...over }) };
}

beforeEach(() => resetDisplayCurrency());
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  onlineManager.setOnline(true);
  document.body.innerHTML = '';
});

describe.each(
  FORMS.flatMap((form) => form.dates.map(([id, key, empty]) => ({ form, id, key, empty }))),
)('the date $id half written', ({ form, id, key, empty }) => {
  it('stops the save and is marked, instead of being sent as no date', async () => {
    const { writes } = await open(form, form.edit);
    expect(valueOf(id)).not.toBe('');
    halfWrite(field(id).element, 'input');
    await submit(form);

    expect(writes).toEqual([]);
    expect(field(id).attributes('aria-invalid')).toBe('true');
    expect(page().get(`[data-testid="${id}"]`).text()).toContain(ru.form.dateUnfinished);
    expect(document.activeElement).toBe(field(id).element);
  });

  /* Then the form still holds the date it opened with, and would send that one. */
  it('stops the save even where the browser said nothing of the change', async () => {
    const { writes } = await open(form, form.edit);
    halfWrite(field(id).element);
    await submit(form);
    expect(writes).toEqual([]);
    expect(page().get(`[data-testid="${id}"]`).text()).toContain(ru.form.dateUnfinished);
  });

  it('is let off once it is finished', async () => {
    const { writes } = await open(form, form.edit);
    halfWrite(field(id).element, 'input');
    await submit(form);
    finishWriting(field(id).element, '2026-05-04');
    await settle();
    expect(field(id).attributes('aria-invalid')).toBeUndefined();
    await submit(form);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ [key]: '2026-05-04' });
  });

  it('is no date once it is emptied for good', async () => {
    const { writes } = await open(form, form.edit);
    halfWrite(field(id).element, 'input');
    await submit(form);
    finishWriting(field(id).element, '');
    await settle();
    await submit(form);
    if (empty === 'refused') {
      expect(writes).toEqual([]);
      expect(page().get(`[data-testid="${id}"]`).text()).toContain(ru.form.dateRequired);
    } else {
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatchObject({ [key]: null });
    }
  });
});

describe.each(FORMS)('a change to $thing', (form) => {
  const refused = () => json({ error: { code: 'internal', message: '' } }, 500);

  it('is still there after the server refuses it, and is what goes out again', async () => {
    const { writes, router } = await open(form, form.edit, { answers: [refused] });
    await type(form.name, 'Моё название');
    await submit(form);

    expect(writes).toHaveLength(1);
    expect(alert().text()).not.toBe('');
    expect(valueOf(form.name)).toBe('Моё название');
    expect(router.currentRoute.value.path).toBe(form.edit);

    await submit(form);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatchObject({ name: 'Моё название' });
    expect(router.currentRoute.value.path).not.toBe(form.edit);
  });

  it('is not written over by an answer that arrives while it is typed', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { changeRecord } = await open(form, form.edit, { client });
    await type(form.name, 'Моё название');
    changeRecord({ name: 'С другого устройства' });
    await client.invalidateQueries();
    await settle();
    expect(valueOf(form.name)).toBe('Моё название');
  });
});

describe.each(FORMS)('a new record: $thing', (form) => {
  it('says why the server refused it, keeps what was typed and sends it again', async () => {
    const { writes, router } = await open(form, form.fresh.path, {
      answers: [() => json({ error: { code: 'internal', message: '' } }, 500)],
    });
    await form.fresh.fill();
    await submit(form);
    expect(writes).toHaveLength(1);
    expect(alert().text()).not.toBe('');
    expect(valueOf(form.name)).toBe('Моё');
    expect(router.currentRoute.value.path).toBe(form.fresh.path);

    await submit(form);
    expect(writes[1]).toMatchObject({ name: 'Моё' });
    expect(router.currentRoute.value.path).not.toBe(form.fresh.path);
  });
});

describe('an expense whose categories are late', () => {
  const form = FORMS.find((f) => f.list === '/expenses')!;
  it('keeps the name being typed, and still gets its category', async () => {
    let arrive!: (r: Response) => void;
    const late = new Promise<Response>((resolve) => (arrive = resolve));
    await open(form, form.edit, {
      routes: (path) => (path.startsWith('/expense-categories') ? late : undefined),
    });
    await type(form.name, 'Моё название');
    arrive(json([category]));
    await settle();
    expect(valueOf(form.name)).toBe('Моё название');
    expect(valueOf('expense-category')).toBe('Жильё');
  });

  it('keeps a category typed before they came', async () => {
    let arrive!: (r: Response) => void;
    const late = new Promise<Response>((resolve) => (arrive = resolve));
    await open(form, form.edit, {
      routes: (path) => (path.startsWith('/expense-categories') ? late : undefined),
    });
    await type('expense-category', 'Дача');
    arrive(json([category]));
    await settle();
    expect(valueOf('expense-category')).toBe('Дача');
  });
});

describe('with no connection', () => {
  const button = () => page().get('[data-testid="form-submit"]');
  const why = () => page().get('[data-testid="form-offline"]');
  /** Everything but a change to an account, which waits on the device (ADR 0012). */
  const HELD = [
    ...FORMS.map((form) => ({ what: `new: ${form.thing}`, form, at: form.fresh.path })),
    ...FORMS.filter((f) => f.list !== '/accounts').map((form) => ({
      what: `changed: ${form.thing}`,
      form,
      at: form.edit,
    })),
  ];

  it.each(HELD)('says beside the button why it cannot be saved — $what', async ({ form, at }) => {
    const { writes } = await open(form, at);
    if (at === form.edit) await type(form.name, 'Моё');
    else await form.fresh.fill();
    expect(why().text()).toBe('');

    onlineManager.setOnline(false);
    await settle();
    expect(why().text()).toBe(ru.form.offline);
    expect(button().attributes('disabled')).toBeDefined();
    expect(button().attributes('aria-describedby')).toBe(why().attributes('id'));
    await submit(form);
    expect(writes).toEqual([]);
    expect(valueOf(form.name)).toBe('Моё');

    onlineManager.setOnline(true);
    await settle();
    expect(why().text()).toBe('');
    await submit(form);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ name: 'Моё' });
  });

  it('leaves the button of an account being changed alone: that one waits on the device', async () => {
    const form = FORMS[0]!;
    await open(form, form.edit);
    onlineManager.setOnline(false);
    await settle();
    expect(why().text()).toBe('');
    expect(button().attributes('disabled')).toBeUndefined();
  });

  /*
   * With the app's own query policy: a refetch started without a network pauses
   * until there is one, and the save used to wait for it with its button turning.
   */
  it.each(HELD)('does not hang when the connection goes mid-save — $what', async ({ form, at }) => {
    const client = new QueryClient({ defaultOptions: defaultQueryOptions });
    await open(form, at, {
      client,
      routes: (_path, init) => {
        if (init?.method && init.method !== 'GET') onlineManager.setOnline(false);
        if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
        return undefined;
      },
    });
    if (at === form.edit) await type(form.name, 'Моё');
    else await form.fresh.fill();
    await submit(form);
    /* It had left the device by then, so nobody here knows whether it was saved. */
    await vi.waitFor(() => expect(alert().text()).toBe(ru.offline.unanswered), { timeout: 3000 });
    expect(button().attributes('aria-busy')).toBeUndefined();
    /* And why the repeat has to wait stands beside the refusal, in two words. */
    expect(why().text()).toBe(ru.connection.offline);
    expect(button().attributes('aria-describedby')).toBe(why().attributes('id'));
    expect(valueOf(form.name)).toBe('Моё');
  });

  /* The record is saved by then: what is left is reading the list again, and that can wait. */
  it.each(FORMS)('goes on when the connection goes right after the save — $thing', async (form) => {
    const client = new QueryClient({ defaultOptions: defaultQueryOptions });
    const writes: Record<string, unknown>[] = [];
    const { router } = await open(form, form.fresh.path, {
      client,
      writes,
      routes: (path, init) => {
        const reads = !init?.method || init.method === 'GET';
        if (reads && writes.length > 0 && path.split('?')[0] === form.list) {
          onlineManager.setOnline(false);
          throw new TypeError('Failed to fetch');
        }
        return undefined;
      },
    });
    await form.fresh.fill();
    await submit(form);
    await vi.waitFor(() => expect(router.currentRoute.value.path).not.toBe(form.fresh.path), {
      timeout: 3000,
    });
    expect(writes).toHaveLength(1);
  });
});

/*
 * TASK-212. The answer to a repeat is not news, so its list is read first. Where that
 * cannot be, the app says that the record is saved and when the list will have it.
 */
describe('a save that a repeat has confirmed', () => {
  async function confirmed(form: Form, list: () => Response) {
    const said = [vi.mocked(announce), vi.mocked(useToast().toast.success)];
    for (const one of said) one.mockClear();
    lateAnswers.value = [];
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const key = [form.list.slice(1)];
    client.setQueryDefaults(key, {
      queryFn: () => (list().ok ? [form.row] : Promise.reject(new Error())),
    });
    client.setQueryData(key, [form.row]);
    const writes: Record<string, unknown>[] = [];
    const { router } = await open(form, form.fresh.path, {
      client,
      writes,
      answers: [
        () => {
          const answer = json({ ...form.row, id: ID }, 201);
          answer.headers.set('Idempotent-Replayed', 'true');
          return answer;
        },
      ],
      routes: (path) =>
        writes.length > 0 && path.split('?')[0] === form.list ? list() : undefined,
    });
    await form.fresh.fill();
    await submit(form);
    await vi.waitFor(() => expect(router.currentRoute.value.path).not.toBe(form.fresh.path));
    mounted!.unmount();
    mounted = undefined;
    return {
      byForm: said.flatMap((one) => one.mock.calls).filter(([words]) => words !== ''),
      byApp: lateAnswers.value,
    };
  }

  it.each(FORMS)('is told by the app alone while its list is not read — $thing', async (form) => {
    const { byForm, byApp } = await confirmed(form, () => json({}, 500));
    expect(byApp).toHaveLength(1);
    expect(byApp[0]!.unlisted!.value).toBe(true);
    expect(byForm).toEqual([]);
  });

  it.each(FORMS)('is told by the form once its list is read — $thing', async (form) => {
    const { byForm, byApp } = await confirmed(form, () => json([form.row]));
    expect(byApp).toEqual([]);
    expect(byForm).toHaveLength(1);
  });
});

/*
 * TASK-152. A save goes out once, however often the button is pressed: before the
 * answer, and after it while the next screen is still on its way.
 */
describe('pressed again', () => {
  const button = () => page().get('[data-testid="form-submit"]');
  const pressNow = (form: Form) =>
    page()
      .get(`[data-testid="${form.form}"]`)
      .element.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  const SAVES = [
    ...FORMS.map((form) => ({ what: `new: ${form.thing}`, form, at: form.fresh.path })),
    ...FORMS.map((form) => ({ what: `changed: ${form.thing}`, form, at: form.edit })),
  ];

  it.each(SAVES)('writes once — $what', async ({ form, at }) => {
    const { writes, router } = await open(form, at);
    if (at === form.edit) await type(form.name, 'Моё');
    else await form.fresh!.fill();
    let arrive = () => {};
    router.beforeEach(() => new Promise<boolean>((done) => (arrive = () => done(true))));

    pressNow(form);
    pressNow(form);
    for (let i = 0; i < 4; i++) {
      await settle();
      pressNow(form);
    }
    expect(writes).toHaveLength(1);
    expect(router.currentRoute.value.path).toBe(at);
    expect(button().attributes('aria-disabled')).toBe('true');
    expect(button().attributes('aria-busy')).toBe('true');

    arrive();
    await settle();
    expect(router.currentRoute.value.path).not.toBe(at);
    expect(writes).toHaveLength(1);
  });

  it('does not say a save failed when it is the next screen that did not come', async () => {
    const form = FORMS.find((f) => f.list === '/goals')!;
    const { writes, router } = await open(form, form.fresh.path);
    router.beforeEach(() => {
      throw new TypeError('Failed to fetch dynamically imported module');
    });
    await form.fresh.fill();
    await submit(form);
    pressNow(form);
    await settle();
    expect(alert().exists()).toBe(false);
    expect(writes).toHaveLength(1);
  });
});

describe('an answer that never came', () => {
  it.each(FORMS)(
    'is not called «nothing saved», and the repeat keeps its key — $thing',
    async (form) => {
      const keys: (string | null)[] = [];
      const { router } = await open(form, form.fresh.path, {
        routes: (_path, init) => {
          if (!init?.method || init.method === 'GET') return undefined;
          keys.push(new Headers(init.headers).get('idempotency-key'));
          if (keys.length === 1) throw new TypeError('Failed to fetch');
          return undefined;
        },
      });
      await form.fresh.fill();
      await submit(form);
      expect(alert().text()).toBe(ru.offline.unanswered);

      /* Leaving now, it is not true either that what was typed will not be saved. */
      void router.push('/');
      await settle();
      expect(page().get('[role="alertdialog"]').text()).toContain(ru.form.leaveSendingBody);
      await page().get('[data-testid="form-stay"]').trigger('click');
      await settle();

      await submit(form);
      expect(keys[0]).toBeTruthy();
      expect(keys).toEqual([keys[0], keys[0]]);
      expect(router.currentRoute.value.path).not.toBe(form.fresh.path);
    },
  );
});

describe('changed after an answer that never came', () => {
  const SAVED = '99999999-9999-4999-8999-999999999999';
  /** A server that has written the first try and remembers its key. */
  async function lostThenChanged(form: (typeof FORMS)[number]) {
    const keys: (string | null)[] = [];
    const { router } = await open(form, form.fresh.path, {
      routes: (_path, init) => {
        if (!init?.method || init.method === 'GET') return undefined;
        const key = new Headers(init.headers).get('idempotency-key');
        keys.push(key);
        if (keys.length === 1) throw new TypeError('Failed to fetch');
        return key === keys[0]
          ? json({ code: 'idempotency_key_reused', message: '', saved: { id: SAVED } }, 422)
          : undefined;
      },
    });
    await form.fresh.fill();
    await submit(form);
    await type(form.name, 'Другое');
    await submit(form);
    return { router, keys };
  }
  const question = () => page().find('[data-testid="saved-before"]');

  it.each(FORMS)('asks, and never writes a second one by itself — $thing', async (form) => {
    const { router, keys } = await lostThenChanged(form);
    expect(question().text()).toContain(ru.form.savedBefore.title);
    await page().get('[data-testid="saved-before-back"]').trigger('click');
    await settle();
    expect(question().exists()).toBe(false);
    expect(valueOf(form.name)).toBe('Другое');
    expect(alert().text()).toBe(ru.errors.idempotencyKeyReused);

    await submit(form);
    expect(question().exists()).toBe(true);
    expect(new Set(keys).size).toBe(1);
    expect(router.currentRoute.value.path).toBe(form.fresh.path);
  });

  it.each(FORMS)('opens the one that is saved — $thing', async (form) => {
    const { router, keys } = await lostThenChanged(form);
    await page().get('[data-testid="saved-before-open"]').trigger('click');
    await settle();
    expect(router.currentRoute.value.path).toBe(form.edit.replace(ID, SAVED));
    expect(new Set(keys).size).toBe(1);
  });

  it.each(FORMS)('writes one more when the person says so — $thing', async (form) => {
    const { router, keys } = await lostThenChanged(form);
    await page().get('[data-testid="saved-before-another"]').trigger('click');
    await settle();
    expect(new Set(keys).size).toBe(2);
    expect(keys).toHaveLength(3);
    expect(router.currentRoute.value.path).not.toBe(form.fresh.path);
  });
});

/* «С неё начинаются новые записи», says the main currency of the list («Валюты»). */
describe.each(FORMS)('the currency of a new record: $thing', (form) => {
  const shown = () =>
    page().get(`[data-testid="${form.currency}"] [data-testid="currency-value"]`).text();
  const me = (defaultCurrency: string) =>
    json({ ...profile, defaultCurrency, reportingCurrencies: ['EUR', 'USD', 'RUB'] });
  /** A new form whose `/me` answers when it is told to, and whenever it is read again. */
  async function openNew({ list = ['USD', 'EUR', 'RUB'] } = {}) {
    let main = '';
    let arrive = () => {};
    const waiting = new Promise<void>((resolve) => (arrive = resolve));
    const writes: Record<string, unknown>[] = [];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await open(form, form.fresh.path, {
      client,
      writes,
      routes: (path) => {
        if (path === '/me') return waiting.then(() => me(main));
        if (path === '/me/currencies') return json(list.map(cur));
        return undefined;
      },
    });
    const profileSays = async (code: string) => {
      main = code;
      arrive();
      await client.invalidateQueries({ queryKey: ['me'] });
      await settle();
    };
    return { profileSays, writes };
  }

  it('is the main one, whatever the amounts are shown in', async () => {
    localStorage.setItem('displayCurrency', 'USD');
    const { profileSays } = await openNew();
    await profileSays('EUR');
    expect(shown()).toBe('EUR');
  });

  it('is the first of the list where the main one is not on it', async () => {
    const { profileSays } = await openNew({ list: ['GEL', 'USD'] });
    await profileSays('EUR');
    expect(shown()).toBe('GEL');
  });

  it('is none until the profile says which, and none is never sent', async () => {
    const { profileSays, writes } = await openNew();
    expect(shown()).toBe(ru.currencySelect.placeholder);
    await form.fresh.fill();
    await submit(form);
    expect(writes).toEqual([]);
    expect(page().get(`[data-testid="${form.currency}"]`).text()).toContain(
      ru.form.currencyRequired,
    );
    await profileSays('EUR');
    await submit(form);
    expect(writes).toEqual([expect.objectContaining({ currency: 'EUR' })]);
  });

  it('follows the profile until a person has picked one', async () => {
    const { profileSays } = await openNew();
    await profileSays('EUR');
    await profileSays('RUB');
    expect(shown()).toBe('RUB');
  });

  it.each(['RUB', 'USD'])('stays %s once a person has picked it', async (code) => {
    const { profileSays } = await openNew();
    await pickCurrency(page().get(`[data-testid="${form.currency}"]`).element, code);
    await profileSays('EUR');
    expect(shown()).toBe(code);
  });

  it('stays the one it was when it is picked again', async () => {
    const { profileSays } = await openNew();
    await profileSays('EUR');
    await pickCurrency(page().get(`[data-testid="${form.currency}"]`).element, 'EUR');
    await profileSays('RUB');
    expect(shown()).toBe('EUR');
  });

  it.each(['5', 'abc'])('does not change under an amount (%s)', async (typed) => {
    const { profileSays } = await openNew();
    await profileSays('EUR');
    await type(form.amount, typed);
    await profileSays('RUB');
    expect(shown()).toBe('EUR');
  });

  it('comes to an amount that was typed before it, and stays', async () => {
    const { profileSays } = await openNew();
    await type(form.amount, '5');
    await profileSays('EUR');
    expect([shown(), valueOf(form.amount)]).toEqual(['EUR', '5']);
    await profileSays('RUB');
    expect(shown()).toBe('EUR');
  });
});

describe('leaving a form with something written in it', () => {
  const asked = () => page().find('[data-testid="form-leave"]').exists();
  const cases = [
    ...FORMS.map((form) => ({ what: `new: ${form.thing}`, form, at: form.fresh.path })),
    ...FORMS.map((form) => ({ what: `changed: ${form.thing}`, form, at: form.edit })),
  ];

  it.each(cases)('asks first, and stays or goes as answered — $what', async ({ form, at }) => {
    const { router } = await open(form, at);
    await type(form.name, 'Моё');

    void router.push('/settings');
    await settle();
    expect(asked()).toBe(true);
    await page().get('[data-testid="form-stay"]').trigger('click');
    await settle();
    expect(router.currentRoute.value.path).toBe(at);
    expect(asked()).toBe(false);
    expect(valueOf(form.name)).toBe('Моё');

    void router.push('/settings');
    await settle();
    await page().get('[data-testid="form-leave"]').trigger('click');
    await settle();
    expect(router.currentRoute.value.path).toBe('/settings');
  });

  it.each(cases)('says nothing when nothing was written — $what', async ({ form, at }) => {
    const { router } = await open(form, at);
    await type(form.name, 'Моё');
    await type(form.name, at === form.edit ? form.row.name : '');
    await router.push('/settings');
    expect(router.currentRoute.value.path).toBe('/settings');
  });

  const goal = FORMS.find((f) => f.list === '/goals')!;
  it('stays on Escape', async () => {
    const { router } = await open(goal, goal.edit);
    await type(goal.name, 'Моё');
    void router.push('/settings');
    await settle();
    document
      .querySelector('[role="alertdialog"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(asked()).toBe(false);
    expect(router.currentRoute.value.path).toBe(goal.edit);
  });

  it('never stands between a person and signing in again', async () => {
    const { router } = await open(goal, goal.edit);
    router.addRoute({ path: '/public', component: { template: '<i />' }, meta: { public: true } });
    await type(goal.name, 'Моё');
    await router.push('/public');
    expect(router.currentRoute.value.path).toBe('/public');
  });
});

/** Opens a new record of a kind, writes what it needs, then breaks one field. */
describe('what stops a save at its own field', () => {
  const by = (list: string) => FORMS.find((f) => f.list === list)!;
  const scale = ru.money.checkAmount.replace('{scale}', '2');
  const broken: [list: string, field: string, value: string, says: string][] = [
    ['/income-sources', 'source-gross', 'abc', scale],
    ['/income-sources', 'source-tax', '100', ru.errors.rateOutOfRange],
    ['/income-sources', 'source-tax', 'abc', ru.errors.rateOutOfRange],
    ['/income-sources', 'source-commission', '100', ru.errors.rateOutOfRange],
    ['/income-sources', 'source-active-from', '', ru.form.dateRequired],
    ['/income-sources', 'source-active-to', '2020-01-01', ru.errors.activePeriodInvalid],
    ['/expenses', 'expense-amount', 'abc', scale],
    ['/expenses', 'expense-amount', '0', ru.expenses.form.amountRequired],
    ['/expenses', 'expense-active-from', '', ru.form.dateRequired],
    ['/expenses', 'expense-active-to', '2020-01-01', ru.errors.activePeriodInvalid],
    ['/budgets', 'budget-limit', 'abc', scale],
    ['/budgets', 'budget-active-from', '', ru.form.dateRequired],
    ['/budgets', 'budget-active-to', '2020-01-01', ru.errors.activePeriodInvalid],
    ['/goals', 'goal-target', 'abc', scale],
    ['/assets', 'asset-price', 'abc', scale],
    ['/accounts', 'form-opening', 'abc', scale],
  ];

  it.each(broken)('%s: %s of «%s»', async (list, id, value, says) => {
    const form = by(list);
    const { writes } = await open(form, form.fresh.path);
    await form.fresh.fill();
    await type(id, value);
    await submit(form);
    expect(writes).toEqual([]);
    expect(page().get(`[data-testid="${id}"]`).text()).toContain(says);
    expect(document.activeElement).toBe(field(id).element);
  });

  /* The same fields filled in right go through, so it is the breakage that stopped them. */
  it.each(FORMS)('lets the untouched form through: $thing', async (form) => {
    const { writes } = await open(form, form.fresh.path);
    await form.fresh.fill();
    await submit(form);
    expect(writes).toHaveLength(1);
  });
});

describe('what is on a new account', () => {
  const form = FORMS[0]!;
  const select = (id: string, value: string) =>
    page().get(`[data-testid="${id}"] select`).setValue(value);
  const started = async () => {
    const opened = await open(form, form.fresh.path);
    await form.fresh.fill();
    return opened;
  };
  const opening = () => page().get('[data-testid="form-opening"]');

  it('is sent with it', async () => {
    const { writes } = await started();
    await type('form-opening', '1500,5');
    await submit(form);
    expect(writes[0]).toMatchObject({ openingBalance: { amount: '1500.5' } });
  });

  it('is not sent when nothing was written', async () => {
    const { writes } = await started();
    await submit(form);
    expect(writes[0]).not.toHaveProperty('openingBalance');
  });

  it('may be a debt on a credit card', async () => {
    const { writes } = await started();
    await select('form-kind', 'card');
    await select('form-card-type', 'credit');
    await type('form-opening', '-500');
    await submit(form);
    expect(writes[0]).toMatchObject({ cardType: 'credit', openingBalance: { amount: '-500' } });
  });

  /* CONTEXT.md, «Account»: only a credit card may hold a negative balance. */
  it.each([
    ['a debit card', () => select('form-card-type', 'debit')],
    ['a bank account', () => select('form-kind', 'bank_account')],
  ])('does not take the minus along to %s', async (_name, change) => {
    const { writes } = await started();
    await select('form-kind', 'card');
    await select('form-card-type', 'credit');
    await type('form-opening', '-500');
    /* Left, the field no longer remembers how the amount was typed: only the form can refuse it. */
    await field('form-opening').trigger('blur');
    await change();
    await submit(form);
    expect(writes).toEqual([]);
    expect(opening().text()).toContain(ru.accounts.form.openingNegative);

    await type('form-opening', '500');
    await submit(form);
    expect(writes[0]).toMatchObject({ openingBalance: { amount: '500' } });
  });

  it('says why a minus is refused, rather than asking to check the digits', async () => {
    const { writes } = await started();
    await type('form-opening', '-500');
    await submit(form);
    expect(writes).toEqual([]);
    expect(opening().text()).toContain(ru.accounts.form.openingNegative);
  });

  it('says nothing of the sign of an amount that is hidden', async () => {
    const hidden = amountsSwitch();
    await started();
    await select('form-kind', 'card');
    await select('form-card-type', 'credit');
    await type('form-opening', '-500');
    await select('form-card-type', 'debit');
    await submit(form);
    expect(opening().text()).toContain(ru.accounts.form.openingNegative);
    hidden.value = true;
    await settle();
    expect(opening().text()).not.toContain(ru.accounts.form.openingNegative);
    amountsSwitch();
  });

  it.each(['12', '12a4'])('refuses «%s» as the last four digits of a card', async (digits) => {
    const { writes } = await started();
    await select('form-kind', 'card');
    await type('form-card-last4', digits);
    await submit(form);
    expect(writes).toEqual([]);
    expect(page().get('[data-testid="form-card-last4"]').text()).toContain(
      ru.accounts.form.cardLast4Invalid,
    );
    await type('form-card-last4', '1234');
    await submit(form);
    expect(writes[0]).toMatchObject({ cardLast4: '1234' });
  });
});

/* Written before the contract refused a whole card number: shown as its last four digits. */
describe('a card number saved as the network of a card', () => {
  const account = FORMS[0]!;
  const PAN = '4111 1111 1111 1234';
  const form = {
    ...account,
    row: { ...account.row, cardNetwork: `Visa ${PAN}`, cardTier: 'Gold' },
  };
  const sample = () =>
    JSON.stringify(mounted!.getComponent(AccountColorPicker).props('account')).replace(/\s/g, '');

  it('stays on the server as it is while the rest of the card is changed', async () => {
    const { writes } = await open(form, form.edit);
    await type('form-card-last4', '5678');
    await submit(form);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ kind: 'card', cardTier: 'Gold', cardLast4: '5678' });
    expect(writes[0]).not.toHaveProperty('cardNetwork');
  });

  it('never reaches the sample of the card, saved or being typed', async () => {
    await open(form, form.edit);
    expect(sample()).not.toContain('Visa');
    expect(sample()).not.toContain('411111111111');
    await type('form-card-network', `Mir ${PAN}`);
    await settle();
    expect((field('form-card-network').element as HTMLInputElement).value).toContain('Mir');
    expect(sample()).not.toContain('Mir');
    expect(sample()).not.toContain('411111111111');
  });
});
