import { ArrowDownLeftIcon, ArrowUpRightIcon, WalletIcon } from '@lucide/vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import KindPicker from '../src/components/kind-picker/KindPicker.vue';

const options = [
  { value: 'balance', label: 'Остаток', icon: WalletIcon },
  { value: 'inflow', label: 'Поступление', icon: ArrowDownLeftIcon, tone: 'in' as const },
  {
    value: 'expense',
    label: 'Расход',
    name: 'Регулярный расход',
    icon: ArrowUpRightIcon,
    tone: 'out' as const,
  },
];
const mountIt = (modelValue = 'balance') =>
  mount(KindPicker, {
    props: { modelValue, options },
    attrs: { 'aria-label': 'Что записываем', class: 'flex-1' },
    attachTo: document.body,
  });

describe('KindPicker', () => {
  it('is one named radio group with one tab stop', () => {
    const w = mountIt('inflow');
    expect(w.get('[role="radiogroup"]').attributes('aria-label')).toBe('Что записываем');
    const radios = w.findAll('[role="radio"]');
    expect(radios.map((r) => r.attributes('aria-checked'))).toEqual(['false', 'true', 'false']);
    expect(radios.map((r) => r.attributes('tabindex'))).toEqual(['-1', '0', '-1']);
    w.unmount();
  });

  it('shows a short word, says the whole name, and keeps the icon out of it', () => {
    const w = mountIt();
    const expense = w.get('[data-value="expense"]');
    expect(expense.text()).toBe('Расход');
    expect(expense.attributes('aria-label')).toBe('Регулярный расход');
    expect(w.get('[data-value="balance"]').attributes('aria-label')).toBeUndefined();
    for (const icon of w.findAll('svg')) expect(icon.attributes('aria-hidden')).toBe('true');
    /* A word is never cut to fit. */
    expect(w.html()).not.toContain('truncate');
    w.unmount();
  });

  it('gives the colour of its amounts to the icon of the chosen kind only', async () => {
    const w = mountIt('expense');
    const icon = (kind: string) => w.get(`[data-value="${kind}"] svg`).classes();
    expect(icon('expense')).toContain('text-negative');
    expect(icon('inflow')).not.toContain('text-positive');
    await w.setProps({ modelValue: 'inflow' });
    expect(icon('inflow')).toContain('text-positive');
    expect(icon('expense')).not.toContain('text-negative');
    /* And the choice is seen without the colour. */
    expect(w.get('[data-value="inflow"]').classes()).toContain('font-semibold');
    w.unmount();
  });

  it('moves by the arrows round both ends and takes the focus along', async () => {
    const w = mountIt('balance');
    await w.get('[data-value="balance"]').trigger('keydown', { key: 'ArrowLeft' });
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['expense']);
    expect(document.activeElement).toBe(w.get('[data-value="expense"]').element);
    await w.get('[data-value="expense"]').trigger('keydown', { key: 'ArrowRight' });
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['balance']);
    w.unmount();
  });
});
