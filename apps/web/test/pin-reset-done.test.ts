import { expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { mount } from '@vue/test-utils';
import PinResetDone from '../src/app/PinResetDone.vue';
import { i18n } from '../src/app/i18n.js';
import { PIN_RESET_KEY, type PinResetState } from '../src/modules/auth';

const push = vi.hoisted(() => vi.fn());
vi.mock('vue-router', async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ push }),
}));

function open(state: PinResetState) {
  const reset = { state: ref(state), dismiss: vi.fn(() => (reset.state.value = null)) };
  const w = mount(PinResetDone, {
    global: { plugins: [i18n], provide: { [PIN_RESET_KEY as symbol]: reset } },
  });
  return { w, reset };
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

it.each<PinResetState>(['working', 'unavailable', 'expired', 'rejected', null])(
  'says nothing in the app at %s',
  (state) => {
    expect(open(state).w.find('[data-testid="reset-done"]').exists()).toBe(false);
  },
);
