import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, effectScope, type App } from 'vue';
import {
  QueryClient,
  VueQueryPlugin,
  dehydrate,
  hydrate,
  onlineManager,
  type DehydratedState,
} from '@tanstack/vue-query';
import type { AccountDto, BalanceEntryDto, InflowDto, TransferDto } from '@magermoney/contracts';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { defaultQueryOptions } from '../src/app/query.js';
import { unsavedWrites, watchUnsavedWrites } from '../src/shared/api/unsaved-writes.js';
import { API_KEY, OWNER_KEY } from '../src/shared/api/use-api.js';
import { useQuickSpend } from '../src/modules/spends/application/use-quick-spend';
import { seenOf } from '../src/modules/spends/application/spend-on-account';
import { useAccounts } from '../src/modules/accounts/application/use-accounts.js';
import {
  useDeleteBalance,
  useEditBalance,
  useRecordBalance,
} from '../src/modules/accounts/application/use-record-balance.js';
import { useInflows } from '../src/modules/income/application/use-inflows.js';
import {
  useCreateInflow,
  useDeleteInflow,
  useUpdateInflow,
} from '../src/modules/income/application/use-inflow-mutations.js';
import { useTransfers } from '../src/modules/transfers/application/use-transfers.js';
import {
  useCreateTransfer,
  useDeleteTransfer,
  useUpdateTransfer,
} from '../src/modules/transfers/application/use-transfer-mutations.js';

/*
 * One person with one phone is never asked what has come to an account since they wrote
 * a balance: all of it is their own (ADR 0008). The web's own writes meet the API's own
 * rules here, in one process and with nothing made up between them, along random chains
 * of what a person does with the network lost, slow or there.
 *
 * The API is loaded by its path: this is the one test that needs the two together, and
 * neither may depend on the other.
 */
interface Api {
  request: (path: string, init?: RequestInit) => Promise<Response>;
}
const API = new URL('../../api', import.meta.url).pathname;
const OWNER = '11111111-1111-4111-8111-111111111111';
const SECRET = 'test-secret-test-secret-test-secret-1234';
async function startApi(): Promise<(path: string, init?: RequestInit) => Promise<Response>> {
  const [{ createApp: build }, { testDeps }, { signTestToken }] = (await Promise.all([
    import(/* @vite-ignore */ `${API}/src/app.ts`),
    import(/* @vite-ignore */ `${API}/test/helpers/deps.ts`),
    import(/* @vite-ignore */ `${API}/test/helpers/token.ts`),
  ])) as [
    { createApp: (deps: unknown) => Api },
    { testDeps: (over: object) => unknown },
    { signTestToken: (uid: string, secret: string) => Promise<string> },
  ];
  const api = build(testDeps({ jwtSecret: SECRET }));
  return async (path, init) => {
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Bearer ${await signTestToken(OWNER, SECRET)}`);
    headers.set('content-type', 'application/json');
    return api.request(path, { ...init, headers });
  };
}

/** Mulberry32: the same chain for the same number, so that a failure can be run again. */
function dice(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const upTo = (n: number) => Math.floor(next() * n);
  return {
    upTo,
    chance: (p: number) => next() < p,
    of: <T>(list: readonly T[]) => list[upTo(list.length)]!,
  };
}

const START = Date.parse('2026-12-10T09:00:00.000Z');
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const task = () => new Promise((r) => setTimeout(r));
const tasks = async (n: number) => {
  for (let i = 0; i < n; i += 1) await task();
};

/** What it is waited for depends on a file being loaded, and a busy machine takes its time. */
const soon = { timeout: 10_000 };

const undo: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  for (const f of undo.splice(0)) f();
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function phone() {
  const api = await startApi();
  /** Held on the way there: the person goes on while it is. */
  let gates: (() => void)[] = [];
  let slow = false;
  const fetch = async (path: string, init?: RequestInit) => {
    if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
    if (slow && init?.method && init.method !== 'GET')
      await new Promise<void>((free) => gates.push(free));
    return api(path, init);
  };
  const make = async <T>(path: string, body: object) =>
    (await (await api(path, { method: 'POST', body: JSON.stringify(body) })).json()) as T;
  const account = (name: string, amount: string) =>
    make<{ id: string }>('/accounts', {
      name,
      bank: 'Bank',
      country: 'PT',
      kind: 'bank_account',
      isSpending: true,
      currency: 'EUR',
      openingBalance: { amount, recordedAt: '2026-12-01T00:00:00.000Z' },
    });
  const east = (await account('East', '900')).id;
  const west = (await account('West', '5000')).id;
  const source = (
    await make<{ id: string }>('/income-sources', {
      name: 'Wages',
      grossAmount: '100',
      currency: 'EUR',
      activeFrom: '2026-01-01',
    })
  ).id;
  later(60_000);

  function open(stored?: DehydratedState) {
    /* What was put off wakes up with the network even after `clear`, and would send the same
     * writes once more, past their queue. An app that is closed sends nothing. */
    let closed = false;
    const send: typeof fetch = (path, init) =>
      closed ? new Promise<never>(() => undefined) : fetch(path, init);
    const qc = new QueryClient({
      defaultOptions: {
        ...defaultQueryOptions,
        queries: { ...defaultQueryOptions.queries, retryDelay: 0 },
        mutations: { ...defaultQueryOptions.mutations, retryDelay: 0 },
      },
    });
    qc.mount();
    registerOfflineWrites(qc, { fetch: send }, () => OWNER);
    const unwatch = watchUnsavedWrites(qc, () => OWNER);
    if (stored) hydrate(qc, stored);
    const host: App = createApp({});
    host.use(VueQueryPlugin, { queryClient: qc });
    host.provide(API_KEY, { fetch: send });
    host.provide(OWNER_KEY, () => OWNER);
    const scope = effectScope();
    const screen = host.runWithContext(() =>
      scope.run(() => ({
        accounts: useAccounts().accounts,
        inflows: useInflows({}).dtos,
        transfers: useTransfers().transfers,
        balance: useRecordBalance(),
        purchase: useQuickSpend(),
        editBalance: useEditBalance(),
        deleteBalance: useDeleteBalance(),
        inflow: useCreateInflow(),
        editInflow: useUpdateInflow(),
        deleteInflow: useDeleteInflow(),
        transfer: useCreateTransfer(),
        editTransfer: useUpdateTransfer(),
        deleteTransfer: useDeleteTransfer(),
      }))!,
    );
    const close = () => {
      closed = true;
      scope.stop();
      unwatch();
      qc.unmount();
      qc.clear();
    };
    undo.push(close);
    return { qc, screen, close };
  }
  let app = open();
  const pending = () =>
    app.qc
      .getMutationCache()
      .getAll()
      .filter((m) => m.state.status === 'pending').length;
  const free = () => {
    for (const go of gates.splice(0)) go();
  };
  return {
    api,
    ids: { east, west, source },
    screen: () => app.screen,
    unsaved: () => unsavedWrites(app.qc),
    held: async (id: string) =>
      ((await (await api('/accounts')).json()) as AccountDto[]).find((a) => a.id === id)!.balance,
    journal: async (id: string) =>
      (await (await api(`/accounts/${id}/balances`)).json()) as BalanceEntryDto[],
    network(mode: 'there' | 'slow' | 'lost') {
      slow = mode === 'slow';
      onlineManager.setOnline(mode !== 'lost');
      if (mode !== 'slow') free();
    },
    free,
    /** So many writes are put off until there is a network: only those outlive a restart as they are. */
    parked: (n: number) =>
      vi.waitFor(
        () =>
          expect(
            app.qc
              .getMutationCache()
              .getAll()
              .filter((m) => m.state.isPaused),
          ).toHaveLength(n),
        soon,
      ),
    /** A write is on its way and held: before that there is nothing to let go. */
    onItsWay: () => vi.waitFor(() => expect(gates).not.toHaveLength(0), soon),
    /** Closed and opened again: what is parked comes back from the device. */
    restart() {
      const stored = JSON.parse(JSON.stringify(dehydrate(app.qc))) as DehydratedState;
      app.close();
      gates = [];
      app = open(stored);
      if (onlineManager.isOnline()) void app.qc.resumePausedMutations();
    },
    async settle() {
      for (let i = 0; i < 2000 && (pending() > 0 || app.qc.isFetching() > 0); i += 1) {
        free();
        await task();
      }
      const left = app.qc
        .getMutationCache()
        .getAll()
        .filter((m) => m.state.status === 'pending');
      expect(
        left.map((m) => [
          m.options.mutationKey,
          m.state.isPaused,
          m.state.failureCount,
          m.state.failureReason,
        ]),
        said.join(', '),
      ).toEqual([]);
    },
  };
}
type Phone = Awaited<ReturnType<typeof phone>>;

const said: string[] = [];
/** One thing a person does, as its form would do it with what is on the screen. */
async function act(app: Phone, by: ReturnType<typeof dice>): Promise<void> {
  const { east, west, source } = app.ids;
  const screen = app.screen();
  const at = by.of([east, west]);
  const amount = String(1 + by.upTo(90));
  const inflow: InflowDto | undefined = screen.inflows.value.length
    ? by.of(screen.inflows.value.slice(0, 3))
    : undefined;
  const transfer: TransferDto | undefined = screen.transfers.value.length
    ? by.of(screen.transfers.value.slice(0, 2))
    : undefined;
  const touched = (seen: InflowDto, to: string | null | undefined) =>
    [seen.accountId, to].filter((x): x is string => Boolean(x));
  const editInflow = (seen: InflowDto, input: Parameters<typeof screen.editInflow.update>[1]) =>
    screen.editInflow.update(seen.id, input, touched(seen, input.accountId), seen);
  const all: [string, (() => Promise<unknown>) | undefined][] = [
    [
      'balance',
      () => screen.balance.record(at, { amount: String(1000 + by.upTo(900)), note: null }),
    ],
    [
      'balance',
      () => screen.balance.record(at, { amount: String(1000 + by.upTo(900)), note: null }),
    ],
    [
      'inflow',
      () =>
        screen.inflow.create({
          incomeSourceId: source,
          amount,
          currency: 'EUR',
          receivedOn: by.chance(0.3) ? '2026-12-09' : '2026-12-10',
          ...(by.chance(0.7) && { accountId: at }),
        }),
    ],
    [
      'transfer',
      () =>
        screen.transfer.create({
          fromAccountId: at,
          toAccountId: at === east ? west : east,
          amountSent: amount,
          amountReceived: amount,
        }),
    ],
    ['inflow amount', inflow && (() => editInflow(inflow, { amount }))],
    ['inflow to account', inflow && (() => editInflow(inflow, { accountId: at }))],
    ['inflow off account', inflow && (() => editInflow(inflow, { accountId: null }))],
    ['inflow note', inflow && (() => editInflow(inflow, { note: amount }))],
    [
      'transfer amount',
      transfer && (() => screen.editTransfer.update(transfer.id, { amountSent: amount }, transfer)),
    ],
    [
      'transfer note',
      transfer && (() => screen.editTransfer.update(transfer.id, { note: amount }, transfer)),
    ],
    ['no inflow', inflow && (() => screen.deleteInflow.remove(inflow))],
    ['no transfer', transfer && (() => screen.deleteTransfer.remove(transfer))],
  ];
  if (onlineManager.isOnline()) {
    const [newest] = await app.journal(at);
    if (newest?.origin === 'manual')
      all.push(
        ['balance edit', () => screen.editBalance.edit(at, newest.id, { amount }, newest)],
        ['no balance', () => screen.deleteBalance.remove(newest)],
      );
  }
  const [name, go] = by.of(all.filter(([, does]) => does));
  said.push(name);
  void go!().catch(() => undefined);
}

const asked = (app: Phone) =>
  app.unsaved().filter(({ code }) => /^balance_(moved|written_since)$/.test(code));

async function chain(seed: number) {
  const by = dice(seed);
  const app = await phone();
  said.length = 0;
  await app.settle();
  for (let round = 0; round < 3; round += 1) {
    /* Something the server has already, for the rest to change. */
    app.network('there');
    for (let i = by.upTo(3); i >= 0; i -= 1) {
      await act(app, by);
      await app.settle();
      later(1000 + by.upTo(60_000));
    }
    const mode = by.of(['lost', 'slow'] as const);
    said.push(`— ${mode}`);
    app.network(mode);
    for (let i = 2 + by.upTo(5); i > 0; i -= 1) {
      await act(app, by);
      await tasks(3);
      later(1000 + by.upTo(3_600_000));
      if (mode === 'slow' && by.chance(0.4)) {
        app.free();
        await tasks(5);
      }
      if (mode === 'lost' && by.chance(0.2)) {
        said.push('restart');
        app.restart();
        await tasks(3);
      }
    }
    if (mode === 'lost') app.network('there');
    await app.settle();
    said.push('— there');
    expect(asked(app), `chain ${seed}: ${said.join(', ')}`).toEqual([]);
    later(60_000);
  }
}

describe('one person with one phone', () => {
  it.each([false, true])(
    'recognises this phone’s purchase but shows a later correction from elsewhere, edited %s',
    async (edited) => {
      const app = await phone();
      await app.settle();
      const { east } = app.ids;
      const account = app.screen().accounts.value.find((a) => a.id === east)!;
      app.network('lost');
      void app.screen().purchase.create(
        {
          accountId: east,
          way: 'debit',
          spentOn: '2026-12-10',
          amount: '18',
          currency: 'EUR',
          budgetId: null,
          seen: seenOf(account),
          queued: true,
        },
        '18',
      );
      await app.parked(1);
      later(13000);
      void app.screen().balance.record(east, { amount: '850' });
      await app.parked(2);
      later(13000);
      app.restart();

      if (edited) {
        // When the purchase reaches the journal, hold the balance back just long
        // enough for a correction from another device.
        app.network('slow');
        await app.onItsWay();
        app.free();
        await vi.waitFor(async () => expect(await app.held(east)).toBe('882'), soon);
        later(13000);
        const [s] = (await (await app.api('/spends')).json()).items;
        const now = (await (await app.api('/accounts')).json()).find(
          (a: AccountDto) => a.id === east,
        );
        const changed = await app.api('/spends/' + s.id, {
          method: 'PATCH',
          headers: { 'record-version': s.version },
          body: JSON.stringify({ amount: '20', seen: seenOf(now) }),
        });
        expect(changed.ok).toBe(true);
      }
      app.network('there');
      await app.settle();
      expect(asked(app)).toHaveLength(edited ? 1 : 0);
      expect(await app.held(east)).toBe(edited ? '880' : '850');
    },
    30_000,
  );
  it.each(Array.from({ length: 12 }, (_, i) => i))(
    'is asked nothing in any chain of what they do: %i',
    async (group) => {
      for (let i = 0; i < 12; i += 1) {
        await chain(1000 * group + i);
        for (const f of undo.splice(0)) f();
        vi.setSystemTime(START);
      }
    },
    60_000,
  );

  /* A record changed twice, and the later change refused: what is there is the earlier one. */
  it.each([1000006, 1015005, 1028009, 1045010])(
    'is asked nothing in the chains that once had a question: %i',
    (seed) => chain(seed),
  );

  it.each(['lost', 'slow'] as const)(
    'corrects an inflow and enters the balance with the network %s',
    async (mode) => {
      const app = await phone();
      await app.settle();
      const { east, source } = app.ids;
      void app.screen().inflow.create({
        incomeSourceId: source,
        amount: '50',
        receivedOn: '2026-12-10',
        accountId: east,
      });
      await app.settle();
      later(60_000);
      app.network(mode);
      const [paid] = app.screen().inflows.value;
      void app.screen().editInflow.update(paid!.id, { amount: '60' }, [east], paid!);
      await tasks(3);
      later(13_000);
      void app.screen().balance.record(east, { amount: '300' });
      await tasks(3);
      later(13_000);
      if (mode === 'lost') app.network('there');
      await app.settle();
      expect(asked(app)).toEqual([]);
      expect(await app.held(east)).toBe('300');
    },
  );
});
