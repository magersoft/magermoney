import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import {
  AmountFigure,
  AmountLockup,
  CategoryRow,
  DonutChart,
  formatAmountLockup,
  MoneyInput,
  MoneyRow,
  NoteRow,
  PercentInput,
  PercentRow,
  plainAmount,
  ProgressRule,
  QuickActionSheet,
  revealFirst,
  spokenAmount,
  StatTile,
} from '../src';
import { amountsHidden, bindAmountPrivacy } from '../src/lib/amount-privacy';
import { leaks } from './support/leaks';

enableAutoUnmount(afterEach);

const hidden = ref(true);
const ask = vi.fn<(then?: () => void) => void>();
let release: () => void;
beforeEach(() => {
  hidden.value = true;
  ask.mockReset();
  release = bindAmountPrivacy({
    hidden: () => hidden.value,
    label: () => 'Amount hidden',
    reveal: () => 'Show amounts',
    ask,
  });
});

const A = '1234567.89';
const B = '-7654321';
const usd = { code: 'USD', locale: 'en' } as const;

describe('the mask', () => {
  it('is on until the app says what the person chose, and again once the app is gone', () => {
    hidden.value = false;
    expect(amountsHidden()).toBe(false);
    release();
    expect(amountsHidden()).toBe(true);
  });

  it('lets a later owner’s source outlive the earlier one’s cleanup', () => {
    bindAmountPrivacy({ hidden: () => false, label: () => '', reveal: () => '', ask });
    release();
    expect(amountsHidden()).toBe(false);
  });

  it.each(['0', '7', '-0.01', A, B])('says the same for %s, signed or not', (amount) => {
    for (const signed of [true, false]) {
      expect(plainAmount(formatAmountLockup(amount, { ...usd, signed }))).toBe('$••••');
      expect(plainAmount(formatAmountLockup(amount, { ...usd, locale: 'ru', signed }))).toBe(
        '••••\u00a0$',
      );
      expect(
        plainAmount(formatAmountLockup(amount, { code: 'USDT', locale: 'en', scale: 6, signed })),
      ).toBe('USDT ••••');
    }
  });

  it('keeps the code that qualifies a shared symbol', () => {
    expect(plainAmount(formatAmountLockup(A, { code: 'CAD', locale: 'en' }))).toBe('$•••• CAD');
  });

  it('is spoken in words', () => {
    expect(spokenAmount(formatAmountLockup(A, usd))).toBe('Amount hidden, $');
    hidden.value = false;
    expect(spokenAmount(formatAmountLockup(A, usd))).toBe('$1,234,567.89');
  });

  it.each(['USD', 'CAD', 'BTC'])(
    'names the hidden currency %s once, even with a shared sign',
    (code) => {
      const w = mount(AmountLockup, { props: { amount: A, code, showCode: true } });
      expect(w.get('.sr-only').text()).toBe('Amount hidden, ' + code);
    },
  );
});

describe('what hides itself', () => {
  const things = {
    lockup: (amount: string) =>
      h(AmountLockup, { amount, code: 'USD', variant: 'change' as const }),
    income: (amount: string) => h(AmountLockup, { amount, code: 'USD', variant: 'in' as const }),
    expense: (amount: string) => h(AmountLockup, { amount, code: 'USD', variant: 'out' as const }),
    transfer: (amount: string) =>
      h(AmountLockup, { amount, code: 'USD', variant: 'transfer' as const }),
    tile: (amount: string) =>
      h(StatTile, { label: 'Saved', amount, code: 'USD', delta: Number(amount) / 1e7 }),
    ring: (amount: string) =>
      h(DonutChart, {
        label: 'Plan',
        mode: 'progress',
        amount,
        code: 'USD',
        value: Math.abs(Number(amount)),
        max: 2_000_000,
        caption: `Planned ${amount}`,
        overLabel: 'Over the plan',
        emptyLabel: 'Nothing',
      }),
    split: (amount: string) =>
      h(DonutChart, {
        label: 'Spending',
        amount,
        code: 'USD',
        segments: [
          { id: amount, label: 'Food', amount, value: Math.abs(Number(amount)) },
          { id: 'x', label: 'Rent', amount: '5', value: 5 },
        ],
      }),
    rule: (amount: string) =>
      h(ProgressRule, {
        value: Math.abs(Number(amount)),
        max: 8_000_000,
        label: `Saved ${amount}`,
      }),
    category: (amount: string) =>
      h(CategoryRow, {
        name: 'Food',
        spent: amount,
        limit: '2000000',
        spentValue: Math.abs(Number(amount)),
        limitValue: 2_000_000,
        code: 'USD',
        overLabel: 'Over',
      }),
    figure: (amount: string) =>
      h(AmountFigure, { label: 'Capital by month' }, () => h('i', { style: `height:${amount}px` })),
  };

  it.each(Object.entries(things))(
    '%s: another amount changes nothing, and the old one leaves with the click',
    async (_, thing) => {
      const amount = ref(A);
      const w = mount(defineComponent(() => () => h('div', [thing(amount.value)])));
      const first = w.html();
      amount.value = B;
      await nextTick();
      expect(w.html()).toBe(first);

      hidden.value = false;
      await nextTick();
      expect(w.html()).not.toBe(first);
      expect(leaks(w.element, [B])).not.toEqual([]);
      hidden.value = true;
      await nextTick();
      expect(w.html()).toBe(first);
      expect(leaks(w.element, [B])).toEqual([]);
    },
  );
});

it('looks the same hidden whichever way the money goes, so no colour tells it', () => {
  const page = (variant: 'in' | 'out') =>
    mount(AmountLockup, { props: { amount: A, code: 'USD', variant } }).html();
  expect(page('in')).toBe(page('out'));
  expect(page('in')).not.toMatch(/text-(inflow|outflow)|[+−]/);
  hidden.value = false;
  expect(page('in')).not.toBe(page('out'));
});

it('leaves the progress of steps, which counts no money', () => {
  const rule = (counts: boolean) =>
    mount(ProgressRule, { props: { value: 2, max: 5, label: 'Step 2 of 5', counts } });
  expect(rule(true).get('[role="progressbar"]').attributes('aria-valuenow')).toBe('40');
  expect(rule(false).find('[role="progressbar"]').exists()).toBe(false);
});

describe('a field', () => {
  const Form = defineComponent({
    props: { percent: Boolean },
    setup(props) {
      const value = ref(props.percent ? '0.123456' : A);
      return () =>
        h('label', [
          'Sum',
          props.percent
            ? h(PercentInput, {
                modelValue: value.value,
                locale: 'en',
                'onUpdate:modelValue': (v: string) => (value.value = v),
              })
            : h(MoneyInput, {
                modelValue: value.value,
                scale: 2,
                locale: 'en',
                'onUpdate:modelValue': (v: string) => (value.value = v),
              }),
        ]);
    },
  });

  it.each([false, true])('leaves the page while hidden (percent: %s)', async (percent) => {
    const w = mount(Form, { props: { percent }, attachTo: document.body });
    expect(w.find('input').exists()).toBe(false);
    expect(leaks(document, [percent ? '123456' : A])).toEqual([]);
    expect(w.get('button').text()).toContain('Amount hidden');
    expect(w.get('button').text()).toContain('Show amounts');

    await w.get('button').trigger('click');
    expect(ask).toHaveBeenCalledOnce();
    expect(w.find('input').exists()).toBe(false);

    hidden.value = false;
    await flushPromises();
    ask.mock.calls[0]![0]!();
    await flushPromises();
    expect(document.activeElement).toBe(w.get('input').element);
  });

  it('keeps an unfinished draft and hands the focus over and back', async () => {
    hidden.value = false;
    const w = mount(Form, { attachTo: document.body });
    const input = w.get('input');
    input.element.focus();
    await input.setValue('12.');
    await input.setValue('12.345');
    expect(input.attributes('aria-invalid')).toBe('true');

    hidden.value = true;
    await flushPromises();
    expect(document.activeElement).toBe(w.get('button').element);
    hidden.value = false;
    await flushPromises();
    expect(w.get('input').element.value).toBe('12.345');
    expect(w.get('input').attributes('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(w.get('input').element);
  });

  it.each([
    ['an amount', MoneyRow],
    ['a rate', PercentRow],
  ])('of %s is not said to be wrong while hidden', async (_, row) => {
    hidden.value = false;
    const w = mount(row as typeof MoneyRow, {
      props: { label: 'Sum', modelValue: '', locale: 'en', invalidText: 'not a number', scale: 2 },
    });
    const wrong = () => w.findAll('[data-invalid], [aria-invalid], [data-slot="field-row-error"]');
    await w.get('input').setValue('abc');
    expect(w.text()).toContain('not a number');
    expect(wrong()).not.toEqual([]);
    hidden.value = true;
    await flushPromises();
    expect(w.text()).not.toContain('not a number');
    expect(wrong()).toEqual([]);
  });

  it('does not take the focus from where the person has gone', async () => {
    hidden.value = false;
    const w = mount(
      defineComponent(() => () => [h(Form), h('textarea')]),
      { attachTo: document.body },
    );
    w.get('textarea').element.focus();
    hidden.value = true;
    await flushPromises();
    hidden.value = false;
    await flushPromises();
    expect(document.activeElement).toBe(w.get('textarea').element);
  });
});

describe('a note', () => {
  const text = ref('');
  const Note = defineComponent(
    () => () =>
      h(NoteRow, {
        label: 'Note',
        modelValue: text.value,
        'onUpdate:modelValue': (v: string) => (text.value = v),
        maxlength: 40,
      }),
  );

  it('keeps its label and place, and gives the draft back with the focus', async () => {
    hidden.value = false;
    text.value = '';
    const w = mount(Note, { attachTo: document.body });
    const typed = w.get('input');
    expect(typed.attributes('maxlength')).toBe('40');
    await typed.setValue(`owed ${A}`);
    typed.element.focus();

    hidden.value = true;
    await flushPromises();
    expect(leaks(document, [A])).toEqual([]);
    const stand = w.get('button');
    expect(document.activeElement).toBe(stand.element);
    expect(w.get(`label[for="${stand.attributes('id')}"]`).text()).toBe('Note');
    await stand.trigger('click');
    expect(ask).toHaveBeenCalledOnce();

    hidden.value = false;
    await flushPromises();
    expect(w.get('input').element.value).toBe(`owed ${A}`);
    expect(document.activeElement).toBe(w.get('input').element);
  });

  it('takes the focus back from the question once it is answered', async () => {
    text.value = '';
    const w = mount(Note, { attachTo: document.body });
    await w.get('button').trigger('click');
    // The question took the focus and is gone with it.
    (document.activeElement as HTMLElement).blur();
    hidden.value = false;
    ask.mock.calls[0]![0]!();
    await flushPromises();
    expect(document.activeElement).toBe(w.get('input').element);
  });

  it('looks the same with a note and without one', () => {
    const pages = ['', `owed ${A}`].map((note) => {
      text.value = note;
      const w = mount(Note);
      return w.html().replace(/v-\d+/g, 'id');
    });
    expect(pages[0]).toBe(pages[1]);
  });
});

describe('a financial action', () => {
  it('asks to show the amounts instead of going through', () => {
    const then = () => {};
    expect(revealFirst(then)).toBe(false);
    expect(ask).toHaveBeenCalledExactlyOnceWith(then);
    hidden.value = false;
    expect(revealFirst()).toBe(true);
    expect(ask).toHaveBeenCalledOnce();
  });

  it('is held by the quick sheet, open in its portal with a draft and quick amounts', async () => {
    const confirm = vi.fn();
    mount(QuickActionSheet, {
      attachTo: document.body,
      props: {
        open: true,
        title: 'New',
        amount: A,
        amountLabel: 'Sum',
        code: 'USD',
        quickAmounts: [B],
        confirmLabel: 'Save',
        closeLabel: 'Close',
        onConfirm: confirm,
      },
    });
    await flushPromises();
    const save = () =>
      document.querySelector<HTMLElement>('[data-slot="quick-action-confirm"]')!.click();
    expect(leaks(document, [A, B])).toEqual([]);
    save();
    expect(confirm).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledOnce();

    hidden.value = false;
    await flushPromises();
    expect(confirm).not.toHaveBeenCalled();
    expect(leaks(document, [A])).not.toEqual([]);
    save();
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('hands the focus from a quick amount to the amount when both are hidden', async () => {
    hidden.value = false;
    mount(QuickActionSheet, {
      attachTo: document.body,
      props: {
        open: true,
        title: 'New',
        amount: A,
        amountLabel: 'Sum',
        code: 'USD',
        quickAmounts: [B],
        confirmLabel: 'Save',
        closeLabel: 'Close',
      },
    });
    await flushPromises();
    document.querySelector<HTMLElement>('[data-slot="quick-amount"]')!.focus();
    hidden.value = true;
    await flushPromises();
    const amount = document.querySelector('[data-slot="quick-action-amount"]')!;
    expect(amount.contains(document.activeElement)).toBe(true);
  });

  it.each([
    ['', true],
    [A, false],
  ])('has a sheet that takes the digits at once when shown empty: %j', async (amount, typing) => {
    mount(QuickActionSheet, {
      attachTo: document.body,
      props: {
        open: true,
        title: 'New',
        amount,
        amountLabel: 'Sum',
        code: 'USD',
        confirmLabel: 'Save',
        closeLabel: 'Close',
      },
    });
    await flushPromises();
    const save = document.querySelector<HTMLElement>('[data-slot="quick-action-confirm"]')!;
    save.focus();
    save.click();
    hidden.value = false;
    await flushPromises();
    /* Given nothing to do afterwards, the question itself goes back to the button. */
    ask.mock.calls[0]![0]?.();
    const input = document.querySelector('[data-slot="quick-action-amount"] input');
    expect(document.activeElement).toBe(typing ? input : save);
    expect(ask.mock.calls[0]![0] !== undefined).toBe(typing);
  });

  // Marked because the amount is missing, zero or badly written: that says something about it.
  it('has a sheet that does not say its amount is missing', async () => {
    const w = mount(QuickActionSheet, {
      attachTo: document.body,
      props: {
        open: true,
        title: 'New',
        amount: '',
        amountLabel: 'Sum',
        amountError: 'Fill in the sum',
        code: 'USD',
        confirmLabel: 'Save',
        closeLabel: 'Close',
      },
    });
    await flushPromises();
    const sheet = document.querySelector('[data-slot="quick-action-sheet"]')!;
    const save = document.querySelector<HTMLButtonElement>('[data-slot="quick-action-confirm"]')!;
    expect(save.disabled).toBe(false);
    expect(sheet.textContent).not.toContain('Fill in the sum');
    save.click();
    expect(ask).toHaveBeenCalledOnce();
    expect(w.emitted('confirm')).toBeUndefined();
    hidden.value = false;
    await flushPromises();
    expect(sheet.textContent).toContain('Fill in the sum');
  });

  it('does not tell in the sheet that the draft cannot be read', async () => {
    hidden.value = false;
    mount(QuickActionSheet, {
      attachTo: document.body,
      props: {
        open: true,
        title: 'New',
        amount: '5',
        amountLabel: 'Sum',
        amountInvalidText: 'Check the sum',
        code: 'USD',
        confirmLabel: 'Save',
        closeLabel: 'Close',
      },
    });
    await flushPromises();
    const field = document.querySelector<HTMLInputElement>('[data-slot="money-input"]')!;
    field.value = '1,2,3';
    field.dispatchEvent(new Event('input'));
    await flushPromises();
    const save = () =>
      document.querySelector<HTMLButtonElement>('[data-slot="quick-action-confirm"]')!;
    const sheet = document.querySelector('[data-slot="quick-action-sheet"]')!;
    const told = () => [
      sheet.textContent!.includes('Check the sum'),
      sheet.querySelector('[data-slot="quick-action-amount"][data-invalid]') !== null,
    ];
    expect(told()).toEqual([true, true]);
    hidden.value = true;
    await flushPromises();
    expect(told()).toEqual([false, false]);
    expect(save().disabled).toBe(false);
    save().click();
    expect(ask).toHaveBeenCalledOnce();
  });
});
