import { describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { API_KEY } from '../src/shared/api/use-api.js';
import { useAccountBalances } from '../src/modules/accounts/application/use-account-balances.js';

const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const failed = () => json({ code: 'internal', message: 'Something went wrong' }, 500);
const journal = [
  {
    id: '99999999-9999-4999-8999-999999999999',
    accountId: ACCOUNT_ID,
    amount: '1500',
    recordedAt: '2026-09-20T09:00:00.000Z',
    origin: 'manual',
    transferId: null,
    inflowId: null,
    note: null,
  },
];

function mountIt(answer: (attempt: number) => Response) {
  let attempts = 0;
  let balances!: ReturnType<typeof useAccountBalances>;
  const Probe = defineComponent({
    setup() {
      balances = useAccountBalances(ACCOUNT_ID);
      return () => h('div');
    },
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  mount(Probe, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
      provide: {
        [API_KEY as unknown as string]: {
          fetch: async () => answer(++attempts),
        },
      },
    },
  });
  return { balances: () => balances, attempts: () => attempts };
}

describe('useAccountBalances', () => {
  /*
   * A journal that never arrived and a journal that arrived empty both leave
   * `entries` at `[]`; only the flag tells the screen which of the two it is
   * looking at.
   */
  it('says the journal failed when the request did and there is nothing to show', async () => {
    const { balances } = mountIt(() => failed());
    await flushPromises();

    expect(balances().isLoading.value).toBe(false);
    expect(balances().entries.value).toEqual([]);
    expect(balances().isError.value).toBe(true);
  });

  it('does not call an empty journal a failure', async () => {
    const { balances } = mountIt(() => json([]));
    await flushPromises();

    expect(balances().entries.value).toEqual([]);
    expect(balances().isError.value).toBe(false);
  });

  it('reads the journal again on retry, and stops saying it failed once it arrives', async () => {
    const { balances, attempts } = mountIt((n) => (n === 1 ? failed() : json(journal)));
    await flushPromises();
    expect(balances().isError.value).toBe(true);

    balances().refetch();
    await flushPromises();

    expect(attempts()).toBe(2);
    expect(balances().isError.value).toBe(false);
    expect(balances().entries.value).toHaveLength(1);
  });

  /*
   * A refresh that fails over a journal already on screen leaves a journal
   * that is a little old, not one that is unknown: the entries stay, and the
   * screen is not told to replace them with an error.
   */
  it('keeps a journal it already has when a later read fails', async () => {
    const { balances, attempts } = mountIt((n) => (n === 1 ? json(journal) : failed()));
    await flushPromises();
    expect(balances().entries.value).toHaveLength(1);

    balances().refetch();
    await flushPromises();

    /* The second read really went out and really failed. */
    expect(attempts()).toBe(2);
    expect(balances().entries.value).toHaveLength(1);
    expect(balances().isError.value).toBe(false);
  });
});
