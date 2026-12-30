import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import { PullToRefresh } from '@magermoney/ui';
import {
  ManualRateInputSchema,
  type CurrencyDto,
  type ProfileDto,
  type RateDto,
} from '@magermoney/contracts';
import { defaultQueryOptions } from '../src/app/query.js';
import { NotSentError } from '../src/shared/api/client.js';
import { providePageBar, type PageBar } from '../src/shared/layout/page-bar.js';
import RatesPage from '../src/modules/rates/ui/RatesPage.vue';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { said } from './fixtures/toasts.js';

const toast = vi.fn();
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const profile: ProfileDto = {
  id: '11111111-1111-4111-8111-111111111111',
  displayName: null,
  locale: 'en',
  defaultCurrency: 'USD',
  reportingCurrencies: ['USD', 'EUR'],
  onboardingCompletedAt: null,
  avatarEmoji: null,
  avatarColor: null,
};

const currency = (code: string): CurrencyDto => ({
  code,
  kind: 'fiat',
  scale: 2,
  symbol: null,
  nameRu: null,
  nameEn: code,
  icon: null,
  rateSource: 'open-er-api',
});

const rates: RateDto[] = [
  { base: 'KZT', quote: 'USD', value: '0.000000012345678', date: '2026-09-11', source: 'api' },
  { base: 'EUR', quote: 'USD', value: '1.16', date: '2026-09-11', source: 'manual' },
];

/** What the screen has asked the bar for. */
let bar: PageBar;
const Screen = defineComponent(() => {
  bar = providePageBar();
  return () => h(RatesPage);
});

function mountRatesPage(
  fetch: (path: string, init?: RequestInit) => Promise<Response>,
  /** The app's own policy, for what happens with no connection. */
  offline = false,
  rows = rates,
  display = profile.defaultCurrency,
  connected?: CurrencyDto[],
) {
  const queryClient = new QueryClient({
    defaultOptions: offline
      ? { ...defaultQueryOptions, queries: { retry: false } }
      : { queries: { retry: false }, mutations: { retry: false } },
  });
  queryClient.setQueryData(['me'], { ...profile, defaultCurrency: display });
  queryClient.setQueryData(
    ['currencies', 'connected'],
    connected ?? [
      currency('USD'),
      currency('EUR'),
      currency('KZT'),
      { ...currency('BTC'), kind: 'crypto', scale: 8, rateSource: 'coingecko' },
    ],
  );
  queryClient.setQueryData(['rates', null], rows);

  return mount(Screen, {
    global: {
      plugins: [
        [VueQueryPlugin, { queryClient }],
        createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages: { ru, en } }),
      ],
      provide: { api: { fetch } },
    },
    attachTo: document.body,
  });
}

describe('RatesPage', () => {
  it('distinguishes no conversion, no rates and a missing display rate', async () => {
    const fail = async () => new Response(null, { status: 500 });
    const usd = mountRatesPage(fail, false, rates, 'USD', [currency('USD')]);
    await flushPromises();
    expect(usd.get('h1 + p').text()).toContain('No conversion needed');
    expect(usd.text()).not.toContain('No exchange rates yet');
    usd.unmount();

    const empty = mountRatesPage(fail, false, []);
    await flushPromises();
    expect(empty.get('h1 + p').text()).toContain('No exchange rates yet');
    empty.unmount();

    const missing = mountRatesPage(fail, false, [rates[0]!], 'EUR');
    await flushPromises();
    expect(missing.get('h1 + p').text()).toMatch(/EUR.*no rate/i);
    missing.unmount();
  });

  it.each([false, true])(
    'dates connected rates including the display currency offline (reverse %s)',
    async (reverse) => {
      const rows = [
        { ...rates[0]!, base: 'ANG', date: '2025-01-01' },
        { ...rates[0]!, date: '2026-09-16' },
        { ...rates[1]!, date: '2026-09-01' },
      ];
      onlineManager.setOnline(false);
      const w = mountRatesPage(
        async () => new Response(null, { status: 500 }),
        true,
        reverse ? rows.reverse() : rows,
        'EUR',
      );
      try {
        await flushPromises();
        expect(w.get('h1 + p').text()).toMatch(/EUR.*Sep 1\b/);
        const euro = w.get('[data-testid="rate-row-EUR"]');
        expect(euro.text()).toMatch(/Display currency.*Sep 1\b.*out of date/i);
        expect(euro.get('button').attributes('aria-label')).toBe('1 EUR = $1.16');
        expect(w.get('[data-testid="rate-row-KZT"]').text()).toContain('Sep 16');
        expect(w.get('[data-testid="rate-row-USD"]').text()).toMatch(/EUR.*Sep 1\b/);
        expect(w.get('[data-testid="rate-row-KZT"]').text()).toMatch(/EUR.*Sep 1\b/);
        expect(w.text()).not.toContain('ANG');
      } finally {
        w.unmount();
        onlineManager.setOnline(true);
      }
    },
  );

  it.each([
    ['0.' + '0'.repeat(17) + '1', '$\u00a00.' + '0'.repeat(17) + '1'],
    ['0.' + '0'.repeat(18) + '1', 'USD\u00a01e-19'],
    ['0.' + '0'.repeat(99) + '1', 'USD\u00a01e-100'],
    ['0.' + '0'.repeat(100) + '1', 'USD\u00a01e-101'],
    ['0.' + '0'.repeat(400) + '12345678', 'USD\u00a01.23457e-401'],
    ['1' + '0'.repeat(400), 'USD\u00a01e+400'],
  ])(
    'keeps extreme manual rates and their neighbours readable (case %#)',
    async (value, expected) => {
      const input = ManualRateInputSchema.parse({ base: 'BTC', value, date: '2026-09-11' });
      const w = mountRatesPage(async () => new Response(null, { status: 500 }), false, [
        ...rates,
        { ...input, quote: 'USD', source: 'manual' },
      ]);
      await flushPromises();
      expect(w.get('[data-testid="rate-row-BTC"] button').text()).toBe(expected);
      expect(w.get('[data-testid="rate-row-EUR"] button').text()).toBe('$\u00a01.16');
      w.unmount();
    },
  );

  it('blocks manual rates while the draft is ambiguous', async () => {
    const sent: string[] = [];
    const w = mountRatesPage(async (path, init) => {
      if (init?.method && init.method !== 'GET') sent.push(path);
      return new Response(null, { status: 500 });
    });
    try {
      await flushPromises();
      await w.get('[data-testid="rate-row-EUR"] button').trigger('click');
      await flushPromises();
      const body = new DOMWrapper(document.body);
      const input = body.get('[data-slot="quick-action-amount"] input');
      await input.setValue('1.5');
      await input.setValue('1,000');
      expect(input.attributes('aria-invalid')).toBe('true');
      expect(body.text()).toContain('Check the rate');
      await body.get('[data-slot="quick-action-confirm"]').trigger('click');
      await flushPromises();
      expect(sent).toEqual([]);
    } finally {
      w.unmount();
    }
  });

  it('shows a manual badge and removes the override by base and date', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const fetch = async (path: string, init?: RequestInit) => {
      calls.push([path, init]);
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      return new Response(null, { status: 500 });
    };
    const w = mountRatesPage(fetch, false, [{ ...rates[0]!, date: '2026-09-01' }, rates[1]!]);
    await flushPromises();

    const tiny = w.get('[data-testid="rate-row-KZT"] button');
    expect(tiny.text()).toBe('$\u00a00.0000000123457');
    expect(tiny.attributes('aria-label')).toBe('1 KZT = $0.0000000123457');
    const row = w.get('[data-testid="rate-row-EUR"]');
    expect(row.text()).toContain('manual');

    // The rate itself is a button too: without a label it is read out as just a number.
    expect(row.get('button[aria-label="1 EUR = $1.16"]').text()).toBe('$\u00a01.16');

    await row.get('button[aria-label="Remove manual rate"]').trigger('click');
    await flushPromises();

    const del = calls.find(([, init]) => init?.method === 'DELETE');
    expect(del?.[0]).toBe('/rates/manual?base=EUR&date=2026-09-11');
    w.unmount();
  });

  it('shows the wait of a press in the button, and the wait of a pull in the list', async () => {
    const w = mountRatesPage((path) =>
      path === '/rates/refresh'
        ? new Promise<Response>(() => undefined)
        : Promise.resolve(new Response(JSON.stringify(rates), { status: 200 })),
    );
    await flushPromises();
    const button = () => bar.action.value!;
    const list = () => w.findComponent(PullToRefresh);
    button().onSelect!();
    await flushPromises();
    expect(button().pending).toBe(true);
    expect(list().props('refreshing')).toBeFalsy();
    expect(list().props('disabled')).toBe(true);
    w.unmount();

    const again = mountRatesPage((path) =>
      path === '/rates/refresh'
        ? new Promise<Response>(() => undefined)
        : Promise.resolve(new Response(JSON.stringify(rates), { status: 200 })),
    );
    await flushPromises();
    void pull(again);
    await flushPromises();
    expect(button().pending).toBe(false);
    expect(button().disabled).toBe(true);
    again.unmount();
  });

  /* The gesture has no keyboard, so the test drives what the gesture drives. */
  const pull = (w: ReturnType<typeof mountRatesPage>) =>
    (w.findComponent(PullToRefresh).vm as unknown as { refresh: () => Promise<void> }).refresh();

  const refreshed = (body: unknown) => async (path: string, init?: RequestInit) => {
    if (path === '/rates/refresh' && init?.method === 'POST')
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    if (path.startsWith('/rates')) return new Response(JSON.stringify(rates), { status: 200 });
    return new Response(null, { status: 500 });
  };

  it('asks the API for fresh rates when the list is pulled down, and refetches them', async () => {
    toast.mockClear();
    const paths: string[] = [];
    const fetch = async (path: string, init?: RequestInit) => {
      paths.push(path);
      return refreshed({
        stored: 4,
        refreshed: true,
        refreshedAt: '2026-09-20T09:00:00.000Z',
      })(path, init);
    };
    const w = mountRatesPage(fetch);
    await flushPromises();

    await pull(w);
    await flushPromises();

    // The refresh invalidates the rates query, so the table is read again after it.
    const refreshCall = paths.indexOf('/rates/refresh');
    expect(refreshCall).toBeGreaterThanOrEqual(0);
    expect(paths.slice(refreshCall + 1)).toContain('/rates');
    expect(toast).not.toHaveBeenCalled();
    w.unmount();
  });

  it('says the rates are already the latest, calmly, rather than reporting a failure', async () => {
    toast.mockClear();
    const w = mountRatesPage(
      refreshed({ stored: 0, refreshed: false, refreshedAt: '2026-09-20T09:00:00.000Z' }),
    );
    await flushPromises();

    await pull(w);
    await flushPromises();

    expect(toast).toHaveBeenCalledWith('No new rates available.');
    w.unmount();
  });

  it('keeps the list when the refresh fails, and says so', async () => {
    toast.mockClear();
    const fetch = async (path: string, init?: RequestInit) => {
      if (path === '/rates/refresh' && init?.method === 'POST')
        return new Response(JSON.stringify({ code: 'PROVIDER_FAILED', message: 'boom' }), {
          status: 502,
          headers: { 'content-type': 'application/json' },
        });
      return new Response(JSON.stringify(rates), { status: 200 });
    };
    const w = mountRatesPage(fetch);
    await flushPromises();

    await pull(w);
    await flushPromises();

    expect(toast).toHaveBeenCalledWith('Couldn’t fetch the rates. Try again in a moment.');
    expect(w.find('[data-testid="rate-row-EUR"]').exists()).toBe(true);
    w.unmount();
  });

  describe('with no connection', () => {
    afterEach(() => onlineManager.setOnline(true));

    /* Every write fails before it leaves; the table is what the device already had. */
    const offlineFetch = async (path: string, init?: RequestInit) => {
      if (init?.method !== undefined && init.method !== 'GET') throw new NotSentError();
      return path.startsWith('/rates')
        ? new Response(JSON.stringify(rates), { status: 200 })
        : new Response(null, { status: 500 });
    };
    const notSaved = 'No connection, so nothing was saved. Try again when you’re back online.';

    it('says a manual rate was not removed', async () => {
      toast.mockClear();
      const w = mountRatesPage(offlineFetch, true);
      await flushPromises();
      onlineManager.setOnline(false);

      await w
        .get('[data-testid="rate-row-EUR"] button[aria-label="Remove manual rate"]')
        .trigger('click');

      await vi.waitFor(() => expect(said(toast)).toContain(notSaved), { timeout: 3000 });
      w.unmount();
    }, 10000);

    /* A refresh is no write of the person's: it ends at once and says the rates did not come. */
    it('ends a pull at once, and says the rates could not be fetched', async () => {
      toast.mockClear();
      const w = mountRatesPage(offlineFetch, true);
      await flushPromises();
      onlineManager.setOnline(false);

      void pull(w);

      await vi.waitFor(
        () =>
          expect(toast).toHaveBeenCalledWith('Couldn’t fetch the rates. Try again in a moment.'),
        { timeout: 1500 },
      );
      w.unmount();
    }, 10000);
  });
});
