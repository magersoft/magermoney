import { describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import {
  resetDisplayCurrency,
  useDisplayCurrency,
} from '../src/modules/rates/application/use-display-currency.js';
import { apiOf, mountAt } from './fixtures/income-mount.js';

/** Shows what a screen mounted through the fixture is told to count in. */
const Probe = defineComponent({
  setup() {
    const { current, options } = useDisplayCurrency();
    return () =>
      h('output', [
        h('span', { 'data-testid': 'current' }, current.value),
        h('span', { 'data-testid': 'options' }, options.value.join(',')),
      ]);
  },
});

describe('income-mount fixture', () => {
  /*
   * Without a profile the display currency falls back to USD and the switch is
   * empty. A fixture profile the app rejects, or one in USD, would leave every
   * screen test passing on that fallback.
   */
  it("hands screens the profile's currency, not the fallback", async () => {
    resetDisplayCurrency();
    const { wrapper } = await mountAt(
      Probe,
      '/',
      apiOf(() => undefined),
    );
    await flushPromises();

    expect(wrapper.get('[data-testid="current"]').text()).toBe('EUR');
    expect(wrapper.get('[data-testid="options"]').text()).toBe('EUR,USD');
    wrapper.unmount();
  });
});
