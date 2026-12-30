import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, type VueWrapper } from '@vue/test-utils';
import { onlineManager, QueryClient } from '@tanstack/vue-query';
import type { Component } from 'vue';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { defaultQueryOptions } from '../src/app/query.js';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import RecordBalanceSheet from '../src/modules/accounts/ui/RecordBalanceSheet.vue';
import ExpenseSheet from '../src/modules/expenses/ui/ExpenseSheet.vue';
import InflowSheet from '../src/modules/income/ui/InflowSheet.vue';
import TransferSheet from '../src/modules/transfers/ui/TransferSheet.vue';
import { unsavedWrites } from '../src/shared/api/unsaved-writes.js';
import { OWNER_KEY } from '../src/shared/api/use-api.js';
import { clearClientCaches } from '../src/shared/cache/client-caches.js';
import { amountsSwitch } from './fixtures/hidden-amounts.js';
import { inflowDto, sourceDto, SOURCE_ID } from './fixtures/income.js';
import { acc, cur, json, mountAt } from './fixtures/income-mount.js';
import { idempotentServer } from './fixtures/idempotent-server.js';

/*
 * TASK-138, Q-7: once a new record is written the person is told what and where,
 * apart for the server, the device and a refusal, and can take it back.
 */
const { toast } = vi.hoisted(() => {
  let id = 0;
  return {
    toast: Object.assign(
      vi.fn(() => ++id),
      { dismiss: vi.fn() },
    ),
  };
});
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const USD = '33333333-3333-4333-8333-333333333333';
const EUR = '44444444-4444-4444-8444-444444444444';
const USD2 = '66666666-6666-4666-8666-666666666666';
const AT = '2026-09-01T00:00:00.000Z';
const uuid = (n: number) => `99999999-9999-4999-8999-${String(n).padStart(12, '0')}`;
const settle = async (turns = 20) => {
  for (let i = 0; i < turns; i++) await new Promise((done) => setTimeout(done));
};
const category = { id: uuid(500), name: 'Дом', icon: null, sortOrder: 0 };

let made = 0;
const makeServer = (): ReturnType<typeof idempotentServer> =>
  idempotentServer(
    ({ path, body }) => {
      const id = uuid(++made);
      if (path === '/income-sources') return { ...sourceDto, ...body, id };
      if (path === '/inflows')
        return { ...inflowDto, ...body, id, accountId: body.accountId ?? null };
      if (path === '/transfers')
        return {
          amountReceived: body.amountSent,
          occurredAt: AT,
          realisedRate: null,
          fee: null,
          ...body,
          id,
        };
      if (path === '/expenses')
        return {
          ...body,
          id,
          categoryId: category.id,
          categoryName: undefined,
          monthlyShare: body.amount,
        };
      return {
        ...body,
        id,
        accountId: path.split('/')[2],
        recordedAt: AT,
        origin: 'manual',
        transferId: null,
        inflowId: null,
      };
    },
    (path): Response | undefined => {
      if (path === '/me/currencies') return json(['USD', 'EUR'].map(cur));
      if (path === '/expense-categories') return json([category]);
      if (path === '/income-sources') return json([sourceDto]);
      if (path !== '/accounts') return undefined;
      /* An account holds what was last recorded on it, as on the server. */
      const last = server.rows(`/accounts/${USD}/balances`).at(-1);
      return json([
        acc(USD, 'USD', { name: 'Наличные', balance: last?.amount ?? '100' }),
        acc(EUR, 'EUR', { name: 'Вклад' }),
        acc(USD2, 'USD', { name: 'Карта' }),
      ]);
    },
  );
let server: ReturnType<typeof makeServer>;
let wrapper: VueWrapper;
let client: QueryClient;
let hidden: ReturnType<typeof amountsSwitch>;
const ask = vi.fn();
const realFetch = globalThis.fetch;

async function open(sheet: Component, props: object = {}) {
  const global = { provide: { [OWNER_KEY as unknown as string]: () => server.owner } };
  const mounted = await mountAt(
    sheet,
    '/',
    (...a) => server.fetch(...a),
    { props: { open: true, ...props }, global } as never,
    false,
    client,
  );
  wrapper = mounted.wrapper as unknown as VueWrapper;
  await settle();
}
beforeEach(() => {
  server = makeServer();
  client = new QueryClient({
    defaultOptions: {
      ...defaultQueryOptions,
      queries: { ...defaultQueryOptions.queries, retry: false },
    },
  });
  registerOfflineWrites(client, { fetch: (...a) => server.fetch(...a) }, () => server.owner);
  hidden = amountsSwitch(false, ask);
  toast.mockClear();
  toast.dismiss.mockClear();
  ask.mockClear();
});
afterEach(async () => {
  onlineManager.setOnline(true);
  wrapper.unmount();
  document.body.innerHTML = '';
  globalThis.fetch = realFetch;
  await clearClientCaches();
});

const body = () => new DOMWrapper(document.body);
const amount = () => body().get<HTMLInputElement>('[data-slot="quick-action-amount"] input');
const confirm = () => body().get<HTMLButtonElement>('[data-slot="quick-action-confirm"]');
const pick = (id: string, value: string) =>
  body().get(`[data-testid="${id}"] select`).setValue(value);
const type = (id: string, value: string) =>
  body().get(`[data-testid="${id}"] input`).setValue(value);
const save = async () => {
  confirm().element.click();
  await settle();
};
/** The toast as it stands now: its words are asked for when it is drawn. */
interface Said {
  title: string;
  what: string | undefined;
  action: { label: string; onClick: (e: object) => void } | undefined;
}
const said = (): Said[] =>
  (toast.mock.calls as unknown as [unknown, Record<string, unknown>?][]).map(([title, o]) => {
    const words = (x: unknown) =>
      typeof x === 'function' ? String((x as () => string)()).replaceAll('\u00a0', ' ') : x;
    return {
      title: words(title) as string,
      what: words(o?.description) as string | undefined,
      action: o?.action as Said['action'],
    };
  });
const undo = async () => {
  const event = { defaultPrevented: false, preventDefault: vi.fn() };
  said()
    .findLast((s) => s.action)!
    .action!.onClick(event);
  await settle(40);
  return event;
};

const kinds = [
  {
    kind: 'a balance',
    sheet: RecordBalanceSheet as Component,
    props: { accountId: USD },
    path: `/accounts/${USD}/balances`,
    fill: () => amount().setValue('250'),
    what: 'Остаток на счёте «Наличные»: $ 250,00',
    masked: 'Остаток на счёте «Наличные»',
    remove: (id: string) => `/balances/${id}`,
    tooLate: 'entry_not_latest',
  },
  {
    kind: 'a transfer',
    sheet: TransferSheet as Component,
    props: { fromAccountId: USD },
    path: '/transfers',
    fill: async () => {
      await amount().setValue('10');
      await pick('transfer-to', USD2);
    },
    what: 'Перевод Наличные → Карта: $ 10,00',
    masked: 'Перевод Наличные → Карта',
    remove: (id: string) => `/transfers/${id}`,
    tooLate: 'transfer_not_latest',
  },
  {
    kind: 'an inflow',
    sheet: InflowSheet as Component,
    props: { sourceId: SOURCE_ID },
    path: '/inflows',
    fill: async () => {
      await amount().setValue('500');
      await pick('inflow-account', USD);
    },
    what: 'Поступление Salary → Наличные: $ 500,00',
    masked: 'Поступление Salary → Наличные',
    remove: (id: string) => `/inflows/${id}`,
    tooLate: 'inflow_not_latest',
  },
  {
    kind: 'a regular expense',
    sheet: ExpenseSheet as Component,
    props: {},
    path: '/expenses',
    fill: async () => {
      await amount().setValue('45');
      await type('expense-name', 'Аренда');
      await type('expense-category', 'Дом');
    },
    what: 'Регулярный расход «Аренда»: € 45,00 каждый месяц',
    masked: 'Регулярный расход «Аренда», каждый месяц',
    remove: (id: string) => `/expenses/${id}`,
    tooLate: undefined,
  },
];
const journal = kinds.filter((k) => k.tooLate !== undefined);

describe.each(kinds)('$kind that is written', (k) => {
  const write = async () => {
    await open(k.sheet, k.props);
    await k.fill();
    await save();
  };
  const rows = () => server.rows(k.path);

  it('is told as recorded: what it was and where', async () => {
    await write();
    expect(rows()).toHaveLength(1);
    expect(said()).toMatchObject([
      { title: ru.written.title, what: k.what, action: { label: ru.written.undo } },
    ]);
  });

  it('names no amount while they are hidden, from the moment they are', async () => {
    await write();
    hidden.value = true;
    expect(said()[0]!.what).toBe(k.masked);
    expect(said()[0]!.what).not.toMatch(/\d|•/);
  });

  it('is not said to be recorded when the server refuses it', async () => {
    server.stop = () => json({ code: 'some_refusal', message: '' }, 422);
    await write();
    expect(rows()).toHaveLength(0);
    expect(said()).toHaveLength(1);
    expect(said()[0]).toMatchObject({ what: undefined, action: undefined });
    expect(said()[0]!.title).not.toBe(ru.written.title);
  });

  it('is taken back by «Undo», and said to be', async () => {
    await write();
    const id = rows()[0]!.id as string;
    await undo();
    expect(server.deletes).toEqual([k.remove(id)]);
    expect(rows()).toHaveLength(0);
    expect(said().at(-1)).toMatchObject({ title: ru.written.undone, action: undefined });
  });

  it('is taken back with its sheet gone, and once for two presses', async () => {
    await write();
    wrapper.unmount();
    const { action } = said()[0]!;
    const event = { preventDefault: vi.fn() };
    action!.onClick(event);
    action!.onClick(event);
    await settle(40);
    expect(server.deletes).toHaveLength(1);
    expect(rows()).toHaveLength(0);
  });

  it('written once more after that is a new record, with no question about the first', async () => {
    await write();
    await undo();
    wrapper.unmount();
    document.body.innerHTML = '';
    await write();
    expect(body().find('[data-testid="saved-before"]').exists()).toBe(false);
    expect(rows()).toHaveLength(1);
    expect(server.writes[0]!.key).not.toBe(server.writes[1]!.key);
    expect(said().at(-1)!.title).toBe(ru.written.title);
  });

  it('asks to show amounts before it is taken back, and stays on the screen', async () => {
    await write();
    hidden.value = true;
    const event = await undo();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(ask).toHaveBeenCalled();
    expect(server.deletes).toEqual([]);
    hidden.value = false;
    await undo();
    expect(rows()).toHaveLength(0);
  });

  it('is said to be there still when the server would not delete it', async () => {
    await write();
    server.refuse = () => json({ code: 'internal', message: '' }, 500);
    await undo();
    expect(rows()).toHaveLength(1);
    expect(said().at(-1)!.title).toBe(ru.written.undoFailed);
  });

  it('is neither gone nor there when the answer to the undo is lost', async () => {
    await write();
    server.refuse = () => new Response('', { status: 504 });
    await undo();
    /* A delete with no answer is asked for again first, with a pause between the tries. */
    await vi.waitFor(() => expect(said().at(-1)!.title).toBe(ru.offline.deleteUnknown), {
      timeout: 12_000,
    });
    /* With no connection nothing is said after it. */
    expect(toast.mock.calls.at(-1)).toMatchObject([expect.any(Function), { duration: 10_000 }]);
  }, 15_000);

  it('is not left on the screen for the next account', async () => {
    await write();
    const id = toast.mock.results[0]!.value as number;
    await clearClientCaches();
    expect(toast.dismiss).toHaveBeenCalledWith(id);
  });

  it('gives its place to the next press', async () => {
    await write();
    const id = toast.mock.results[0]!.value as number;
    wrapper.unmount();
    document.body.innerHTML = '';
    await write();
    expect(toast.dismiss).toHaveBeenCalledWith(id);
  });
});

describe.each(journal)('$kind', (k) => {
  it('cannot be undone once there is something newer, and that is what is said', async () => {
    await open(k.sheet, k.props);
    await k.fill();
    await save();
    server.refuse = () => json({ code: k.tooLate, message: '' }, 409);
    await undo();
    expect(server.rows(k.path)).toHaveLength(1);
    expect(said().at(-1)!.title).toBe(ru.written.undoTooLate);
    expect(unsavedWrites(client)).toEqual([]);
  });

  it('with no connection is kept on the device, not recorded, and goes out once', async () => {
    await open(k.sheet, k.props);
    await k.fill();
    onlineManager.setOnline(false);
    server.stop = () => {
      throw new TypeError('Failed to fetch');
    };
    confirm().element.click();
    confirm().element.click();
    await vi.waitFor(() => expect(said()).toHaveLength(1), { timeout: 5000 });
    expect(said()[0]).toEqual({ title: ru.offline.saved, what: k.what, action: undefined });
    expect(server.rows(k.path)).toHaveLength(0);
    const waits = toast.mock.results.at(-1)!.value;
    expect(toast.dismiss).not.toHaveBeenCalledWith(waits);

    server.stop = () => undefined;
    onlineManager.setOnline(true);
    /* «We will send it once there is a connection» is over, and lies on the notice of a refusal. */
    expect(toast.dismiss).toHaveBeenCalledWith(waits);
    await client.resumePausedMutations();
    await settle();
    expect(server.rows(k.path)).toHaveLength(1);
    expect(said()).toHaveLength(1);
  }, 15_000);

  it('undone with no connection says that the undo waits as well', async () => {
    await open(k.sheet, k.props);
    await k.fill();
    await save();
    onlineManager.setOnline(false);
    server.refuse = () => new TypeError('Failed to fetch');
    void undo();
    await vi.waitFor(() => expect(said().at(-1)!.title).toBe(ru.offline.deleted), {
      timeout: 5000,
    });
    expect(server.rows(k.path)).toHaveLength(1);

    server.refuse = () => undefined;
    onlineManager.setOnline(true);
    await client.resumePausedMutations();
    await settle();
    expect(server.rows(k.path)).toHaveLength(0);
  }, 15_000);
});

it('a balance its Spends go by is not undone: the words say why, and the button leads to its amount', async () => {
  await open(RecordBalanceSheet, { accountId: USD });
  await amount().setValue('250');
  await save();
  server.refuse = () => json({ code: 'balance_has_spends', message: '' }, 409);
  await undo();
  const last = said().at(-1)!;
  expect(last.title).toBe(ru.errors.balanceHasSpends);
  expect(last.action?.label).toBe('Исправить сумму');
  last.action!.onClick({});
  await settle();
  const { path, query } = wrapper.vm.$router.currentRoute.value;
  const [made] = server.rows(`/accounts/${USD}/balances`);
  expect([path, query]).toEqual([`/accounts/${USD}`, { correct: made!.id }]);
});

it('a balance undone leaves the account with what it held before', async () => {
  await open(RecordBalanceSheet, { accountId: USD });
  const held = () =>
    client.getQueryData<{ id: string; balance: string }[]>(['accounts'])?.find((a) => a.id === USD)
      ?.balance;
  await amount().setValue('250');
  await save();
  expect(held()).toBe('250');
  await undo();
  expect(held()).toBe('100');
});

it('a transfer between currencies is told by what left and what arrived', async () => {
  await open(TransferSheet, { fromAccountId: USD });
  await amount().setValue('116');
  await pick('transfer-to', EUR);
  await type('transfer-received', '98');
  await save();
  expect(said()[0]!.what).toBe('Перевод Наличные → Вклад: ушло $ 116,00, пришло € 98,00');
});

it('an inflow in another currency is told by what reached the account', async () => {
  await open(InflowSheet, { sourceId: SOURCE_ID });
  await amount().setValue('116');
  await pick('inflow-account', EUR);
  await type('inflow-credited', '98');
  await save();
  expect(said()[0]!.what).toBe('Поступление Salary → Вклад: $ 116,00, на счёт пришло € 98,00');
});

it('an inflow on no account says that it is on none', async () => {
  await open(InflowSheet, { sourceId: SOURCE_ID });
  await amount().setValue('116');
  await save();
  expect(said()[0]!.what).toBe('Поступление от «Salary»: $ 116,00. На счёт не зачислено.');
  hidden.value = true;
  expect(said()[0]!.what).toBe('Поступление от «Salary». На счёт не зачислено.');
});

it('explains why undo was refused when the source changed', async () => {
  await open(InflowSheet, { sourceId: SOURCE_ID });
  await amount().setValue('116');
  await save();
  server.refuse = () => json({ code: 'payday_undo_conflict', message: '' }, 409);
  await undo();
  expect(said().at(-1)!.title).toBe(
    'Источник изменился, поэтому отменить не получилось. Удалите поступление в списке.',
  );
});

it('undoing an inflow says that the source made with it stays', async () => {
  await open(InflowSheet);
  await pick('inflow-source', '__new__');
  await type('inflow-new-name', 'Подарок');
  await amount().setValue('50');
  await save();
  await undo();
  expect(server.rows('/income-sources')).toHaveLength(1);
  expect(server.rows('/inflows')).toHaveLength(0);
  expect(said().at(-1)).toMatchObject({
    title: ru.written.undone,
    what: 'Источник «Подарок» остался в списке.',
  });
});

it('an undo that takes long says that it is on its way', async () => {
  await open(RecordBalanceSheet, { accountId: USD });
  await amount().setValue('250');
  await save();
  const answer = Promise.withResolvers<void>();
  const now = server.fetch;
  server.fetch = async (path, init) => {
    if (init?.method === 'DELETE') await answer.promise;
    return now(path, init);
  };
  await undo();
  await vi.waitFor(() => expect(said().at(-1)!.title).toBe(ru.written.undoing));
  const waiting = toast.mock.results.at(-1)!.value as number;
  answer.resolve();
  await settle(40);
  expect(toast.dismiss).toHaveBeenCalledWith(waiting);
  expect(said().at(-1)!.title).toBe(ru.written.undone);
});

it('a change of a saved record is not told: it is seen where it stands', async () => {
  await open(RecordBalanceSheet, { accountId: USD });
  await amount().setValue('100');
  await save();
  wrapper.unmount();
  document.body.innerHTML = '';
  toast.mockClear();
  const entry = { ...server.rows(`/accounts/${USD}/balances`)[0] };
  await open(RecordBalanceSheet, { accountId: USD, entry });
  await amount().setValue('120');
  await save();
  expect(server.rows(`/accounts/${USD}/balances`)).toMatchObject([{ amount: '120' }]);
  expect(said()).toEqual([]);
});

it('says the same in English, name for name', () => {
  expect(Object.keys(en.written)).toEqual(Object.keys(ru.written));
});
