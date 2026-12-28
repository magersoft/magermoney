import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import QuickActions from '../src/app/QuickActions.vue';
import ru from '../src/locales/ru.json';

vi.mock('vue-router', async (load) => ({
  ...(await load<typeof import('vue-router')>()),
  useRoute: () => ({ path: '/' }),
}));
vi.mock('@/modules/accounts', async () => {
  const { defineComponent, h } = await import('vue');
  return {
    RecordBalanceSheet: defineComponent({
      props: { open: Boolean },
      setup: (props) => () => (props.open ? h('div', { 'data-testid': 'balance-ready' }) : null),
    }),
  };
});

it('opens the balance on the very first tap without waiting for any chunk', async () => {
  const wrapper = mount(QuickActions, {
    attachTo: document.body,
    global: { plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru } })] },
  });
  try {
    await wrapper.get('[data-testid="fab"]').trigger('click');
    expect(new DOMWrapper(document.body).find('[data-testid="balance-ready"]').exists()).toBe(true);
  } finally {
    wrapper.unmount();
    await flushPromises();
  }
});
