import { DOMWrapper, flushPromises } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { apiOf, mountAt } from './fixtures/income-mount';
import QuickActions from '@/app/QuickActions.vue';
import ru from '@/locales/ru.json';
import UnsavedNotice from '@/modules/unsaved/ui/UnsavedNotice.vue';

vi.mock('@/modules/unsaved/application/use-unsaved-writes', () => ({
  useUnsavedWrites: () => ({ writes: { value: [{}] } }),
}));
const request = vi.hoisted(() => vi.fn());
vi.mock('@/shared/layout/lazy-component', async (load) => ({
  ...(await load<typeof import('@/shared/layout/lazy-component')>()),
  retryingImport: () => request,
}));
it('warns about the list, keeps the writes and retries when the list is reopened', async () => {
  request
    .mockReset()
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockRejectedValue(new Error('Failed to fetch dynamically imported module'));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const body = new DOMWrapper(document.body);
  const { wrapper } = await mountAt(
    UnsavedNotice,
    '/',
    apiOf(() => undefined),
  );
  try {
    await wrapper.get('button').trigger('click');
    await vi.advanceTimersByTimeAsync(220);
    expect(body.get('[data-testid="sheet-fallback"] [role="status"]').text()).toContain('список');
    await vi.advanceTimersByTimeAsync(9780);
    expect(body.get('[role="alert"]').text()).toContain('Записи остались на устройстве');
    expect(body.find('[data-testid="route-reload"]').exists()).toBe(true);
    await body.get('[data-testid="sheet-fallback-close"]').trigger('click');
    await flushPromises();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(request).toHaveBeenCalledTimes(2);
    expect(body.get('[role="alert"]').text()).toContain('Список не загрузился');
    expect(body.get('[role="alert"]').text()).toContain('Записи остались на устройстве');
    expect(body.get('[role="alert"]').text()).not.toContain('операцию');
    await body.get('[data-testid="sheet-fallback-close"]').trigger('click');
    await flushPromises();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    wrapper.unmount();
    vi.useRealTimers();
  }
});

it.each(['expense', 'transfer', 'inflow'] as const)(
  'names the missing %s form and offers a reload after ten seconds',
  async (kind) => {
    request.mockReset().mockImplementation(() => new Promise(() => {}));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const body = new DOMWrapper(document.body);
    const { wrapper } = await mountAt(
      QuickActions,
      '/',
      apiOf(() => undefined),
      { props: { open: true } },
    );
    try {
      expect(request).toHaveBeenCalledTimes(2);
      await body.get(`[data-testid="segment-${kind}"]`).trigger('click');
      await vi.advanceTimersByTimeAsync(9999);
      const sheet = body.get('[data-testid="sheet-fallback"]');
      expect(sheet.attributes('role')).toBe('dialog');
      const title = document.getElementById(sheet.attributes('aria-labelledby')!);
      expect(title?.textContent?.trim()).toBe(ru.quick.types[kind]);
      expect(sheet.find('[role="alert"]').exists()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(sheet.get('[role="alert"]').text()).toContain('Форма загружается дольше обычного');
      expect(sheet.get('[data-testid="route-reload"]').text()).toBe(ru.route.reload);
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  },
);

it('does not start speculative imports offline before installation, but a tap still asks', async () => {
  request.mockReset().mockImplementation(() => new Promise(() => {}));
  vi.stubGlobal(
    'navigator',
    Object.create(navigator, { onLine: { value: false }, serviceWorker: { value: undefined } }),
  );
  try {
    const { wrapper } = await mountAt(
      QuickActions,
      '/',
      apiOf(() => undefined),
      { props: { open: true } },
    );
    try {
      expect(request).not.toHaveBeenCalled();
      await new DOMWrapper(document.body).get('[data-testid="segment-transfer"]').trigger('click');
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      wrapper.unmount();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
