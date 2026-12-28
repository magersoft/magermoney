import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import { toast } from 'vue-sonner';
import { Toaster } from '../src/index';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const wait = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await nextTick();
};
/** Up for a second, with a button. */
async function up() {
  const wrapper = mount(Toaster, { attachTo: document.body });
  toast('Saved', { duration: 1000, action: { label: 'Undo', onClick: () => {} } });
  await wait(20);
  const button = wrapper.find<HTMLButtonElement>('[data-button]');
  return { wrapper, button, there: () => wrapper.find('[data-sonner-toast]').exists() };
}

it('does not leave while the focus is on its button, whatever the pointer does', async () => {
  const { wrapper, button, there } = await up();
  button.element.focus();
  await wait(5000);
  expect(there()).toBe(true);
  await wrapper.find('[data-sonner-toaster]').trigger('mouseenter');
  await wrapper.find('[data-sonner-toaster]').trigger('mouseleave');
  await wait(5000);
  expect(there()).toBe(true);
  button.element.blur();
  await wait(2000);
  expect(there()).toBe(false);
  wrapper.unmount();
});

it('leaves in time once something else is pressed, though the focus was left on it', async () => {
  const { wrapper, button, there } = await up();
  button.element.focus();
  await wait(2000);
  expect(there()).toBe(true);
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  await wait(2000);
  expect(there()).toBe(false);
  wrapper.unmount();
});

it('is not held by a tap on itself', async () => {
  const { wrapper, there } = await up();
  const item = wrapper.find<HTMLElement>('[data-sonner-toast]').element;
  /* The keyboard would come with a ring, a finger does not. */
  item.matches = (s: string) => !s.includes(':focus-visible');
  item.focus();
  await wait(2000);
  expect(there()).toBe(false);
  wrapper.unmount();
});
