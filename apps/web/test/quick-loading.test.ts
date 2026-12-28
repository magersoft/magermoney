import { DOMWrapper, flushPromises } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import QuickActions from '../src/app/QuickActions.vue';
import { apiOf, mountAt } from './fixtures/income-mount.js';

const loading = vi.hoisted(() => ({ missing: true, requests: 0 }));
vi.mock('@/modules/plan', async () => {
  const { defineComponent, h } = await import('vue');
  const sheet = defineComponent({
    props: { open: Boolean },
    setup: (props) => () => (props.open ? h('div', { 'data-testid': 'loaded' }) : null),
  });
  return {
    get OperationSheet() {
      loading.requests++;
      if (loading.missing) throw new TypeError('Failed to fetch dynamically imported module');
      return sheet;
    },
  };
});

it('keeps a failed warm-up quiet and lets the person close and retry a missing quick sheet', async () => {
  const { wrapper } = await mountAt(
    QuickActions,
    '/',
    apiOf(() => undefined),
  );
  const body = new DOMWrapper(document.body);
  try {
    expect(loading.requests).toBe(1);
    expect(body.find('[data-testid="sheet-fallback"]').exists()).toBe(false);
    await wrapper.get('[data-testid="fab"]').trigger('click');
    await vi.dynamicImportSettled();
    expect(loading.requests).toBe(2);
    expect(body.get('[data-testid="sheet-fallback"]').find('[role="alert"]').exists()).toBe(true);
    await body.get('[data-testid="sheet-fallback-close"]').trigger('click');
    await flushPromises();
    expect(body.find('[data-testid="sheet-fallback"]').exists()).toBe(false);
    loading.missing = false;
    await wrapper.get('[data-testid="fab"]').trigger('click');
    await vi.dynamicImportSettled();
    expect(body.find('[data-testid="loaded"]').exists()).toBe(true);
  } finally {
    wrapper.unmount();
  }
});
