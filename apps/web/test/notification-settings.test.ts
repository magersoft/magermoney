import { expect, it, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { i18n } from '@/app/i18n';
import { NotificationsPage } from '@/modules/notifications';

it('opens without asking and explains unsupported browsers', async () => {
  const fetch = vi.fn();
  const wrapper = mount(NotificationsPage, {
    global: { plugins: [i18n], provide: { api: { fetch }, apiOwnerId: () => crypto.randomUUID() } },
  });
  await flushPromises();
  expect(fetch).not.toHaveBeenCalled();
  expect(wrapper.text()).toContain('браузер');
  expect(wrapper.find('[role="switch"]').exists()).toBe(false);
  wrapper.unmount();
});
