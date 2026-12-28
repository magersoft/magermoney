import { afterEach, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, shallowRef } from 'vue';
import { mount } from '@vue/test-utils';
import { useNoticeEdge } from '../src/shared/layout/notice-edge';

const edge = () => document.documentElement.style.getPropertyValue('--notice-edge');
let box = { bottom: 0, height: 0 };
const Shell = defineComponent(() => {
  const notices = shallowRef<HTMLElement | null>(null);
  useNoticeEdge(notices);
  return () => h('div', { ref: notices });
});
const show = async (now: typeof box) => {
  box = now;
  window.dispatchEvent(new Event('scroll'));
  await nextTick();
};
afterEach(() => vi.restoreAllMocks());

it('says how far down the notice reaches, and nothing without one', async () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ top: 0, left: 0, right: 0, x: 0, y: 0, width: 0, ...box }) as DOMRect,
  );
  const shell = mount(Shell, { attachTo: document.body });
  await show({ bottom: 24, height: 0 });
  expect(edge()).toBe('0px');
  await show({ bottom: 83.5, height: 60 });
  expect(edge()).toBe('84px');
  /* It goes by with the page. */
  await show({ bottom: -40, height: 60 });
  expect(edge()).toBe('0px');
  await show({ bottom: 84, height: 60 });
  shell.unmount();
  expect(edge()).toBe('0px');
});
