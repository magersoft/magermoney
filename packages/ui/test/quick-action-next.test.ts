import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent, h, reactive, ref } from 'vue';
import QuickActionSheet from '../src/components/quick-action/QuickActionSheet.vue';

/**
 * One sheet that stays open for several records in a row: the next one starts
 * with nothing of the last, in the same field, so a phone keeps its keys up.
 */
const state = reactive({ open: true, amount: '' });
const sheet = ref<InstanceType<typeof QuickActionSheet>>();
const Screen = defineComponent(
  () => () =>
    h(
      QuickActionSheet,
      {
        ref: sheet,
        open: state.open,
        title: 'Обновить остаток',
        amount: state.amount,
        amountLabel: 'Сумма',
        amountInvalidText: 'Это не сумма',
        code: 'USD',
        confirmLabel: 'Записать',
        closeLabel: 'Закрыть',
        'onUpdate:open': (now: boolean) => (state.open = now),
        'onUpdate:amount': (amount: string) => (state.amount = amount),
      },
      { beside: () => h('button', { id: 'skip' }, 'Пропустить') },
    ),
);
const amount = () => document.querySelector<HTMLInputElement>('[data-slot="money-input"]')!;
const type = async (text: string) => {
  amount().value = text;
  amount().dispatchEvent(new Event('input', { bubbles: true }));
  await flushPromises();
};
const tapBeside = async () => {
  await new Promise((resolve) => setTimeout(resolve));
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve));
  await flushPromises();
};
let wrapper: ReturnType<typeof mount>;
async function open() {
  Object.assign(state, { open: true, amount: '' });
  wrapper = mount(Screen, { attachTo: document.body });
  await flushPromises();
}
afterEach(() => {
  wrapper.unmount();
  document.body.innerHTML = '';
});

describe('a sheet that goes on to the next record', () => {
  it('takes away text that was no amount, and what was said of it, and keeps the field', async () => {
    await open();
    const field = amount();
    field.focus();
    await type('12abc');
    expect(document.body.textContent).toContain('Это не сумма');

    sheet.value!.startOver();
    await flushPromises();
    expect(amount()).toBe(field);
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
    expect(document.body.textContent).not.toContain('Это не сумма');
  });

  it('is not held by what was typed for the last one', async () => {
    await open();
    await type('100');
    await tapBeside();
    expect(state.open).toBe(true);

    state.amount = '';
    sheet.value!.startOver();
    await flushPromises();
    await tapBeside();
    expect(state.open).toBe(false);
  });

  it('has a place beside the button for the other way on', async () => {
    await open();
    const footer = document.querySelector('[data-slot="quick-action-footer"]')!;
    const buttons = [...footer.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Пропустить', 'Записать']);
  });
});
