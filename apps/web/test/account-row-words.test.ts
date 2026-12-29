import { afterEach, describe, expect, it } from 'vitest';
import { mount, type VueWrapper } from '@vue/test-utils';
import { createI18n } from 'vue-i18n';
import { CurrencyRegistry, Money } from '@magermoney/domain';
import { GRAPHITE } from '@magermoney/ui';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import AccountRow from '../src/modules/accounts/ui/AccountRow.vue';

/*
 * The names of countries come apart from the entry, and every screen that shows one has
 * to bring them. On the page some neighbour always has, so the row stands here alone.
 */
let wrapper: VueWrapper | undefined;
afterEach(() => wrapper?.unmount());

const euro = CurrencyRegistry.sample().get('EUR')._unsafeUnwrap();

describe('an account in the list, with nothing around it', () => {
  it.each([
    { locale: 'ru', country: 'Португалия' },
    { locale: 'en', country: 'Portugal' },
  ])('names its country in $locale', ({ locale, country }) => {
    wrapper = mount(AccountRow, {
      props: {
        fill: GRAPHITE,
        row: {
          id: 'a',
          name: 'East',
          kind: 'bank_account',
          credit: false,
          last4: null,
          bank: null,
          country: 'PT',
          pinned: false,
          balance: Money.of('10', euro),
          written: true,
          oldFor: null,
          converted: undefined,
        },
        needsCode: () => false,
      },
      global: {
        plugins: [createI18n({ legacy: false, locale, messages: { ru, en } })],
        stubs: { RouterLink: { template: '<a><slot /></a>' } },
      },
    });
    expect(wrapper.text()).toContain(country);
    expect(wrapper.text()).not.toContain('country.');
  });
});
