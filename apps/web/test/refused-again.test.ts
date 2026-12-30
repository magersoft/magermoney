import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, type VueWrapper } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';
import type { Component } from 'vue';
import RecordBalanceSheet from '../src/modules/accounts/ui/RecordBalanceSheet.vue';
import ValuationSheet from '../src/modules/assets/ui/ValuationSheet.vue';
import InflowSheet from '../src/modules/income/ui/InflowSheet.vue';
import TransferSheet from '../src/modules/transfers/ui/TransferSheet.vue';
import { UnsavedNotice } from '../src/modules/unsaved/index.js';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import ru from '../src/locales/ru.json';
import refusals from '../src/locales/unsaved.ru.json';
import { UNSAVED_KEY, unsavedWrites, type UnsavedWrite } from '../src/shared/api/unsaved-writes.js';
import { OWNER_KEY } from '../src/shared/api/use-api.js';
import { clearClientCaches } from '../src/shared/cache/client-caches.js';
import { inflowDto, sourceDto } from './fixtures/income.js';
import { acc, json, mountAt } from './fixtures/income-mount.js';
import { idempotentServer } from './fixtures/idempotent-server.js';

/*
 * TASK-152, after the second review. A sheet that stays mounted is opened for one
 * record after another, and what became of one says nothing of the next.
 */
const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const USD = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const AT = '2026-09-01T00:00:00.000Z';
const uuid = (n: number) => `99999999-9999-4999-8999-${String(n).padStart(12, '0')}`;
const task = () => new Promise((done) => setTimeout(done));
const settle = async () => {
  for (let i = 0; i < 20; i++) await task();
};

const makeServer = () =>
  idempotentServer(
    ({ path, body }, n) => {
      const id = uuid(n);
      if (path === '/inflows') return { ...inflowDto, ...body, id };
      if (path.endsWith('/balances'))
        return {
          id,
          ...body,
          accountId: path.split('/')[2],
          recordedAt: AT,
          origin: 'manual',
          transferId: null,
        };
      if (path === '/transfers')
        return { id, amountReceived: '10', occurredAt: AT, realisedRate: null, fee: null, ...body };
      return { id, assetId: USD, note: null, ...body };
    },
    (path) => {
      if (path === '/accounts') return json([acc(USD, 'USD'), acc(OTHER, 'USD')]);
      if (path === '/income-sources') return json([sourceDto]);
      return undefined;
    },
  );
let server: ReturnType<typeof makeServer>;
let wrapper: VueWrapper;
let client: QueryClient;
const realFetch = globalThis.fetch;

async function mountSheet(sheet: Component, props: object = {}) {
  const global = { provide: { [OWNER_KEY as unknown as string]: () => server.owner } };
  const mounted = await mountAt(
    sheet,
    '/',
    server.fetch,
    { props, global } as never,
    false,
    client,
  );
  wrapper = mounted.wrapper as unknown as VueWrapper;
  await settle();
}
beforeEach(() => {
  server = makeServer();
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  toast.mockClear();
  toast.dismiss.mockClear();
});
afterEach(async () => {
  wrapper.unmount();
  document.body.innerHTML = '';
  globalThis.fetch = realFetch;
  await clearClientCaches();
});

const body = () => new DOMWrapper(document.body);
const amount = () => body().get<HTMLInputElement>('[data-slot="quick-action-amount"] input');
const confirm = () => body().find<HTMLButtonElement>('[data-slot="quick-action-confirm"]');
const question = () => body().find('[data-testid="saved-before"]');
const answerTo = async (what: 'back' | 'open' | 'another') => {
  await body().get(`[data-testid="saved-before-${what}"]`).trigger('click');
  await settle();
};
const save = async () => {
  confirm().element.click();
  await settle();
};
const lose = (path: string) =>
  (server.lose = (write) => (write.path === path ? new Response('', { status: 504 }) : undefined));
const hear = () => (server.lose = () => undefined);

const balances = `/accounts/${USD}/balances`;
const pick = (id: string, value: string) =>
  body().get(`[data-testid="${id}"] select`).setValue(value);

describe.each([
  {
    what: 'a balance',
    sheet: RecordBalanceSheet as Component,
    props: { accountId: USD },
    path: balances,
    fill: async () => undefined,
  },
  {
    what: 'a transfer',
    sheet: TransferSheet as Component,
    props: { fromAccountId: USD },
    path: '/transfers',
    fill: () => pick('transfer-to', OTHER),
  },
  {
    what: 'an inflow',
    sheet: InflowSheet as Component,
    props: { sourceId: sourceDto.id },
    path: '/inflows',
    fill: async () => undefined,
  },
  {
    what: 'a valuation',
    sheet: ValuationSheet as Component,
    props: { assetId: USD, currency: 'USD', scale: 2 },
    path: `/assets/${USD}/valuations`,
    fill: async () => undefined,
  },
])('a sheet that stays mounted, opened again: $what', ({ sheet, props, path, fill }) => {
  const enter = async (value: string) => {
    await fill();
    await amount().setValue(value);
  };
  const reopen = async () => {
    await wrapper.setProps({ open: false });
    await settle();
    await wrapper.setProps({ open: true });
    await settle();
  };
  async function lost() {
    await mountSheet(sheet, { ...props, open: true });
    await enter('10');
    lose(path);
    await save();
    hear();
  }

  it('does not ask about the last record before anything is pressed', async () => {
    await lost();
    await enter('20');
    await save();
    expect(question().exists()).toBe(true);
    await answerTo('back');
    await reopen();
    expect(question().exists()).toBe(false);
    expect(amount().element.value).not.toMatch(/20/);
  });

  /* Without a new intent the server would answer it with the record before, and the sheet would close. */
  it('never passes the record before off as what was written now', async () => {
    await lost();
    await reopen();
    await enter('10');
    await save();
    expect(question().text()).toContain(ru.form.savedBefore.same);
    expect(confirm().exists()).toBe(true);
    expect(server.rows(path)).toHaveLength(1);
  });

  it('is not closed by an answer about the record before', async () => {
    await mountSheet(sheet, { ...props, open: true });
    await enter('10');
    let arrive!: () => void;
    const late = new Promise<void>((resolve) => (arrive = resolve));
    server.wait = () => late;
    await save();
    server.wait = () => undefined;
    await reopen();
    await enter('20');
    arrive();
    await settle();
    expect(wrapper.emitted('update:open') ?? []).toEqual([]);
    expect(amount().element.value).toMatch(/20/);
    /* And the button is not held by it any longer. */
    await save();
    expect(server.rows(path)).toHaveLength(2);
  });
});

describe('the writes the server refused, put right one after another', () => {
  const FIRST = '10000000-0000-4000-8000-000000000001';
  const SECOND = '20000000-0000-4000-8000-000000000002';
  const KINDS = [
    {
      kind: 'transfer',
      mutationKey: ['transfers', 'create'],
      path: '/transfers',
      vars: (value: string) => ({
        input: { fromAccountId: USD, toAccountId: OTHER, amountSent: value, note: null },
      }),
      sent: 'amountSent',
    },
    {
      kind: 'inflow',
      mutationKey: ['inflows', 'create'],
      path: '/inflows',
      vars: (value: string) => ({
        input: {
          incomeSourceId: sourceDto.id,
          amount: value,
          currency: 'USD',
          receivedOn: '2026-12-20',
          note: null,
        },
      }),
      sent: 'amount',
    },
    {
      kind: 'balance',
      mutationKey: ['accounts', 'record-balance'],
      path: balances,
      vars: (value: string) => ({ id: USD, input: { amount: value, note: null } }),
      sent: 'amount',
    },
  ];
  type Kind = (typeof KINDS)[number];

  const listed = () => unsavedWrites(client).map((w) => w.id);
  async function mountNotice({ mutationKey, vars }: Kind) {
    registerOfflineWrites(client, { fetch: server.fetch }, () => server.owner);
    const refused = (id: string, key: string, value: string): UnsavedWrite => ({
      id,
      mutationKey,
      variables: { ownerId: server.owner, idempotencyKey: key, ...vars(value) },
      status: 409,
      code: 'refused',
      madeAt: 1,
      refusedAt: 2,
    });
    client.setQueryData(UNSAVED_KEY, [refused('w1', FIRST, '11'), refused('w2', SECOND, '12')]);
    await mountSheet(UnsavedNotice as Component);
  }
  const act = async (id: string, what: 'fix' | 'retry') => {
    if (!body().find('[data-testid="unsaved-sheet"]').exists())
      await body().get('[data-testid="unsaved-notice"]').trigger('click');
    await settle();
    await body().get(`[data-testid="unsaved-${what}-${id}"]`).trigger('click');
    await settle();
  };
  const close = async () => {
    await body().get('[data-slot="quick-action-close"]').trigger('click');
    await settle();
  };
  async function firstLost(kind: Kind) {
    await mountNotice(kind);
    await act('w1', 'fix');
    lose(kind.path);
    await save();
    hear();
  }

  it.each(KINDS)('does not ask over one $kind about another, nor let it go', async (kind) => {
    await firstLost(kind);
    await amount().setValue('15');
    await save();
    expect(question().exists()).toBe(true);
    await answerTo('back');
    await close();

    await act('w2', 'fix');
    expect(amount().element.value).toMatch(/12/);
    expect(question().exists()).toBe(false);
    expect(listed()).toEqual(['w1', 'w2']);
    await save();
    expect(listed()).toEqual(['w1']);
    expect(server.rows(kind.path).map((row) => row[kind.sent])).toEqual(['11', '12']);
  });

  it.each(KINDS)('lets go of the $kind an answer is about, not the one open now', async (kind) => {
    await mountNotice(kind);
    await act('w1', 'fix');
    let arrive!: () => void;
    const late = new Promise<void>((resolve) => (arrive = resolve));
    server.wait = () => late;
    await save();
    server.wait = () => undefined;
    await close();
    await act('w2', 'fix');
    arrive();
    await settle();
    expect(listed()).toEqual(['w2']);
    expect(amount().element.value).toMatch(/12/);
    expect(server.rows(kind.path)).toHaveLength(1);
  });

  it.each(KINDS)(
    'keeps one key for one $kind while nobody knows what became of it',
    async (kind) => {
      await firstLost(kind);
      await close();
      await act('w1', 'retry');
      expect(listed()).toEqual(['w2']);
      expect(server.writes.map((w) => w.key)).toEqual([FIRST, FIRST]);
      expect(server.rows(kind.path)).toHaveLength(1);
    },
  );

  it('does not write twice an inflow an earlier release parked without its currency', async () => {
    const inflow = KINDS.find((k) => k.kind === 'inflow')!;
    const vars = (amount: string) => ({
      input: { incomeSourceId: sourceDto.id, amount, note: null },
    });
    await firstLost({ ...inflow, vars } as Kind);
    await close();
    // The form has said the currency since, so the bare one is another write under the same key.
    await act('w1', 'retry');
    expect(listed()).toEqual(['w1', 'w2']);
    expect(server.rows(inflow.path)).toHaveLength(1);
    await act('w1', 'fix');
    await save();
    expect(listed()).toEqual(['w2']);
    expect(server.rows(inflow.path)).toHaveLength(1);
  });

  it.each(KINDS)('is the same $kind when it is put right a second time', async (kind) => {
    await firstLost(kind);
    await close();
    await act('w1', 'fix');
    await save();
    expect(question().exists()).toBe(false);
    expect(listed()).toEqual(['w2']);
    expect(server.rows(kind.path)).toHaveLength(1);
  });

  it.each(KINDS)('says that a changed $kind is saved, and where to go on', async (kind) => {
    await mountNotice(kind);
    await act('w1', 'fix');
    await amount().setValue('15');
    lose(kind.path);
    await save();
    hear();
    await close();
    await act('w1', 'retry');
    expect(server.rows(kind.path)).toHaveLength(1);
    expect(body().get('[data-testid="unsaved-row-w1"]').text()).toContain(
      refusals.unsaved.reason.savedOtherwise,
    );

    await act('w1', 'fix');
    await save();
    expect(question().exists()).toBe(true);
    await answerTo('another');
    expect(listed()).toEqual(['w2']);
    expect(server.rows(kind.path).map((row) => row[kind.sent])).toEqual(['15', '11']);
  });
});
