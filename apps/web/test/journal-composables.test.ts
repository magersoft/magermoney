import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import type { BalanceEntryDto, TransferDto } from '@magermoney/contracts';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { defaultQueryOptions } from '../src/app/query.js';
import { API_KEY, OWNER_KEY } from '../src/shared/api/use-api.js';
import type { WriteOutcome } from '../src/shared/api/offline-write.js';
import {
  useDeleteBalance,
  useEditBalance,
} from '../src/modules/accounts/application/use-record-balance.js';
import {
  useCreateInflow,
  useDeleteInflow,
  useUpdateInflow,
} from '../src/modules/income/application/use-inflow-mutations.js';
import type { DeleteInflowVars } from '../src/modules/income/application/mutation-defaults.js';
import {
  useDeleteTransfer,
  useUpdateTransfer,
} from '../src/modules/transfers/application/use-transfer-mutations.js';
import { INFLOW_ID, inflowDto } from './fixtures/income.js';

const OWNER = '99999999-9999-4999-8999-999999999999';
const A = '11111111-1111-4111-8111-111111111111';
const ENTRY_ID = '44444444-4444-4444-8444-444444444444';
const TRANSFER_ID = '55555555-5555-4555-8555-555555555555';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const transferDto: TransferDto = {
  id: TRANSFER_ID,
  fromAccountId: A,
  toAccountId: '33333333-3333-4333-8333-333333333333',
  amountSent: '7',
  amountReceived: '7',
  occurredAt: '2026-09-11T00:00:00.000Z',
  note: 'rent',
  realisedRate: null,
  fee: '0',
};

/** Each sheet's edit and delete, called the way the sheet calls it. */
const writes = [
  {
    name: 'correcting a balance',
    use: useEditBalance,
    send: (w: ReturnType<typeof useEditBalance>) => w.edit(A, ENTRY_ID, { amount: '130' }, {}),
    answer: () =>
      json({
        id: ENTRY_ID,
        accountId: A,
        amount: '130',
        recordedAt: '2026-09-11T00:00:00.000Z',
        origin: 'manual',
        transferId: null,
        inflowId: null,
        note: null,
      }),
  },
  {
    name: 'deleting a balance',
    use: useDeleteBalance,
    send: (w: ReturnType<typeof useDeleteBalance>) =>
      w.remove({ id: ENTRY_ID, accountId: A } as BalanceEntryDto),
    answer: () => new Response(null, { status: 204 }),
  },
  {
    name: 'correcting an inflow',
    use: useUpdateInflow,
    send: (w: ReturnType<typeof useUpdateInflow>) =>
      w.update(INFLOW_ID, { amount: '450' }, [], inflowDto),
    answer: () => json({ ...inflowDto, amount: '450' }),
  },
  {
    name: 'deleting an inflow',
    use: useDeleteInflow,
    send: (w: ReturnType<typeof useDeleteInflow>) => w.remove(inflowDto),
    answer: () => new Response(null, { status: 204 }),
  },
  {
    name: 'correcting a transfer',
    use: useUpdateTransfer,
    send: (w: ReturnType<typeof useUpdateTransfer>) =>
      w.update(TRANSFER_ID, { note: 'rent' }, transferDto),
    answer: () => json(transferDto),
  },
  {
    name: 'deleting a transfer',
    use: useDeleteTransfer,
    send: (w: ReturnType<typeof useDeleteTransfer>) => w.remove({ id: TRANSFER_ID } as TransferDto),
    answer: () => new Response(null, { status: 204 }),
  },
] as const;

function mountWrite<W>(
  use: () => W,
  fetch: (path: string, init?: RequestInit) => Promise<Response>,
) {
  let write!: W;
  const Probe = defineComponent({
    setup() {
      write = use();
      return () => h('div');
    },
  });
  const queryClient = new QueryClient({ defaultOptions: defaultQueryOptions });
  mount(Probe, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
      provide: {
        [API_KEY as unknown as string]: { fetch },
        [OWNER_KEY as unknown as string]: () => OWNER,
      },
    },
  });
  return { write: () => write, queryClient };
}

afterEach(() => {
  onlineManager.setOnline(true);
});

it('takes back an inflow by its own fields, and not by what the answer said of a closed month', async () => {
  const { write, queryClient } = mountWrite(useCreateInflow, async () =>
    json({ code: 'internal', message: '' }, 500),
  );
  const undo = write().undoOf({ ...inflowDto, version: '7', closedMonth: '2026-11' });
  await undo().catch(() => undefined);
  const [deletion] = queryClient.getMutationCache().getAll();
  const { edit } = deletion!.state.variables as DeleteInflowVars;
  expect(edit?.known).toHaveLength(1);
  expect(edit!.known[0]).toMatchObject({ amount: inflowDto.amount });
  expect(edit!.known[0]).not.toHaveProperty('closedMonth');
});

describe('a change says what it leaves on the Accounts', () => {
  /* By this the server tells it from a change made elsewhere (ADR 0008). */
  const movesOf = (qc: QueryClient) =>
    (qc.getMutationCache().getAll()[0]!.state.variables as { moves?: object }).moves;
  const lost = async () => {
    throw new TypeError('Failed to fetch');
  };

  it.each([
    { of: 'a new amount', input: { amount: '450' }, moves: { [A]: '450' } },
    { of: 'the note alone', input: { note: 'mine' }, moves: { [A]: '500' } },
    { of: 'no account', input: { accountId: null, creditedAmount: null }, moves: {} },
  ])('an inflow: $of', async ({ input, moves }) => {
    const { write, queryClient } = mountWrite(useUpdateInflow, lost);
    onlineManager.setOnline(false);
    const seen = { ...inflowDto, accountId: A, creditedAmount: '500' };
    await write().update(INFLOW_ID, input, [A], seen);
    expect(movesOf(queryClient)).toEqual(moves);
  });

  it('a transfer: on both, with a sign', async () => {
    const { write, queryClient } = mountWrite(useUpdateTransfer, lost);
    onlineManager.setOnline(false);
    await write().update(TRANSFER_ID, { amountSent: '9', amountReceived: '8' }, transferDto);
    expect(movesOf(queryClient)).toEqual({ [A]: '-9', [transferDto.toAccountId]: '8' });
  });
});

describe('an edit or a delete from a sheet', () => {
  it.each(writes)(
    '$name with no connection resolves as parked, so the sheet can close',
    async ({ use, send }) => {
      const { write, queryClient } = mountWrite(use as () => never, async (_path, init) => {
        if (init?.method === 'GET') return json([]);
        throw new TypeError('Failed to fetch');
      });
      onlineManager.setOnline(false);

      const outcome = await (send as (w: never) => Promise<WriteOutcome>)(write());

      expect(outcome).toBe('parked');
      // Parked, not dropped: the write is still waiting in the cache, with its owner on it.
      const [parked] = queryClient.getMutationCache().getAll();
      expect(parked?.state.isPaused).toBe(true);
      expect(parked?.state.variables).toMatchObject({ ownerId: OWNER });
    },
    15000,
  );

  it.each(writes)('$name with a connection resolves as sent', async ({ use, send, answer }) => {
    const fetch = vi.fn(async (_path: string, init?: RequestInit) =>
      init?.method === 'GET' ? json([]) : answer(),
    );
    const { write } = mountWrite(use as () => never, fetch);

    const outcome = await (send as (w: never) => Promise<WriteOutcome>)(write());
    await flushPromises();

    expect(outcome).toBe('sent');
    expect(fetch.mock.calls.filter(([, init]) => init?.method !== 'GET')).toHaveLength(1);
  });
});

it('a second sheet can open at the first receipt but sends once and only after its turn', async () => {
  const sent: string[] = [];
  const { write, queryClient } = mountWrite(useCreateInflow, async (_, init) => {
    const { amount } = JSON.parse(String(init?.body)) as { amount: string };
    sent.push(amount);
    return json({ ...inflowDto, amount, id: sent.length === 1 ? INFLOW_ID : ENTRY_ID });
  });
  const held = Promise.withResolvers<void>();
  const reread = vi.spyOn(queryClient, 'invalidateQueries').mockReturnValueOnce(held.promise);
  const post = (amount: string) =>
    write().create({
      incomeSourceId: inflowDto.incomeSourceId,
      amount,
      currency: 'USD',
      receivedOn: inflowDto.receivedOn,
    });
  try {
    await expect(post('11')).resolves.toMatchObject({ amount: '11' });
    expect(reread).toHaveBeenCalled();
    expect(write().isPending.value).toBe(false);
    write().fresh();
    const next = post('13');
    await flushPromises();
    expect(sent).toEqual(['11']);
    held.resolve();
    await expect(next).resolves.toMatchObject({ amount: '13' });
    await flushPromises();
    expect(sent).toEqual(['11', '13']);
    expect(queryClient.isMutating()).toBe(0);
  } finally {
    held.resolve();
  }
});
