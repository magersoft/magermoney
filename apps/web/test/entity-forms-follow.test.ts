import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';
import type { Component } from 'vue';
import { halfWrite } from '@magermoney/ui/test/half-written';
import { announce, LiveAnnouncer, useToast } from '@magermoney/ui';
import { leaks } from '@magermoney/ui/test/leaks';
import { RECORD_VERSION_HEADER } from '@magermoney/contracts';
import './fixtures/change-question.js';
import ru from '../src/locales/ru.json';
import AccountFormPage from '../src/modules/accounts/ui/AccountFormPage.vue';
import AssetFormPage from '../src/modules/assets/ui/AssetFormPage.vue';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import GoalFormPage from '../src/modules/goals/ui/GoalFormPage.vue';
import IncomeSourceFormPage from '../src/modules/income/ui/IncomeSourceFormPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { pickCurrency } from './fixtures/currency-picker.js';
import { amountsSwitch, stillClock, wholePage } from './fixtures/hidden-amounts.js';
import { sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, mountAt, type Fetch } from './fixtures/income-mount.js';

/**
 * A form stands open over a record that goes on changing: the list came from
 * the cache and the server's answer is on its way, or somebody wrote to it from
 * another device. What the person did not touch follows the record and is never
 * sent; what they touched is theirs. Asked of all six forms at once.
 */

vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { ...actual, useToast: () => ({ toast }) };
});

const ID = '11111111-1111-4111-8111-111111111111';
const HOME = '22222222-2222-4222-8222-222222222222';
const DACHA = '33333333-3333-4333-8333-333333333333';
const category = (id: string, name: string) => ({
  id,
  name,
  icon: null,
  color: null,
  sortOrder: 0,
  archivedAt: null,
});
const thing = { id: ID, icon: null, color: null, archivedAt: null, currency: 'USD' };

type Kind = 'text' | 'select' | 'switch' | 'currency';
interface Field {
  testId: string;
  kind: Kind;
  /** The key of the request. */
  key: string;
  /** What the record has after it changed elsewhere, and how the field shows it. */
  elsewhere: unknown;
  shows: string;
  /** What the person makes of it, and how that is sent. */
  mine: string;
  sent: unknown;
}
interface Form {
  thing: string;
  screen: Component;
  list: string;
  edit: string;
  row: Record<string, unknown> & { name: string };
  name: string;
  fields: Field[];
  /** Fields that are one answer: a touch of the first keeps and sends them all. */
  linked: { touch: string; keeps: Record<string, unknown> }[];
}

const text = (
  testId: string,
  key: string,
  [elsewhere, shows]: [unknown, string],
  [mine, sent]: [string, unknown],
): Field => ({ testId, kind: 'text', key, elsewhere, shows, mine, sent });
const amount = (testId: string, key: string) => text(testId, key, ['250', '250'], ['120', '120']);
const date = (testId: string, key: string, elsewhere: string, mine: string) =>
  text(testId, key, [elsewhere, elsewhere], [mine, mine]);
const currency = (testId: string): Field => ({
  testId,
  kind: 'currency',
  key: 'currency',
  elsewhere: 'EUR',
  shows: 'EUR',
  mine: 'RUB',
  sent: 'RUB',
});
const flag = (testId: string, key: string): Field => ({
  testId,
  kind: 'switch',
  key,
  elsewhere: true,
  shows: 'true',
  mine: 'true',
  sent: true,
});

const FORMS: Form[] = [
  {
    thing: 'an account',
    screen: AccountFormPage,
    list: '/accounts',
    edit: `/accounts/${ID}/edit`,
    row: {
      ...acc(ID, 'USD', {
        isSpending: false,
        balance: null,
        balanceRecordedAt: null,
        kind: 'card',
        cardType: 'debit',
        cardNetwork: 'Visa',
        cardLast4: '1111',
        cardExpires: '2028-02-29',
        note: 'Старая',
      }),
      name: 'Счёт',
    },
    name: 'form-name',
    fields: [
      text('form-bank', 'bank', ['Другой', 'Другой'], ['Мой банк', 'Мой банк']),
      currency('form-currency'),
      flag('form-spending', 'isSpending'),
      text('form-card-last4', 'cardLast4', ['2222', '2222'], ['3333', '3333']),
      date('form-card-expires', 'cardExpires', '2029-03-31', '2029-04-30'),
      text('form-note', 'note', ['Новая', 'Новая'], ['Моя', 'Моя']),
    ],
    linked: [
      {
        touch: 'form-card-last4',
        keeps: { kind: 'card', cardType: 'debit', cardNetwork: 'Visa', cardLast4: '3333' },
      },
    ],
  },
  {
    thing: 'an income source',
    screen: IncomeSourceFormPage,
    list: '/income-sources',
    edit: `/plan/income/${ID}/edit`,
    row: {
      ...sourceDto,
      id: ID,
      name: 'Работа',
      grossAmount: '100',
      currency: 'USD',
      isPrimary: false,
      activeFrom: '2026-01-01',
      activeTo: '2027-02-28',
    },
    name: 'source-name',
    fields: [
      amount('source-gross', 'grossAmount'),
      currency('source-currency'),
      text('source-tax', 'taxRate', ['0.2', '20'], ['7', '0.07']),
      flag('source-primary', 'isPrimary'),
      date('source-active-from', 'activeFrom', '2026-03-03', '2026-04-04'),
      date('source-active-to', 'activeTo', '2028-03-03', '2028-04-04'),
    ],
    linked: [
      { touch: 'source-gross', keeps: { grossAmount: '120', currency: 'USD' } },
      { touch: 'source-currency', keeps: { grossAmount: '100', currency: 'RUB' } },
    ],
  },
  {
    thing: 'an expense',
    screen: ExpenseFormPage,
    list: '/expenses',
    edit: `/plan/expenses/${ID}/edit`,
    row: {
      id: ID,
      categoryId: HOME,
      name: 'Аренда',
      amount: '100',
      currency: 'USD',
      period: 'yearly',
      billingDay: 5,
      billingMonth: 3,
      isEssential: false,
      activeFrom: '2026-01-01',
      activeTo: '2027-02-28',
    },
    name: 'expense-name',
    fields: [
      amount('expense-amount', 'amount'),
      currency('expense-currency'),
      {
        ...text('expense-category', 'categoryId', [DACHA, 'Дача'], ['Дача', DACHA]),
      },
      {
        testId: 'expense-billing-month',
        kind: 'select',
        key: 'billingMonth',
        elsewhere: 7,
        shows: '7',
        mine: '9',
        sent: 9,
      },
      date('expense-active-from', 'activeFrom', '2026-03-03', '2026-04-04'),
      date('expense-active-to', 'activeTo', '2028-03-03', '2028-04-04'),
    ],
    linked: [
      { touch: 'expense-amount', keeps: { amount: '120', currency: 'USD', period: 'yearly' } },
      {
        touch: 'expense-currency',
        keeps: { amount: '100', currency: 'RUB', period: 'yearly' },
      },
      {
        touch: 'expense-billing-month',
        keeps: { period: 'yearly', billingDay: 5, billingMonth: 9 },
      },
    ],
  },
  {
    thing: 'a budget',
    screen: BudgetFormPage,
    list: '/budgets',
    edit: `/plan/budgets/${ID}/edit`,
    row: {
      id: ID,
      name: 'Еда',
      icon: null,
      monthlyLimit: '100',
      currency: 'USD',
      activeFrom: '2026-01-01',
      activeTo: '2027-02-28',
    },
    name: 'budget-name',
    fields: [
      amount('budget-limit', 'monthlyLimit'),
      currency('budget-currency'),
      date('budget-active-from', 'activeFrom', '2026-03-03', '2026-04-04'),
      date('budget-active-to', 'activeTo', '2028-03-03', '2028-04-04'),
    ],
    linked: [
      { touch: 'budget-limit', keeps: { monthlyLimit: '120', currency: 'USD' } },
      { touch: 'budget-currency', keeps: { monthlyLimit: '100', currency: 'RUB' } },
    ],
  },
  {
    thing: 'a goal',
    screen: GoalFormPage,
    list: '/goals',
    edit: `/goals/${ID}/edit`,
    row: {
      ...thing,
      name: 'Машина',
      targetAmount: '100',
      targetDate: '2027-02-28',
      achievedAt: null,
      sortOrder: 0,
    },
    name: 'goal-name',
    fields: [
      amount('goal-target', 'targetAmount'),
      currency('goal-currency'),
      date('goal-date', 'targetDate', '2028-03-03', '2028-04-04'),
    ],
    linked: [
      { touch: 'goal-target', keeps: { targetAmount: '120', currency: 'USD' } },
      { touch: 'goal-currency', keeps: { targetAmount: '100', currency: 'RUB' } },
    ],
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
      purchasePrice: '100',
      value: null,
      valuedOn: null,
    },
    name: 'asset-name',
    fields: [
      amount('asset-price', 'purchasePrice'),
      currency('asset-currency'),
      flag('asset-counts', 'countsInTotal'),
      date('asset-acquired', 'acquiredOn', '2025-03-03', '2025-04-04'),
    ],
    linked: [
      { touch: 'asset-price', keeps: { purchasePrice: '120', currency: 'USD' } },
      { touch: 'asset-currency', keeps: { purchasePrice: '100', currency: 'RUB' } },
    ],
  },
];

const page = () => new DOMWrapper(document.body);
const has = (id: string) => page().find(`[data-testid="${id}"]`).exists();
const at = (id: string) => page().get(`[data-testid="${id}"]`);
const control = (id: string) => at(id).get('input, textarea, select');
const settle = async () => {
  for (let i = 0; i < 6; i++) await flushPromises();
  /* The screens hear of a list on a timer, which a flush of promises can outrun. */
  await new Promise((told) => setTimeout(told));
  await flushPromises();
};
/** What a field says, whatever it is made of. */
function shown({ testId, kind }: Field): string {
  if (kind === 'currency') return at(testId).get('[data-testid="currency-value"]').text();
  if (kind === 'switch') return String(toggle(testId).attributes('aria-checked'));
  return (control(testId).element as HTMLInputElement).value;
}
const toggle = (id: string) => {
  const row = at(id);
  return row.attributes('role') === 'switch' ? row : row.get('[role="switch"]');
};
async function write({ testId, kind }: Field, value: string) {
  if (kind === 'currency') await pickCurrency(at(testId).element, value);
  else if (kind === 'switch') await toggle(testId).trigger('click');
  else await control(testId).setValue(value);
  await settle();
}
const rename = (form: Form, name: string) => control(form.name).setValue(name);
const nameOf = (form: Form) => (control(form.name).element as HTMLInputElement).value;
const fieldOf = (form: Form, testId: string) => form.fields.find((f) => f.testId === testId)!;
const changedElsewhere = (form: Form) => ({
  name: 'С другого устройства',
  ...Object.fromEntries(form.fields.map((f) => [f.key, f.elsewhere])),
});
const refused = () => json({ error: { code: 'internal', message: '' } }, 500);

let mounted: VueWrapper | undefined;
/** A version is never used twice, as in the database: the tab remembers what it has sent. */
let versions = 0;
interface Setup {
  /** What a write is answered; nothing, when it is taken. */
  answer?: (body: Record<string, unknown>) => Response | Promise<Response> | undefined;
  /** What is in the cache when the form opens; without it, the list as the server has it. */
  cached?: Record<string, unknown>;
  /** What the list answers after the first write; without it, what the server has. */
  after?: () => Response | Promise<Response>;
  /** The server says which version a record is, and refuses an edit of another one (ADR 0031). */
  versioned?: boolean;
}
async function open(form: Form, { answer, cached, after, versioned }: Setup = {}) {
  let version = ++versions;
  const first = version;
  const withVersion = () => (versioned ? { version: String(version) } : {});
  let row: Record<string, unknown> | undefined = { ...form.row, ...withVersion() };
  /** The version each write said it was made over, counted from the first. */
  const over: (number | string | null)[] = [];
  const writes: Record<string, unknown>[] = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  if (cached) client.setQueryData([form.list.slice(1)], [cached]);
  const routes = apiOf((path, init) => {
    if (init?.method && init.method !== 'GET') return undefined;
    if (path.split('?')[0] === form.list) return json(row ? [row] : []);
    if (path.startsWith('/expense-categories'))
      return json([category(HOME, 'Жильё'), category(DACHA, 'Дача')]);
    return undefined;
  });
  const fetch: Fetch = async (path, init) => {
    if (!init?.method || init.method === 'GET')
      return after && writes.length > 0 && path.split('?')[0] === form.list
        ? after()
        : routes(path, init);
    if (init.method === 'DELETE') {
      writes.push({});
      row = undefined;
      return new Response(null, { status: 204 });
    }
    const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
    writes.push(body);
    const answered = await answer?.(body);
    if (answered) return answered;
    const seen = new Headers(init.headers).get(RECORD_VERSION_HEADER);
    over.push(seen && Number(seen) - first + 1);
    if (versioned && !row) return json({ code: 'record_gone', message: '' }, 404);
    if (versioned && seen !== null && seen !== String(version))
      return json({ code: 'record_changed', message: '', current: row }, 409);
    version = ++versions;
    row = { ...row, ...body, ...withVersion() };
    return json({ ...row, id: ID });
  };
  /** The form as it opens on what is in the cache by now. */
  const mountForm = async () => {
    mounted?.unmount();
    const { wrapper, router } = await mountAt(form.screen, form.edit, fetch, {}, true, client);
    mounted = wrapper;
    await settle();
    return router;
  };
  const router = await mountForm();
  /** The record as the server has it now, and the list read again unless it is not `heard` of yet. */
  const elsewhere = async (now: Record<string, unknown> | undefined, heard = true) => {
    version = ++versions;
    row = now === undefined ? undefined : { ...row, ...now, ...withVersion() };
    if (heard) await client.invalidateQueries();
    await settle();
  };
  const submit = async () => {
    await page().get('form').trigger('submit');
    await settle();
  };
  return { router, writes, over, elsewhere, submit, reopen: mountForm, saved: () => row };
}

beforeEach(() => {
  resetDisplayCurrency();
  vi.mocked(useToast().toast.success).mockClear();
});
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  amountsSwitch();
  document.body.innerHTML = '';
});

describe.each(FORMS)('$thing that changes elsewhere while its form is open', (form) => {
  it('is followed by every field nobody touched, and none of them is sent', async () => {
    const { elsewhere, submit, writes } = await open(form);
    await rename(form, 'Моё');
    await elsewhere(changedElsewhere(form));

    expect(nameOf(form)).toBe('Моё');
    for (const field of form.fields)
      expect([field.testId, shown(field)]).toEqual([field.testId, field.shows]);
    await submit();
    expect(writes).toEqual([{ name: 'Моё' }]);
  });

  it('is not put back to what it was by a save that comes before the news', async () => {
    const { submit, writes } = await open(form);
    await rename(form, 'Моё');
    await submit();
    expect(writes).toEqual([{ name: 'Моё' }]);
  });

  it.each(form.fields)('leaves $testId alone once it was touched, and sends it', async (field) => {
    const { elsewhere, submit, writes } = await open(form);
    await write(field, field.mine);
    await elsewhere(changedElsewhere(form));
    expect(shown(field)).toBe(field.mine);
    expect(nameOf(form)).toBe('С другого устройства');
    await submit();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ [field.key]: field.sent });
    expect(writes[0]).not.toHaveProperty('name');
  });

  it.each(form.fields)(
    'knows $testId was touched even if it was put back by hand',
    async (field) => {
      const { elsewhere, submit, writes } = await open(form);
      const before = shown(field);
      await write(field, field.mine);
      await write(field, before);
      expect(shown(field)).toBe(before);
      await elsewhere(changedElsewhere(form));
      expect(shown(field)).toBe(before);
      await submit();
      expect(writes).toHaveLength(1);
      expect(writes[0]).toHaveProperty(field.key);
      expect(writes[0]![field.key]).not.toEqual(field.elsewhere);
    },
  );

  it.each(form.linked)(
    'keeps what belongs together with $touch as it was seen',
    async ({ touch, keeps }) => {
      const { elsewhere, submit, writes } = await open(form);
      const field = fieldOf(form, touch);
      await write(field, field.mine);
      await elsewhere(changedElsewhere(form));
      await submit();
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatchObject(keeps);
    },
  );

  it('does not move under a save in flight, nor after it is refused', async () => {
    let refuse!: () => void;
    const { elsewhere, submit, writes } = await open(form, {
      answer: () => new Promise((resolve) => (refuse = () => resolve(refused()))),
    });
    const before = form.fields.map(shown);
    await rename(form, 'Моё');
    await submit();
    await elsewhere(changedElsewhere(form));
    expect(form.fields.map(shown)).toEqual(before);
    expect(nameOf(form)).toBe('Моё');

    refuse();
    await settle();
    expect(page().find('[data-testid="form-words"] [role="alert"]').exists()).toBe(true);
    expect(form.fields.map(shown)).toEqual(before);
    expect(nameOf(form)).toBe('Моё');

    void submit();
    await settle();
    expect(writes).toEqual([{ name: 'Моё' }, { name: 'Моё' }]);
    refuse();
    await settle();
  });

  it('does not follow what changes after a refusal either', async () => {
    const { elsewhere, submit } = await open(form, { answer: refused });
    const before = form.fields.map(shown);
    await rename(form, 'Моё');
    await submit();
    await elsewhere(changedElsewhere(form));
    expect(form.fields.map(shown)).toEqual(before);
    expect(nameOf(form)).toBe('Моё');
  });

  it('sends nothing when nothing was touched, and still leaves the form', async () => {
    const { router, submit, writes } = await open(form);
    await submit();
    expect(writes).toEqual([]);
    expect(router.currentRoute.value.path).not.toBe(form.edit);
    /* And says of nothing that it was saved. */
    expect(useToast().toast.success).not.toHaveBeenCalled();
  });

  it('asks about leaving only over what is not on the record already', async () => {
    const { elsewhere, router } = await open(form);
    await rename(form, 'Моё');
    await elsewhere({ name: 'Моё' });
    await router.push('/settings');
    expect(router.currentRoute.value.path).toBe('/settings');
  });

  it('is followed in silence while amounts are hidden', async () => {
    stillClock();
    const hidden = amountsSwitch();
    const { elsewhere } = await open(form);
    hidden.value = true;
    await settle();
    const amounts = Object.fromEntries(
      form.fields.filter((f) => f.shows === '250').map((f) => [f.key, '7654321']),
    );
    const before = wholePage();
    await elsewhere({ ...amounts, ...(form.list === '/accounts' ? { note: '7654321' } : {}) });
    expect(leaks(document, ['7654321'])).toEqual([]);
    expect(wholePage()).toBe(before);
    hidden.value = false;
    await settle();
    expect(leaks(document, ['7654321'])).not.toEqual([]);
  });

  it('keeps what was typed when it is deleted, says so and cannot be saved', async () => {
    const { elsewhere, router, submit, writes } = await open(form);
    const before = form.fields.map(shown);
    await rename(form, 'Моё');
    await elsewhere(undefined);
    expect(nameOf(form)).toBe('Моё');
    expect(form.fields.map(shown)).toEqual(before);
    expect(page().text()).toContain(ru.form.gone);
    expect(at('form-submit').attributes('disabled')).toBeDefined();
    expect(has('budget-delete') || has('expense-delete')).toBe(false);
    await submit();
    expect(writes).toEqual([]);
    void router.push('/settings');
    await settle();
    expect(has('form-leave')).toBe(true);
  });

  it.each([
    ['the list is an old one', refused],
    ['the list is read again after it, and it is said once', undefined],
  ])('says so too when only the server knows it: %s', async (_, after) => {
    const { elsewhere, submit, writes } = await open(form, {
      versioned: true,
      ...(after && { after }),
    });
    await rename(form, 'Моё');
    await elsewhere(undefined, false);
    await submit();
    expect(writes).toHaveLength(1);
    expect(page().get('[data-testid="form-words"] [role="alert"]').text()).toBe(ru.form.gone);
    expect(page().text().split(ru.form.gone)).toHaveLength(2);
    expect(at('form-submit').attributes('disabled') !== undefined).toBe(after === undefined);
    expect(nameOf(form)).toBe('Моё');
  });

  it('gives way to «not found» when it is deleted and nothing was typed', async () => {
    const { elsewhere } = await open(form);
    await elsewhere(undefined);
    expect(page().find('form').exists()).toBe(false);
  });
});

/** Said in the question: what is on the record, and what the person has. */
const said = (side: 'now' | 'mine') =>
  page()
    .findAll(`[data-testid="changed-${side}"]`)
    .map((d) => d.text());
const answer = async (which: 'save-mine' | 'keep-theirs' | 'back') => {
  await at(`changed-${which}`).trigger('click');
  await settle();
};

describe.each(FORMS)('$thing whose field was changed elsewhere (ADR 0031)', (form) => {
  const [field] = form.fields as [Field];
  /** The person writes a field and the name; somebody else has written the field meanwhile. */
  const conflict = async (heard: boolean) => {
    const opened = await open(form, { versioned: true });
    await write(field, field.mine);
    await rename(form, 'Моё');
    await opened.elsewhere({ [field.key]: field.elsewhere }, heard);
    await opened.submit();
    return opened;
  };

  it.each([true, false])(
    'is not written over: both values are shown (the list has heard of it: %s)',
    async (heard) => {
      const { saved, over, router } = await conflict(heard);
      expect(over).toEqual([1]);
      expect(saved()).toMatchObject({ [field.key]: field.elsewhere, name: form.row.name });
      expect(has('changed-elsewhere')).toBe(true);
      expect(said('now')).toHaveLength(1);
      expect(said('now')[0]).toContain(field.shows);
      expect(said('mine')[0]).toContain(field.mine);
      expect(router.currentRoute.value.path).toBe(form.edit);
    },
  );

  it('is written once the person has seen the other value and keeps theirs', async () => {
    const { saved, over, writes, router } = await conflict(false);
    await answer('save-mine');
    expect(over).toEqual([1, 2]);
    expect(writes[1]).toMatchObject({ [field.key]: field.sent, name: 'Моё' });
    expect(saved()).toMatchObject({ [field.key]: field.sent, name: 'Моё' });
    expect(router.currentRoute.value.path).not.toBe(form.edit);
  });

  it('stays as it is when they take the other value, and the rest is saved', async () => {
    const { saved, writes, router } = await conflict(false);
    await answer('keep-theirs');
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual({ name: 'Моё' });
    expect(saved()).toMatchObject({ [field.key]: field.elsewhere, name: 'Моё' });
    expect(router.currentRoute.value.path).not.toBe(form.edit);
  });

  it('loses nothing typed when they go back to the form', async () => {
    const { writes, submit } = await conflict(false);
    await answer('back');
    expect(has('changed-elsewhere')).toBe(false);
    expect(shown(field)).toBe(field.mine);
    expect(nameOf(form)).toBe('Моё');
    expect(page().get('[data-testid="form-words"] [role="alert"]').text()).toBe(
      ru.errors.recordChanged,
    );
    await submit();
    expect(writes).toHaveLength(2);
    expect(has('changed-elsewhere')).toBe(true);
  });

  it('is saved without a question when somebody else changed something else', async () => {
    const { elsewhere, saved, submit, over } = await open(form, { versioned: true });
    await write(field, field.mine);
    await elsewhere({ name: 'С другого устройства' }, false);
    await submit();
    expect(over).toEqual([1, 2]);
    expect(has('changed-elsewhere')).toBe(false);
    expect(saved()).toMatchObject({ [field.key]: field.sent, name: 'С другого устройства' });
  });
});

/* 120 was typed for a year. By the month it would be twelve times as much, and nobody has said so. */
describe('an expense whose period was changed elsewhere while its amount is being changed', () => {
  const form = FORMS.find((f) => f.thing === 'an expense')!;
  const [amountField] = form.fields as [Field];
  const there = { period: 'monthly', billingDay: 9, billingMonth: null };
  const change = async () => {
    const opened = await open(form, { versioned: true });
    await write(amountField, '120');
    await opened.elsewhere(there);
    expect(at('expense-period').get('select').element.value).toBe('yearly');
    await opened.submit();
    expect(opened.saved()).toMatchObject({ ...there, amount: '100' });
    expect(said('now')).toHaveLength(4);
    return opened;
  };

  it('is written by the year, on its day, when they keep theirs', async () => {
    const { saved, writes } = await change();
    expect(said('mine')).toEqual([
      expect.stringContaining('120'),
      ru.expenses.period.yearly,
      '5',
      'март',
    ]);
    await answer('save-mine');
    const shown = { amount: '120', period: 'yearly', billingDay: 5, billingMonth: 3 };
    expect(writes[1]).toMatchObject(shown);
    expect(saved()).toMatchObject(shown);
  });

  it('stays as it is when they keep the present one', async () => {
    const { saved, writes } = await change();
    await answer('keep-theirs');
    expect(writes).toHaveLength(1);
    expect(saved()).toMatchObject({ ...there, amount: '100' });
  });
});

/*
 * The two ends of a period are two answers: whether it goes on is not said by
 * when it began. Only their order ties them, and that is said at the field.
 */
describe.each(
  FORMS.filter((f) => 'activeTo' in f.row).map((form) => ({
    form,
    thing: form.thing,
    start: form.fields.find((f) => f.key === 'activeFrom')!,
    end: form.fields.find((f) => f.key === 'activeTo')!,
  })),
)('$thing ended elsewhere while its start is being changed', ({ form, start, end }) => {
  const going = { ...form, row: { ...form.row, activeTo: null } };
  const problem = () => at(end.testId).text();

  it('stays ended', async () => {
    const { elsewhere, submit, writes } = await open(going);
    await write(start, '2026-02-02');
    await elsewhere({ activeTo: '2026-06-30' });
    expect([shown(start), shown(end)]).toEqual(['2026-02-02', '2026-06-30']);
    await submit();
    expect(writes).toEqual([{ activeFrom: '2026-02-02' }]);
  });

  it('stays ended even if the form has not heard of it', async () => {
    const { elsewhere, submit, writes } = await open(going);
    await write(start, '2026-02-02');
    await elsewhere({ activeTo: '2026-06-30' }, false);
    await submit();
    expect(writes).toEqual([{ activeFrom: '2026-02-02' }]);
  });

  it('says at the field that it would end before it begins', async () => {
    const { elsewhere, submit, writes } = await open(going);
    await write(start, '2026-08-08');
    await elsewhere({ activeTo: '2026-06-30' });
    await submit();
    expect(problem()).toContain(ru.errors.activePeriodInvalid);
    expect(writes).toEqual([]);
  });

  it('says so at the field when it is the server that knows of the end', async () => {
    const early = json({ code: 'active_period_invalid', message: '' }, 400);
    const { elsewhere, submit, writes } = await open(going, {
      answer: ({ activeFrom }) => (activeFrom === '2026-08-08' ? early : undefined),
    });
    await write(start, '2026-08-08');
    await elsewhere({ activeTo: '2026-06-30' }, false);
    await submit();
    expect(writes).toEqual([{ activeFrom: '2026-08-08' }]);
    /* The end is shown, or the reason would stand over an empty field. */
    expect([shown(start), shown(end)]).toEqual(['2026-08-08', '2026-06-30']);
    expect(problem()).toContain(ru.errors.activePeriodInvalid);
    expect(document.activeElement).toBe(control(end.testId).element);
    expect(page().find('[data-testid="form-words"] [role="alert"]').exists()).toBe(false);
    expect(page().get('form').text().split(ru.errors.activePeriodInvalid)).toHaveLength(2);

    await write(start, '2026-02-02');
    expect(problem()).not.toContain(ru.errors.activePeriodInvalid);
    await submit();
    expect(writes.at(-1)).toEqual({ activeFrom: '2026-02-02' });
  });

  it('is told above the button when both ends are the person’s', async () => {
    const { submit } = await open(going, {
      answer: () => json({ code: 'active_period_invalid', message: '' }, 400),
    });
    await write(start, '2026-02-02');
    await write(end, '2026-03-03');
    await submit();
    expect(page().get('[data-testid="form-words"] [role="alert"]').text()).toBe(
      ru.errors.activePeriodInvalid,
    );
  });
});

/* One device is enough: the answer to the last save came, the list after it did not. */
describe.each(FORMS)('$thing whose list could not be read again after a save', (form) => {
  it('opens its form on what was saved', async () => {
    const field = form.fields[0]!;
    const { submit, reopen, writes } = await open(form, { after: refused });
    await write(field, field.mine);
    await submit();
    expect(writes).toHaveLength(1);
    await reopen();
    expect(shown(field)).toBe(field.mine);
    await rename(form, 'Моё');
    await submit();
    expect(writes[1]).toEqual({ name: 'Моё' });
  });
});

describe.each(FORMS)('$thing opened from an old list in the cache', (form) => {
  it('shows what the server has once it answers', async () => {
    await open(form, { cached: { ...form.row, ...changedElsewhere(form) } });
    for (const field of form.fields)
      expect([field.testId, shown(field)]).not.toEqual([field.testId, field.shows]);
  });
});

/*
 * What cannot be read never reaches the form's values, so the record could write
 * right over it.
 */
describe.each(FORMS)('$thing with a field that cannot be read', (form) => {
  const amounts = form.fields.filter((f) => f.shows === '250');
  const optional = form.fields.filter((f) =>
    ['activeTo', 'targetDate', 'acquiredOn', 'purchasePrice', 'cardExpires'].includes(f.key),
  );
  const unreadable = [
    ...amounts.map((f) => ({ ...f, was: form.row[f.key] })),
    ...optional.map((f) => ({ ...f, was: null })),
  ];
  it.each(unreadable)('leaves $testId as it was typed over «$was»', async (field) => {
    const { elsewhere, submit, writes } = await open({
      ...form,
      row: { ...form.row, [field.key]: field.was },
    });
    const input = control(field.testId).element as HTMLInputElement;
    const isAmount = amounts.some((f) => f.key === field.key) || field.key === 'purchasePrice';
    if (isAmount) await control(field.testId).setValue('abc');
    else halfWrite(input, field.was === null ? 'keyup' : 'input');
    await settle();
    await elsewhere(changedElsewhere(form));
    expect(shown(field)).toBe(isAmount ? 'abc' : '');
    /* The currency beside it is the one it was typed in. */
    if (isAmount) expect(shown(form.fields.find((f) => f.kind === 'currency')!)).toBe('USD');
    await submit();
    expect(writes).toEqual([]);
    expect(page().find('form [aria-invalid="true"]').exists()).toBe(true);
  });
});

describe.each([
  { form: FORMS[2]!, button: 'expense-delete' },
  { form: FORMS[3]!, button: 'budget-delete' },
])('$form.thing deleted from its own form', ({ form, button }) => {
  const remove = async () => {
    await at(button).trigger('click');
    await settle();
    await at(`${button}-confirm`).trigger('click');
    await settle();
  };

  it('is not there any more even if the list could not be read again', async () => {
    const { reopen, writes } = await open(form, { after: refused });
    await remove();
    expect(writes).toHaveLength(1);
    await reopen();
    expect(page().find('form').exists()).toBe(false);
  });

  it('leaves on the answer, and does not say on the way out that it was not found', async () => {
    const { router } = await open(form, { after: () => new Promise(() => undefined) });
    const said: string[] = [];
    const watch = new MutationObserver(() => said.push(page().text()));
    watch.observe(document, { childList: true, subtree: true, characterData: true });
    await remove();
    watch.disconnect();
    /* The list is not read again yet: the record is off it by the answer alone. */
    expect(router.currentRoute.value.path).toBe('/plan');
    expect(said.length).toBeGreaterThan(0);
    expect(said.join()).not.toContain(ru.form.gone);
  });
});

describe('an account whose currency is settled elsewhere', () => {
  const form = FORMS[0]!;
  it('goes back to the currency it has, and does not send the one picked', async () => {
    const { elsewhere, submit, writes } = await open(form);
    const field = fieldOf(form, 'form-currency');
    await write(field, 'RUB');
    await rename(form, 'Моё');
    await elsewhere({ balance: '5', balanceRecordedAt: '2026-09-01T00:00:00.000Z' });
    expect(shown(field)).toBe('USD');
    await submit();
    expect(writes).toEqual([{ name: 'Моё' }]);
  });
});

describe.each(FORMS.filter((f) => ['/goals', '/assets'].includes(f.list)))(
  '$thing archived elsewhere',
  (form) => {
    it('is as good as deleted: nothing shows it again', async () => {
      const { elsewhere } = await open(form);
      await elsewhere({ archivedAt: '2026-09-01T00:00:00.000Z' });
      expect(page().find('form').exists()).toBe(false);
    });
  },
);

/* Whoever does not see the form go has only heard that the save began. */
describe.each(FORMS)('$thing saved', (form) => {
  /* What the test before has said is still there for a moment. */
  beforeEach(() => announce(''));

  it('is said once: in a toast of the form or to a screen reader', async () => {
    const said = mount(LiveAnnouncer);
    const { submit } = await open(form);
    await rename(form, 'Моё');
    await submit();
    /* The form goes with its screen, which is mounted alone here. */
    mounted?.unmount();
    mounted = undefined;
    await settle();
    const toasts = ['/goals', '/assets'].includes(form.list);
    expect(said.text()).toBe(toasts ? '' : ru.pending.saved);
    said.unmount();
  });

  it('is not said of a refusal', async () => {
    const said = mount(LiveAnnouncer);
    const { submit } = await open(form, { answer: refused });
    await rename(form, 'Моё');
    await submit();
    mounted?.unmount();
    mounted = undefined;
    await settle();
    expect(said.text()).not.toBe(ru.pending.saved);
    said.unmount();
  });
});
