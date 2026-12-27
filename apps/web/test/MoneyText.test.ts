import { describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import type { CurrencyDto, ProfileDto, RateDto } from '@magermoney/contracts';
import MoneyText from '../src/modules/rates/ui/MoneyText.vue';
import {
  resetDisplayCurrency,
  useDisplayCurrency,
} from '../src/modules/rates/application/use-display-currency.js';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';

const profile: ProfileDto = {
  id: '11111111-1111-4111-8111-111111111111',
  displayName: null,
  locale: 'en',
  defaultCurrency: 'USD',
  reportingCurrencies: ['USD', 'EUR', 'KZT', 'CAD'],
  onboardingCompletedAt: null,
  avatarEmoji: null,
  avatarColor: null,
};

const currency = (code: string, kind: CurrencyDto['kind'] = 'fiat'): CurrencyDto => ({
  code,
  kind,
  scale: 2,
  symbol: null,
  nameRu: null,
  nameEn: code,
  icon: null,
  rateSource: 'open-er-api',
});

const rates: RateDto[] = [
  { base: 'CAD', quote: 'USD', value: '0.8', date: '2026-09-11', source: 'api' },
  { base: 'EUR', quote: 'USD', value: '1.16', date: '2026-09-11', source: 'api' },
];

/** The screen never fetches here: the cache is seeded, which is what an offline reload looks like. */
function mountMoneyText(amount = '100') {
  resetDisplayCurrency();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(['me'], profile);
  queryClient.setQueryData(
    ['currencies', 'connected'],
    [currency('USD'), currency('EUR'), currency('KZT'), currency('CAD')],
  );
  queryClient.setQueryData(['rates', null], rates);

  const Probe = defineComponent({
    setup() {
      return () => h(MoneyText, { amount, currency: 'EUR' });
    },
  });

  return mount(Probe, {
    global: {
      plugins: [
        [VueQueryPlugin, { queryClient }],
        createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages: { ru, en } }),
      ],
      provide: { api: { fetch: () => Promise.reject(new Error('offline')) } },
    },
  });
}

describe('MoneyText', () => {
  it('converts into the display currency and formats it', async () => {
    const wrapper = mountMoneyText();
    await flushPromises();

    expect(wrapper.text()).toContain('$116.00');
  });

  it('identifies an ambiguous dollar exactly once', async () => {
    const wrapper = mountMoneyText();
    await flushPromises();
    useDisplayCurrency().set('CAD');
    await flushPromises();
    expect(wrapper.text().match(/CAD/g)).toHaveLength(1);
    wrapper.unmount();
  });

  it('keeps the original decimal and chosen display currency when switching languages', async () => {
    const raw = '9007199254740993.125';
    const wrapper = mountMoneyText(raw);
    await flushPromises();
    useDisplayCurrency().set('EUR');
    await flushPromises();
    expect(wrapper.get('[data-amount]').text()).toBe('€9,007,199,254,740,993.13');
    wrapper.vm.$i18n.locale = 'ru';
    await flushPromises();
    expect(wrapper.get('[data-amount]').text().replace(/\s/g, ' ')).toBe(
      '9 007 199 254 740 993,13 €',
    );
    expect(useDisplayCurrency().current.value).toBe('EUR');
    expect(wrapper.getComponent(MoneyText).props('amount')).toBe(raw);
    wrapper.unmount();
  });

  it('says so when the date has no rate for the display currency', async () => {
    const wrapper = mountMoneyText();
    await flushPromises();

    useDisplayCurrency().set('KZT');
    await flushPromises();

    expect(wrapper.text()).toContain('—');
    expect(wrapper.get('[data-amount]').attributes('title')).toMatch(/No rate for KZT on Sep 11/);
    wrapper.vm.$i18n.locale = 'ru';
    await flushPromises();
    expect(wrapper.get('[data-amount]').attributes('title')).toContain(
      'Нет курса KZT на 11 сентября',
    );
  });
});
