import { describe, expect, it } from 'vitest';
import { defineComponent, h, ref, type Ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { CurrencyRegistry, Money } from '@magermoney/domain';
import { API_KEY } from '../src/shared/api/use-api.js';
import { useRateHistory } from '../src/modules/rates/index.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const currency = (code: string) => ({
  code,
  kind: 'fiat',
  scale: 2,
  symbol: null,
  nameRu: null,
  nameEn: null,
  icon: null,
  rateSource: 'open-er-api',
});
/* EUR is 1.10 from the 1st and 1.20 from the 8th. */
const rows = [
  { base: 'EUR', quote: 'USD', value: '1.10', date: '2026-09-01', source: 'api' },
  { base: 'EUR', quote: 'USD', value: '1.20', date: '2026-09-08', source: 'api' },
];
const EUR = CurrencyRegistry.sample().get('EUR')._unsafeUnwrap();

function mountHistory(
  from: Ref<string | null>,
  answer: (path: string) => Response = () => json(rows),
) {
  const paths: string[] = [];
  const fetch = async (path: string) => {
    paths.push(path);
    if (path === '/me/currencies') return json([currency('USD'), currency('EUR')]);
    if (path.startsWith('/rates/history')) return answer(path);
    return json([]);
  };
  let state!: ReturnType<typeof useRateHistory>;
  const Probe = defineComponent({
    setup() {
      state = useRateHistory(from, '2026-09-30');
      return () => h('div');
    },
  });
  mount(Probe, {
    global: {
      plugins: [
        [
          VueQueryPlugin,
          { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
        ],
      ],
      provide: { [API_KEY as unknown as string]: { fetch } },
    },
  });
  return { state: () => state, paths };
}

describe('useRateHistory', () => {
  it('asks for the period and builds a RateHistory that answers each day with its own rates', async () => {
    const { state, paths } = mountHistory(ref('2026-08-01'));
    await flushPromises();
    expect(paths).toContain('/rates/history?from=2026-08-01&to=2026-09-30');
    const history = state().history.value!;
    const tenEuros = Money.of('10', EUR);
    expect(history.tableOn('2026-09-05').convert(tenEuros, 'USD')._unsafeUnwrap().toString()).toBe(
      '11',
    );
    expect(history.tableOn('2026-09-10').convert(tenEuros, 'USD')._unsafeUnwrap().toString()).toBe(
      '12',
    );
    expect(state().isError.value).toBe(false);
  });

  it('says the request failed and has no history to give', async () => {
    const { state } = mountHistory(ref('2026-08-01'), () => new Response('boom', { status: 500 }));
    await flushPromises();
    expect(state().isError.value).toBe(true);
    expect(state().isLoading.value).toBe(false);
    expect(state().history.value).toBeNull();
  });

  it('asks nothing while the start of the period is unknown, and asks once it is', async () => {
    const from = ref<string | null>(null);
    const { state, paths } = mountHistory(from);
    await flushPromises();
    expect(paths.some((p) => p.startsWith('/rates/history'))).toBe(false);
    expect(state().history.value).toBeNull();

    from.value = '2026-09-01';
    await flushPromises();
    expect(paths).toContain('/rates/history?from=2026-09-01&to=2026-09-30');
    expect(state().history.value).not.toBeNull();
  });

  it('asks for a period longer than the API allows in pieces, and reads them as one history', async () => {
    const early = [{ base: 'EUR', quote: 'USD', value: '1.00', date: '2025-01-01', source: 'api' }];
    const { state, paths } = mountHistory(ref('2025-01-01'), (path) =>
      json(path.includes('from=2025-01-01') ? early : rows),
    );
    await flushPromises();
    // 400 days from 1 January 2025, both ends counted, then the rest.
    expect(paths.filter((p) => p.startsWith('/rates/history'))).toEqual([
      '/rates/history?from=2025-01-01&to=2026-02-04',
      '/rates/history?from=2026-02-05&to=2026-09-30',
    ]);
    const history = state().history.value!;
    const tenEuros = Money.of('10', EUR);
    expect(history.tableOn('2025-06-01').convert(tenEuros, 'USD')._unsafeUnwrap().toString()).toBe(
      '10',
    );
    expect(history.tableOn('2026-09-10').convert(tenEuros, 'USD')._unsafeUnwrap().toString()).toBe(
      '12',
    );
  });

  it('has no history while one of the pieces has failed', async () => {
    const { state } = mountHistory(ref('2025-01-01'), (path) =>
      path.includes('from=2026-02-05') ? new Response('boom', { status: 500 }) : json(rows),
    );
    await flushPromises();
    expect(state().isError.value).toBe(true);
    expect(state().history.value).toBeNull();
  });

  it('asks nothing when told to try again while there is no period', async () => {
    const { state, paths } = mountHistory(ref<string | null>(null));
    await flushPromises();
    state().refetch();
    await flushPromises();
    expect(paths.filter((p) => p.startsWith('/rates/history'))).toEqual([]);
    expect(state().isError.value).toBe(false);
  });
});
