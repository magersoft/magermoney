import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';
import { defineComponent, h, ref, type Component } from 'vue';
import type { Router } from 'vue-router';
import QuickActions from '../src/app/QuickActions.vue';
import { RecurringExpense } from './fixtures/expense-sheet';
import RecordBalanceSheet from '../src/modules/accounts/ui/RecordBalanceSheet.vue';
import ValuationSheet from '../src/modules/assets/ui/ValuationSheet.vue';
import ManualRateSheet from '../src/modules/rates/ui/ManualRateSheet.vue';
import { lateAnswers } from '../src/shared/api/late-answers.js';
import ru from '../src/locales/ru.json';
import { inflowDto, sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';
import { said } from './fixtures/toasts.js';
import { typedBody } from './fixtures/typed-body.js';

/*
 * TASK-152. One press, one record: the button of a sheet is held from the press
 * until the sheet has gone, and a repeat after a failure writes only what is
 * not written yet, under the key it had. The forms of the entities are asked the
 * same in `entity-forms.test.ts`.
 */
const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const USD = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const NEW_SOURCE = '77777777-7777-4777-8777-777777777777';
const AT = '2026-09-01T00:00:00.000Z';

const task = () => new Promise((done) => setTimeout(done));

interface Write {
  path: string;
  key: string | null;
  body: Record<string, unknown>;
}
let writes: Write[];
/** What the server says to a write instead of taking it. */
let refuse: (write: Write, n: number) => Response | undefined;
let wrapper: VueWrapper;
let router: Router;

function answer({ path, body }: Write): Response {
  const saved = (rest: object) => json({ id: OTHER, note: null, ...body, ...rest }, 201);
  if (path === '/income-sources') return json({ ...sourceDto, ...body, id: NEW_SOURCE }, 201);
  if (path === '/inflows') return json({ ...inflowDto, ...body }, 201);
  if (path.endsWith('/balances'))
    return saved({ accountId: USD, recordedAt: AT, origin: 'manual', transferId: null });
  if (path === '/transfers')
    return saved({ amountReceived: '10', occurredAt: AT, realisedRate: null, fee: null });
  if (path === '/expenses') return saved({ categoryId: USD });
  if (path.endsWith('/valuations')) return saved({ assetId: USD });
  return saved({ quote: 'USD', source: 'manual' });
}
const routes = apiOf((path, init) => {
  if (init?.method && init.method !== 'GET') {
    const write = {
      path,
      key: new Headers(init.headers).get('idempotency-key'),
      body: typedBody(init.body),
    };
    writes.push(write);
    return refuse(write, writes.length) ?? answer(write);
  }
  if (path === '/accounts') return json([acc(USD, 'USD'), acc(OTHER, 'USD')]);
  if (path === '/income-sources') return json([sourceDto]);
  return undefined;
});
/* An answer takes its time, so that there is a moment to press in before it and after it. */
const fetch: typeof routes = async (path, init) => {
  const answered = await routes(path, init);
  if (init?.method && init.method !== 'GET') for (let i = 0; i < 3; i++) await task();
  return answered;
};
const mountSheet = async (sheet: Component, props: object, client?: QueryClient) => {
  const mounted = await mountAt(sheet, '/', fetch, { props } as never, false, client);
  wrapper = mounted.wrapper as unknown as VueWrapper;
  router = mounted.router;
  await flushPromises();
};

beforeEach(() => {
  writes = [];
  refuse = () => undefined;
  toast.mockClear();
  toast.error.mockClear();
});
afterEach(() => {
  wrapper.unmount();
  document.body.innerHTML = '';
});

const body = () => new DOMWrapper(document.body);
const control = (id: string, what = 'input') => body().get(`[data-testid="${id}"] ${what}`);
const amount = () => body().get('[data-slot="quick-action-amount"] input');
const confirm = () => body().find<HTMLButtonElement>('[data-slot="quick-action-confirm"]');
const gateway = () => new Response('Gateway Timeout', { status: 504 });

/** The balance of one account, with a parent that closes the sheet when told to, as an account's page does. */
const OneBalance = defineComponent({
  props: { open: Boolean },
  setup(props) {
    const shown = ref(props.open);
    return () =>
      h(RecordBalanceSheet, {
        accountId: USD,
        open: props.open && shown.value,
        'onUpdate:open': (v: boolean) => (shown.value = v),
      });
  },
});

const KINDS: { kind: string; sheet?: Component; paths: string[]; fill: () => Promise<unknown> }[] =
  [
    {
      kind: 'balance',
      sheet: OneBalance,
      paths: [`/accounts/${USD}/balances`],
      fill: () => Promise.resolve(),
    },
    {
      kind: 'transfer',
      paths: ['/transfers'],
      fill: async () => {
        await control('transfer-from', 'select').setValue(USD);
        await control('transfer-to', 'select').setValue(OTHER);
      },
    },
    {
      kind: 'inflow',
      paths: ['/income-sources', '/inflows'],
      fill: async () => {
        await control('inflow-source', 'select').setValue('__new__');
        await control('inflow-new-name').setValue('Подарок');
      },
    },
    {
      kind: 'expense',
      sheet: RecurringExpense,
      paths: ['/expenses'],
      fill: async () => {
        await control('expense-name').setValue('Аренда');
        await control('expense-category').setValue('Жильё');
      },
    },
  ];
let client: QueryClient | undefined;
async function open(kind: (typeof KINDS)[number], client?: QueryClient) {
  await mountSheet(kind.sheet ?? QuickActions, { open: true }, client);
  if (!kind.sheet) {
    await body().get(`[data-testid="segment-${kind.kind}"]`).trigger('click');
    await vi.waitFor(() =>
      expect(body().find(`[data-testid="${kind.kind}-form"]`).exists()).toBe(true),
    );
  }
  await flushPromises();
  await kind.fill();
  await amount().setValue('10');
}
const save = async () => {
  confirm().element.click();
  for (let i = 0; i < 20; i++) await task();
};

describe.each(KINDS)('the sheet of $kind', (kind) => {
  it('writes once however often its button is pressed', async () => {
    await open(kind);
    for (let i = 0; i < 40 && confirm().exists(); i++) {
      confirm().element.click();
      confirm().element.click();
      await task();
    }
    expect(confirm().exists()).toBe(false);
    expect(writes.map((w) => w.path)).toEqual(kind.paths);
  });

  it('says it may have been saved when no answer came, and repeats under the same key', async () => {
    await open(kind);
    const last = kind.paths.at(-1)!;
    let lost = 0;
    refuse = ({ path }) => (path === last && lost++ === 0 ? gateway() : undefined);
    await save();
    expect(said(toast)).toContain(ru.offline.unanswered);
    expect(confirm().element.disabled).toBe(false);

    await save();
    expect(confirm().exists()).toBe(false);
    expect(writes.map((w) => w.path)).toEqual([...kind.paths, last]);
    const [first, second] = writes.filter((w) => w.path === last);
    expect(first!.key).toBeTruthy();
    expect(second!.key).toBe(first!.key);
    expect(second!.body).toEqual(first!.body);
  });
});

/** What the server answers to a key it has already written something else under. */
const reused = (saved: object) =>
  json({ code: 'idempotency_key_reused', message: '', saved: { id: OTHER, ...saved } }, 422);
const answerTo = async (what: 'back' | 'open' | 'another') => {
  await body().get(`[data-testid="saved-before-${what}"]`).trigger('click');
  for (let i = 0; i < 20; i++) await task();
};

describe.each([
  { kind: KINDS[0]!, saved: { accountId: OTHER }, at: `/accounts/${OTHER}` },
  { kind: KINDS[1]!, saved: {}, at: '/transfers' },
  {
    kind: KINDS[2]!,
    saved: { incomeSourceId: NEW_SOURCE, accountId: null },
    at: `/plan/income/${NEW_SOURCE}`,
  },
  { kind: KINDS[3]!, saved: {}, at: `/plan/expenses/${OTHER}/edit` },
])('the sheet of $kind.kind, changed after a lost answer', ({ kind, saved, at }) => {
  const last = kind.paths.at(-1)!;
  async function changed() {
    await open(kind);
    refuse = (write) => {
      if (write.path !== last) return undefined;
      const tries = writes.filter((w) => w.path === last);
      if (tries.length === 1) return gateway();
      return write.key === tries[0]!.key ? reused(saved) : undefined;
    };
    await save();
    await amount().setValue('20');
    await save();
    toast.mockClear();
  }
  const keys = () => new Set(writes.filter((w) => w.path === last).map((w) => w.key)).size;

  it('asks again at every press and writes nothing by itself', async () => {
    await changed();
    await answerTo('back');
    await save();
    expect(body().find('[data-testid="saved-before"]').exists()).toBe(true);
    expect(keys()).toBe(1);
  });

  it('closes and goes to the one that is saved', async () => {
    await changed();
    await answerTo('open');
    expect(confirm().exists()).toBe(false);
    expect(router.currentRoute.value.path).toBe(at);
    expect(keys()).toBe(1);
  });

  it('writes one more when the person says so', async () => {
    await changed();
    await answerTo('another');
    expect(confirm().exists()).toBe(false);
    expect(keys()).toBe(2);
    expect(writes.at(-1)!.body).toMatchObject(
      kind.kind === 'transfer' ? { amountSent: '20' } : { amount: '20' },
    );
    expect(writes.filter((w) => w.path === '/income-sources').length).toBeLessThan(2);
  });
});

describe('opened again', () => {
  it('a sheet writes the next record, under a key of its own', async () => {
    await mountSheet(RecordBalanceSheet, { accountId: USD, open: true });
    await amount().setValue('10');
    await save();
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    await flushPromises();
    await amount().setValue('20');
    await save();
    expect(writes).toHaveLength(2);
    expect(writes[1]!.key).not.toBe(writes[0]!.key);
  });
});

describe('a sheet that stays until its parent closes it', () => {
  it.each([
    {
      what: 'a valuation',
      sheet: ValuationSheet,
      props: { open: true, assetId: USD, currency: 'USD', scale: 2 },
      fill: () => amount().setValue('10'),
    },
    {
      what: 'a rate',
      sheet: ManualRateSheet,
      props: { open: true, base: 'EUR' },
      fill: () => amount().setValue('1,2'),
    },
  ])('writes $what once', async ({ sheet, props, fill }) => {
    await mountSheet(sheet, props);
    await fill();
    for (let i = 0; i < 20; i++) {
      confirm().element.click();
      await task();
    }
    expect(writes).toHaveLength(1);
  });
});

/*
 * TASK-212. The answer to a repeat is not news, so its list is read first. Where that
 * cannot be, the app says that the record is saved and when the list will have it.
 */
describe.each([
  {
    what: 'an expense',
    list: ['expenses'],
    fill: () => open(KINDS[3]!, client),
  },
  {
    what: 'a valuation',
    list: ['assets', USD, 'valuations'],
    fill: async () => {
      const props = { open: true, assetId: USD, currency: 'USD', scale: 2 };
      await mountSheet(ValuationSheet, props, client);
      await amount().setValue('10');
    },
  },
])('$what that a repeat has confirmed', ({ list, fill }) => {
  const save = async (read: () => Promise<object[]>) => {
    lateAnswers.value = [];
    toast.success.mockClear();
    client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryDefaults(list, { queryFn: read });
    client.setQueryData(list, []);
    refuse = (write) => {
      const again = answer(write);
      again.headers.set('Idempotent-Replayed', 'true');
      return again;
    };
    await fill();
    confirm().element.click();
    for (let i = 0; i < 20; i++) await task();
    expect(writes).toHaveLength(1);
    return [...said(toast), ...said(toast.success)];
  };

  it('is told by the app alone while its list is not read', async () => {
    expect(await save(() => Promise.reject(new Error()))).toEqual([]);
    expect(lateAnswers.value).toHaveLength(1);
    expect(lateAnswers.value[0]!.unlisted!.value).toBe(true);
  });

  it('is told by its sheet once the list is read', async () => {
    expect(await save(() => Promise.resolve([]))).toHaveLength(1);
    expect(lateAnswers.value).toEqual([]);
  });
});
