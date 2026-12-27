import { expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import { mount } from '@vue/test-utils';
import PinResetDone from '../src/app/PinResetDone.vue';
import { i18n } from '../src/app/i18n.js';
import { PIN_RESET_KEY, type PinResetState } from '../src/modules/auth';
import { PRIVACY_KEY } from '../src/shared/privacy';

const push = vi.hoisted(() => vi.fn());
vi.mock('vue-router', async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ push }),
}));

function open(state: PinResetState, on = false) {
  const reset = { state: ref(state), dismiss: vi.fn(() => (reset.state.value = null)) };
  const enabled = ref(on);
  const provide = { [PIN_RESET_KEY as symbol]: reset, [PRIVACY_KEY as symbol]: { enabled } };
  const w = mount(PinResetDone, { global: { plugins: [i18n], provide } });
  return { w, reset, enabled };
}

it('offers a new PIN once the old one is off, and lets the person go without', async () => {
  const { w, reset } = open('done');
  await w.get('[data-testid="reset-later"]').trigger('click');
  expect(reset.dismiss).toHaveBeenCalledOnce();
  expect(push).not.toHaveBeenCalled();
  expect(w.find('[data-testid="reset-done"]').exists()).toBe(false);
});

it('leads to where the PIN is set, and does not ask again', async () => {
  const { w, reset } = open('done');
  await w.get('[data-testid="reset-set"]').trigger('click');
  expect(push).toHaveBeenCalledExactlyOnceWith('/settings/lock');
  expect(reset.dismiss).toHaveBeenCalledOnce();
});

it('goes once a PIN is set some other way, and does not come back when that one is taken off', async () => {
  const { w, reset, enabled } = open('done');
  enabled.value = true;
  await nextTick();
  expect(w.find('[data-testid="reset-done"]').exists()).toBe(false);
  expect(reset.dismiss).toHaveBeenCalledOnce();
  enabled.value = false;
  await nextTick();
  expect(w.find('[data-testid="reset-done"]').exists()).toBe(false);
});

it('waits for the old PIN to be gone, and offers a new one then', async () => {
  // The app may be drawn between the two: the PIN is off, and this tab has not heard yet.
  const { w, enabled } = open('done', true);
  expect(w.find('[data-testid="reset-done"]').exists()).toBe(false);
  enabled.value = false;
  await nextTick();
  expect(w.find('[data-testid="reset-done"]').exists()).toBe(true);
});

it.each<PinResetState>(['working', 'unavailable', 'expired', 'rejected', null])(
  'says nothing in the app at %s',
  (state) => {
    expect(open(state).w.find('[data-testid="reset-done"]').exists()).toBe(false);
  },
);
