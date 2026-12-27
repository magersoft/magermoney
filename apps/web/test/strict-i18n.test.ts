import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { createI18n, useI18n } from 'vue-i18n';
import { expect, it } from 'vitest';

it('rejects a missing parameter even when a mounted screen passes a spread', () => {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: { due: 'Due {date}' } },
  });
  const Screen = defineComponent({
    setup() {
      const { t } = useI18n();
      return () => h('p', t('due', { ...{} }));
    },
  });
  expect(() =>
    mount(Screen, { global: { plugins: [i18n], config: { warnHandler: () => {} } } }),
  ).toThrow('Missing translation parameter en:due {date}');
});
