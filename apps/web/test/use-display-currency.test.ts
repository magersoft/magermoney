import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import {
  createDisplayCurrency,
  resetDisplayCurrency,
  useDisplayCurrency,
} from '../src/modules/rates/application/use-display-currency.js';
import { API_KEY } from '../src/shared/api/use-api.js';
describe('display currency', () => {
  it('takes the profile default once the profile arrives', async () => {
    const profile = ref<{ defaultCurrency: string; reportingCurrencies: string[] } | undefined>(
      undefined,
    );
    const d = createDisplayCurrency(profile, { get: () => null, set: () => {} });

    profile.value = { defaultCurrency: 'EUR', reportingCurrencies: ['USD', 'EUR'] };
    await nextTick();

    expect(d.current.value).toBe('EUR');
  });

  it('takes the remembered choice once the profile arrives', async () => {
    const profile = ref<{ defaultCurrency: string; reportingCurrencies: string[] } | undefined>(
      undefined,
    );
    const d = createDisplayCurrency(profile, { get: () => 'RUB', set: () => {} });

    profile.value = { defaultCurrency: 'EUR', reportingCurrencies: ['USD', 'EUR', 'RUB'] };
    await nextTick();

    expect(d.current.value).toBe('RUB');
  });

  it('keeps a choice made before the profile arrived', async () => {
    const profile = ref<{ defaultCurrency: string; reportingCurrencies: string[] } | undefined>(
      undefined,
    );
    const d = createDisplayCurrency(profile, { get: () => null, set: () => {} });

    d.set('USD');
    profile.value = { defaultCurrency: 'EUR', reportingCurrencies: ['USD', 'EUR'] };
    await nextTick();

    expect(d.current.value).toBe('USD');
  });

  it('starts from the profile default and only accepts listed options', () => {
    const profile = ref({ defaultCurrency: 'EUR', reportingCurrencies: ['EUR', 'USD', 'RUB'] });
    const d = createDisplayCurrency(profile, { get: () => null, set: () => {} });
    expect(d.current.value).toBe('EUR');
    d.set('USD');
    expect(d.current.value).toBe('USD');
    d.set('KZT');
    expect(d.current.value).toBe('USD');
  });
  it('moves off a currency that was taken out of the switch', async () => {
    const profile = ref({ defaultCurrency: 'EUR', reportingCurrencies: ['EUR', 'USD', 'RUB'] });
    const d = createDisplayCurrency(profile, { get: () => null, set: () => {} });
    d.set('RUB');
    expect(d.current.value).toBe('RUB');

    // The ruble is unmarked on the currencies screen.
    profile.value = { defaultCurrency: 'EUR', reportingCurrencies: ['EUR', 'USD'] };
    await nextTick();

    // Whatever it lands on, it is something the switch actually offers.
    expect(d.options.value).toContain(d.current.value);
    expect(d.current.value).toBe('EUR');
  });

  it('never leaves the switch empty: one currency is still a display currency', () => {
    const profile = ref({ defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
    const d = createDisplayCurrency(profile, { get: () => 'EUR', set: () => {} });
    expect(d.current.value).toBe('USD');
    expect(d.options.value).toEqual(['USD']);
  });

  it('restores a remembered choice when still listed, else falls back', () => {
    const profile = ref({ defaultCurrency: 'EUR', reportingCurrencies: ['EUR', 'USD'] });
    expect(createDisplayCurrency(profile, { get: () => 'USD', set: () => {} }).current.value).toBe(
      'USD',
    );
    expect(createDisplayCurrency(profile, { get: () => 'KZT', set: () => {} }).current.value).toBe(
      'EUR',
    );
  });
});

describe('the one switch for the whole app', () => {
  const profile = (reportingCurrencies: string[]) => ({
    id: '99999999-9999-4999-8999-999999999999',
    displayName: null,
    locale: 'ru',
    defaultCurrency: 'USD',
    reportingCurrencies,
    onboardingCompletedAt: null,
    avatarEmoji: null,
    avatarColor: null,
  });
  let served = profile(['USD', 'EUR']);
  const api = {
    fetch: vi.fn(
      async () =>
        new Response(JSON.stringify(served), { headers: { 'content-type': 'application/json' } }),
    ),
  };
  /** The account's root: it asks for the switch first, and shows what the switch offers. */
  const Root = defineComponent({
    setup() {
      const { options } = useDisplayCurrency();
      return () => h('p', options.value.join(','));
    },
  });
  const mounted: VueWrapper[] = [];
  const mountRoot = (qc: QueryClient) => {
    const w = mount(Root, {
      global: { plugins: [[VueQueryPlugin, { queryClient: qc }]], provide: { [API_KEY]: api } },
    });
    mounted.push(w);
    return w;
  };

  afterEach(() => {
    for (const w of mounted.splice(0)) w.unmount();
    resetDisplayCurrency();
    served = profile(['USD', 'EUR']);
  });

  it('reads the profile afresh once the root that asked for it is gone', async () => {
    // The person's app is taken down (the session lapsed) and built again when they are back.
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const first = mountRoot(qc);
    await vi.waitFor(() => expect(first.text()).toBe('USD,EUR'));
    first.unmount();

    // Meanwhile the ruble was added to the switch on another device.
    served = profile(['USD', 'EUR', 'RUB']);
    const again = mountRoot(qc);
    await qc.invalidateQueries();
    await flushPromises();

    await vi.waitFor(() => expect(again.text()).toBe('USD,EUR,RUB'));
  });
});
