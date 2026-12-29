import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import {
  QueryClient,
  VueQueryPlugin,
  dehydrate,
  hydrate,
  onlineManager,
} from '@tanstack/vue-query';
import { IDEMPOTENCY_KEY_HEADER } from '@magermoney/contracts';
import type { YearMonth } from '@magermoney/domain';
import { defaultQueryOptions } from '../src/app/query.js';
import { API_KEY } from '../src/shared/api/use-api.js';
import {
  resetDisplayCurrency,
  useDisplayCurrency,
} from '../src/modules/rates/application/use-display-currency.js';
import {
  useClosableMonth,
  useCloseMonth,
  useClosePreview,
  useMonthResults,
  useRetake,
  useSavingsHistory,
} from '../src/modules/snapshots/index.js';
import { json, type Fetch } from './fixtures/income-mount.js';
import {
  ACC_EUR,
  OCTOBER_ID,
  budget,
  closeApi,
  euroPerson,
  expense,
  inflow,
  listOf,
  novemberClosed,
  octoberClosed,
  septemberLegacy,
  source,
  type CloseData,
} from './fixtures/snapshots.js';

/** Mounts a probe that runs `use` in a component's setup, with the API answering `fetch`. */
function probe<T>(
  use: () => T,
  fetch: Fetch,
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }),
) {
  let state!: T;
  const Probe = defineComponent({
    setup() {
      state = use();
      return () => h('div');
    },
  });
  const wrapper = mount(Probe, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
      provide: { [API_KEY as unknown as string]: { fetch } },
    },
  });
  return { state: () => state, wrapper, queryClient };
}

const results = (data: CloseData) => {
  const api = closeApi(data);
  return {
    ...probe(() => ({ ...useMonthResults(), display: useDisplayCurrency() }), api.fetch),
    api,
  };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T09:00:00.000Z'));
  resetDisplayCurrency();
});
afterEach(() => {
  vi.useRealTimers();
  onlineManager.setOnline(true);
});

describe('useMonthResults', () => {
  it('a change of source reclassifies closed receipts and leaves frozen savings alone', async () => {
    const { state, queryClient } = results({
      snapshots: [septemberLegacy, octoberClosed],
      inflows: [inflow('f1111111-1111-4111-8111-111111111111', '2026-10-20', '2000')],
    });
    await flushPromises();
    expect(state().results.value[1]?.inflows?.toString()).toBe('2000');
    queryClient.setQueryData(['income-sources'], [{ ...source, separate: true }]);
    await flushPromises();
    const result = state().results.value[1]!;
    expect(result.inflows?.toString()).toBe('0');
    expect(result.saved?.toString()).toBe('700');
    expect(result.outflows?.toString()).toBe('-700');
  });
  it('turns the stored months into results and a summary, and follows the display currency', async () => {
    const { state } = results({
      snapshots: [septemberLegacy, octoberClosed],
      inflows: [inflow('f1111111-1111-4111-8111-111111111111', '2026-10-20', '2000')],
    });
    await flushPromises();

    const [september, october] = state().results.value;
    expect(september?.kind).toBe('legacy');
    expect(september?.capital?.toString()).toBe('10000');
    // The cut-over: 9500 + 1000 × 1.2 against the sheet's 10 000, rate moves inside.
    expect(october?.capital?.toString()).toBe('10700');
    expect(october?.saved?.toString()).toBe('700');
    expect(october?.includesRevaluation).toBe(true);
    expect(october?.inflows?.toString()).toBe('2000');
    expect(october?.outflows?.toString()).toBe('1300');
    expect(october?.plannedOutgo?.toString()).toBe('1500');
    expect(state().summary.value?.soFar?.toString()).toBe('700');

    state().display.set('EUR');
    await flushPromises();
    expect(state().results.value[0]?.capital?.toString()).toBe('9000');
    expect(state().results.value[0]?.capital?.currency.code).toBe('EUR');
    expect(state().summary.value?.soFar?.currency.code).toBe('EUR');
  });

  it('asks for inflows and rates of the closed windows alone, so tomorrow asks for the same', async () => {
    const { api } = results({ snapshots: [septemberLegacy, octoberClosed] });
    await flushPromises();
    // The sheet's last row was written on 12 October, so October's window opens on the 13th;
    // the week before is asked for too: a pay that came a little early is told by it;
    // it was closed on 11 November, and nothing after that day is in any month here.
    expect(api.calls.map((c) => c.path)).toContain('/rates/history?from=2026-10-06&to=2026-11-11');
    expect(api.calls.map((c) => c.path)).toContain(
      '/inflows?limit=200&from=2026-10-06&to=2026-11-11',
    );
  });

  it('counts the months offline on another day from what the device kept', async () => {
    const online = results({
      snapshots: [septemberLegacy, octoberClosed],
      inflows: [inflow('f1111111-1111-4111-8111-111111111111', '2026-10-20', '2000')],
    });
    await flushPromises();
    const kept = JSON.parse(JSON.stringify(dehydrate(online.queryClient)));
    online.wrapper.unmount();

    vi.setSystemTime(new Date('2026-12-17T09:00:00.000Z'));
    onlineManager.setOnline(false);
    const queryClient = new QueryClient({ defaultOptions: defaultQueryOptions });
    hydrate(queryClient, kept);
    const { state } = probe(
      () => useMonthResults(),
      async () => {
        throw new TypeError('Failed to fetch');
      },
      queryClient,
    );
    await flushPromises();
    expect(state().isReady.value).toBe(true);
    expect(state().results.value.at(-1)?.inflows?.toString()).toBe('2000');
    /* It is the answer of the 15th, and it says so. */
    expect(new Date(state().savedAt.value!).toISOString()).toBe('2026-12-15T09:00:00.000Z');
  });

  it('asks for no rate history and no inflows while every month is from the sheet', async () => {
    const { api, state } = results({ snapshots: [septemberLegacy] });
    await flushPromises();
    expect(api.calls.some((c) => c.path.startsWith('/rates/history'))).toBe(false);
    expect(api.calls.some((c) => c.path.startsWith('/inflows'))).toBe(false);
    expect(state().results.value).toHaveLength(1);
    expect(state().isLoading.value).toBe(false);
  });

  it('offers the month after the latest one once it is over', async () => {
    const { state } = results({ snapshots: [septemberLegacy, octoberClosed] });
    await flushPromises();
    expect(state().closable.value).toEqual({ year: 2026, month: 11 });
  });

  it('offers nothing while the current month is the next one', async () => {
    const { state } = results({ snapshots: [octoberClosed, novemberClosed] });
    await flushPromises();
    expect(state().closable.value).toBeNull();
  });

  it('offers nothing before the months have arrived, rather than guessing last month', async () => {
    const api = closeApi({ snapshots: [] }, (p) =>
      p === '/snapshots' ? new Promise<Response>(() => {}) : undefined,
    );
    const { state } = probe(() => useClosableMonth(), api.fetch);
    await flushPromises();
    expect(state().closable.value).toBeNull();
  });

  it.each([['/inflows'], ['/rates/history']])(
    'shows no results while %s has not arrived, rather than counting it as nothing',
    async (waiting) => {
      const api = closeApi(
        {
          snapshots: [septemberLegacy, octoberClosed],
          inflows: [inflow('f1111111-1111-4111-8111-111111111111', '2026-10-20', '2000')],
        },
        (p) => (p.startsWith(waiting) ? new Promise<Response>(() => {}) : undefined),
      );
      const { state } = probe(() => useMonthResults(), api.fetch);
      await flushPromises();
      expect(state().results.value).toEqual([]);
      expect(state().summary.value).toBeNull();
      expect(state().isReady.value).toBe(false);
    },
  );

  it('is ready with months from the sheet alone, which need neither receipts nor rates', async () => {
    const api = closeApi({ snapshots: [septemberLegacy] }, (p) =>
      p.startsWith('/inflows') || p.startsWith('/rates/history')
        ? new Promise<Response>(() => {})
        : undefined,
    );
    const { state } = probe(() => useMonthResults(), api.fetch);
    await flushPromises();
    expect(state().isReady.value).toBe(true);
    expect(state().results.value).toHaveLength(1);
  });

  it('tries again without asking for receipts or rates the months from the sheet do not need', async () => {
    const { state, api } = results({ snapshots: [septemberLegacy] });
    await flushPromises();
    state().refetch();
    await flushPromises();
    const asked = api.calls.map((c) => c.path);
    expect(asked.filter((p) => p.startsWith('/inflows') || p.startsWith('/rates/history'))).toEqual(
      [],
    );
    expect(state().isError.value).toBe(false);
  });

  it.each([['/snapshots'], ['/inflows'], ['/rates/history']])(
    'reports an error when %s fails',
    async (failing) => {
      const api = closeApi({ snapshots: [septemberLegacy, octoberClosed] }, (p) =>
        p.startsWith(failing) ? json({ code: 'INTERNAL', message: 'boom' }, 500) : undefined,
      );
      const { state } = probe(() => useMonthResults(), api.fetch);
      await flushPromises();
      expect(state().isError.value).toBe(true);
    },
  );
});

describe('useSavingsHistory', () => {
  it('has what was put aside and what there was from the months alone', async () => {
    const api = closeApi({ snapshots: [septemberLegacy, octoberClosed] });
    const { state } = probe(() => useSavingsHistory(), api.fetch);
    await flushPromises();
    const [september, october] = state().months.value;
    expect(september?.saved).toBeNull();
    expect(october?.saved?.toString()).toBe('700');
    expect(october?.capital?.toString()).toBe('10700');
    expect(state().isReady.value).toBe(true);
    expect(state().savedAt.value).toBe(Date.now());
    /* Neither is known without the receipts, so neither is there to be shown by mistake. */
    expect(october).not.toHaveProperty('inflows');
    expect(october).not.toHaveProperty('outflows');
    const asked = api.calls.map((c) => c.path);
    expect(asked.filter((p) => p.startsWith('/inflows') || p.startsWith('/rates/history'))).toEqual(
      [],
    );
  });

  it('has no months while the list has not arrived, and is not ready', async () => {
    const api = closeApi({ snapshots: [] }, (p) =>
      p === '/snapshots' ? new Promise<Response>(() => {}) : undefined,
    );
    const { state } = probe(() => useSavingsHistory(), api.fetch);
    await flushPromises();
    expect(state().isReady.value).toBe(false);
    expect(state().savedAt.value).toBeNull();
  });
});

describe('useClosePreview', () => {
  /** Previews `month`, or by default the month that can be closed today. */
  const previewOf = (data: CloseData, month?: YearMonth) => {
    const api = closeApi(data);
    const use = () => useClosePreview(month ?? useClosableMonth().closable);
    return { ...probe(use, api.fetch), api };
  };

  it('leaves separate receipts out of the close preview', async () => {
    const { state } = previewOf({
      snapshots: [octoberClosed],
      sources: [{ ...source, separate: true }],
      inflows: [inflow('f2222222-2222-4222-8222-222222222222', '2026-12-05', '3000')],
    });
    await flushPromises();
    expect(state().preview.value?.inflows?.toString()).toBe('0');
  });
  it('has nothing to preview without a month to close', async () => {
    const { state } = previewOf({ snapshots: [octoberClosed, novemberClosed] });
    await flushPromises();
    expect(state().preview.value).toBeNull();
  });

  it("previews today's close against the latest month, with the plan frozen as the server would", async () => {
    const { state } = previewOf({
      snapshots: [septemberLegacy, octoberClosed],
      budgets: [budget],
      expenses: [expense],
      inflows: [
        inflow('f2222222-2222-4222-8222-222222222222', '2026-12-05', '3000'),
        // Before the window: it belongs to October.
        inflow('f3333333-3333-4333-8333-333333333333', '2026-11-10', '700'),
      ],
    });
    await flushPromises();

    const preview = state().preview.value!;
    expect(preview.month).toEqual({ year: 2026, month: 11 });
    // 10 000 USD + 1100 EUR × 1.25; the archived account is left out.
    expect(preview.capital?.toString()).toBe('11375');
    expect(state().before.value?.toString()).toBe('10700');
    // Balances moved by 500 USD and 100 EUR (125 USD at today's rate); October's euros repriced by 50.
    expect(preview.saved?.toString()).toBe('625');
    expect(preview.revaluation?.toString()).toBe('50');
    expect(preview.inflows?.toString()).toBe('3000');
    expect(preview.outflows?.toString()).toBe('2375');
    // 500 USD of groceries and 100 EUR of rent at today's 1.25.
    expect(preview.plannedOutgo?.toString()).toBe('625');
    expect(preview.window).toEqual({ from: '2026-11-12', to: '2026-12-15' });
  });

  it('previews a retake against the month before the one retaken', async () => {
    const { state } = previewOf(
      { snapshots: [septemberLegacy, octoberClosed] },
      { year: 2026, month: 10 },
    );
    await flushPromises();
    // Against September's sheet total, not against October itself.
    expect(state().before.value?.toString()).toBe('10000');
    expect(state().preview.value?.includesRevaluation).toBe(true);
    expect(state().preview.value?.window).toEqual({ from: '2026-10-13', to: '2026-12-15' });
  });

  it('previews the same plan with no dollar on the list, and still closes', async () => {
    const seen = await Promise.all(
      [listOf('USD', 'EUR', 'RUB'), listOf('EUR', 'RUB')].map(async (list) => {
        const { state } = probe(
          () => ({
            ...useClosePreview(useClosableMonth().closable),
            closed: useMonthResults().results,
          }),
          closeApi(euroPerson, list).fetch,
        );
        await flushPromises();
        expect(state().unpricedPlan.value).toBeNull();
        return { preview: state().preview.value, closed: state().closed.value };
      }),
    );
    const own = seen[1]!;
    // 500 + 100 EUR now, at 1.25 there and back; 720 USD frozen at 1.2 in October.
    expect(own.preview?.plannedOutgo?.toString()).toBe('600');
    expect(own.closed.at(-1)?.plannedOutgo?.toString()).toBe('600');
    expect(own).toEqual(seen[0]);
  });

  it('names a currency of the plan without a rate with no dollar on the list too', async () => {
    const data = { ...euroPerson, expenses: [{ ...expense, currency: 'GBP' }] };
    const { state } = probe(
      () => useClosePreview(useClosableMonth().closable),
      closeApi(data, listOf('EUR', 'RUB', 'GBP')).fetch,
    );
    await flushPromises();
    expect(state().unpricedPlan.value).toBe('GBP');
    expect(state().preview.value?.unconvertible.plan).toBe(true);
  });

  it('names a plan it cannot price instead of leaving it out', async () => {
    const { state } = previewOf({
      snapshots: [septemberLegacy, octoberClosed],
      expenses: [{ ...expense, currency: 'GBP' }],
    });
    await flushPromises();
    expect(state().unpricedPlan.value).toBe('GBP');
    expect(state().preview.value?.plannedOutgo).toBeNull();
    /* Not a month without a plan. */
    expect(state().preview.value?.unconvertible.plan).toBe(true);
  });

  it.each([
    ['/accounts'],
    ['/expenses'],
    ['/budgets'],
    ['/income-sources'],
    ['/inflows'],
    ['/rates/history'],
  ])(
    'offers no preview while %s has not arrived, rather than counting it as nothing',
    async (waiting) => {
      const api = closeApi({ snapshots: [septemberLegacy, octoberClosed] }, (p) =>
        p.startsWith(waiting) ? new Promise<Response>(() => {}) : undefined,
      );
      const { state } = probe(() => useClosePreview(useClosableMonth().closable), api.fetch);
      await flushPromises();
      expect(state().preview.value).toBeNull();
    },
  );

  it('tries again without asking for receipts or rates while there is no month to preview', async () => {
    const { state, api } = previewOf({ snapshots: [octoberClosed, novemberClosed] });
    await flushPromises();
    state().refetch();
    await flushPromises();
    const asked = api.calls.map((c) => c.path);
    expect(asked.filter((p) => p.startsWith('/inflows') || p.startsWith('/rates/history'))).toEqual(
      [],
    );
    expect(state().isError.value).toBe(false);
  });

  it('names the accounts and receipts it cannot price', async () => {
    const { state } = previewOf({
      snapshots: [septemberLegacy, octoberClosed],
      rates: [],
      history: [],
      inflows: [inflow('f4444444-4444-4444-8444-444444444444', '2026-12-05', '50', 'GBP')],
    });
    await flushPromises();
    expect(state().unpriced.value.accounts).toEqual(['Euro savings']);
    expect(state().unpriced.value.inflows).toEqual(['Salary']);
    expect(state().preview.value?.unconvertible.accounts).toEqual([ACC_EUR]);
  });
});

describe('useCloseMonth', () => {
  const closing = (respond: (attempt: number) => Response | Promise<Response>) => {
    let attempt = 0;
    const api = closeApi({ snapshots: [septemberLegacy, octoberClosed] }, (p, init) =>
      p === '/snapshots' && init?.method === 'POST' ? respond(++attempt) : undefined,
    );
    const mounted = probe(() => ({ ...useCloseMonth(), ...useMonthResults() }), api.fetch);
    const posts = () => api.calls.filter((c) => c.method === 'POST');
    const gets = () => api.calls.filter((c) => c.path === '/snapshots' && c.method === 'GET');
    return { ...mounted, posts, gets };
  };
  const november = { year: 2026, month: 11 };

  it('posts the month and the comment under an idempotency key', async () => {
    const { state, posts } = closing(() => json(novemberClosed, 201));
    await flushPromises();
    await state().close({ month: november, comment: 'Премия' });
    expect(posts()[0]?.body).toEqual({
      month: '2026-11',
      comment: 'Премия',
      closedOn: '2026-12-15',
    });
    expect(posts()[0]?.headers.get(IDEMPOTENCY_KEY_HEADER)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps the key for another try after the request was lost on the way', async () => {
    const { state, posts } = closing((attempt) => {
      if (attempt === 1) throw new TypeError('Failed to fetch');
      return json(novemberClosed, 201);
    });
    await flushPromises();
    await expect(state().close({ month: november, comment: null })).rejects.toThrow();
    await state().close({ month: november, comment: null });
    const [first, second] = posts();
    expect(second?.headers.get(IDEMPOTENCY_KEY_HEADER)).toBe(
      first?.headers.get(IDEMPOTENCY_KEY_HEADER),
    );
  });

  it('starts a new key once the server has answered', async () => {
    const { state, posts } = closing((attempt) =>
      attempt === 1
        ? json({ code: 'month_already_closed', message: 'closed' }, 409)
        : json(novemberClosed, 201),
    );
    await flushPromises();
    await expect(state().close({ month: november, comment: null })).rejects.toThrow();
    await state().close({ month: november, comment: null });
    await state().close({ month: november, comment: null });
    const keys = posts().map((p) => p.headers.get(IDEMPOTENCY_KEY_HEADER));
    expect(new Set(keys).size).toBe(3);
  });

  it('asks for the months again after a close', async () => {
    const { state, gets } = closing(() => json(novemberClosed, 201));
    await flushPromises();
    const before = gets().length;
    await state().close({ month: november, comment: null });
    await flushPromises();
    expect(gets().length).toBe(before + 1);
  });

  it('asks for the months again when the server says the month is taken', async () => {
    const { state, gets } = closing(() => json({ code: 'month_not_closable', message: 'no' }, 409));
    await flushPromises();
    const before = gets().length;
    await expect(state().close({ month: november, comment: null })).rejects.toThrow();
    await flushPromises();
    expect(gets().length).toBe(before + 1);
  });
});

describe('useRetake', () => {
  it('posts the comment without a key and asks for the months again', async () => {
    const api = closeApi({ snapshots: [septemberLegacy, octoberClosed] }, (p) =>
      p === `/snapshots/${OCTOBER_ID}/retake` ? json(octoberClosed) : undefined,
    );
    const { state } = probe(() => ({ ...useRetake(), ...useMonthResults() }), api.fetch);
    await flushPromises();
    const gets = () => api.calls.filter((c) => c.path === '/snapshots').length;
    const before = gets();
    await state().retake(octoberClosed as never, 'Забыл про вклад');
    await flushPromises();
    const post = api.calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe(`/snapshots/${OCTOBER_ID}/retake`);
    expect(post.body).toEqual({ comment: 'Забыл про вклад', closedOn: '2026-12-15' });
    expect(post.headers.has(IDEMPOTENCY_KEY_HEADER)).toBe(false);
    expect(gets()).toBe(before + 1);
  });
});

describe('the close and the retake are online only (ADR 0012)', () => {
  const appClient = () => {
    const client = new QueryClient({ defaultOptions: defaultQueryOptions });
    client.mount();
    return client;
  };
  /** How a promise stands after `ms`: settled one way or the other, or still waiting. */
  const within = (promise: Promise<unknown>, ms: number) =>
    Promise.race([
      promise.then(
        () => 'resolved' as const,
        () => 'rejected' as const,
      ),
      new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), ms)),
    ]);
  const unreachable: Fetch = async (path) => {
    if (path.startsWith('/snapshots')) throw new TypeError('Failed to fetch');
    return json([]);
  };

  it('fails a close at once with no connection and keeps nothing on the device', async () => {
    const client = appClient();
    const { state } = probe(() => useCloseMonth(), unreachable, client);
    onlineManager.setOnline(false);
    const settled = state().close({ month: { year: 2026, month: 11 }, comment: null });
    expect(await within(settled, 1500)).toBe('rejected');
    expect(dehydrate(client).mutations).toEqual([]);
    client.unmount();
  });

  it('fails a retake at once with no connection and keeps nothing on the device', async () => {
    const client = appClient();
    const { state } = probe(() => useRetake(), unreachable, client);
    onlineManager.setOnline(false);
    const settled = state().retake(octoberClosed as never, 'Ещё раз');
    expect(await within(settled, 1500)).toBe('rejected');
    expect(dehydrate(client).mutations).toEqual([]);
    client.unmount();
  });
});
