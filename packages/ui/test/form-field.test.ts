import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { h } from 'vue';
import {
  CountrySelect,
  CurrencySelect,
  bindAmountPrivacy,
  FieldPair,
  FieldRow,
  FormField,
  InputRow,
  MoneyRow,
  PercentRow,
  SelectRow,
  SwitchRow,
} from '../src/index.js';

/**
 * One look and one way of speaking for every field of a form. What is checked
 * here is what every row shares: the shell, the label, the word «optional», the
 * hint, the error, and that a control is never wrong only in colour.
 */

afterEach(() => {
  document.body.innerHTML = '';
});

const SELECT = {
  options: [],
  placeholder: 'Выберите',
  searchPlaceholder: 'Название или код',
  emptyLabel: 'Ничего нет',
};

const rows: Record<string, (props?: Record<string, unknown>) => ReturnType<typeof mount>> = {
  FieldRow: (props) => mount(FieldRow, { props: { label: 'Поле', value: 'Значение', ...props } }),
  InputRow: (props) => mount(InputRow, { props: { label: 'Поле', modelValue: '', ...props } }),
  'InputRow (multiline)': (props) =>
    mount(InputRow, { props: { label: 'Поле', modelValue: '', multiline: true, ...props } }),
  SelectRow: (props) =>
    mount(SelectRow, { props: { label: 'Поле', modelValue: '', options: [], ...props } }),
  MoneyRow: (props) =>
    mount(MoneyRow, {
      props: { label: 'Поле', modelValue: '', scale: 2, locale: 'ru', invalidText: '!', ...props },
    }),
  PercentRow: (props) =>
    mount(PercentRow, {
      props: { label: 'Поле', modelValue: '0', locale: 'ru', invalidText: '!', ...props },
    }),
  SwitchRow: (props) => mount(SwitchRow, { props: { label: 'Поле', modelValue: false, ...props } }),
  CurrencySelect: (props) =>
    mount(CurrencySelect, {
      props: { ...SELECT, label: 'Поле', modelValue: 'EUR', ...props },
      attachTo: document.body,
    }),
  CountrySelect: (props) =>
    mount(CountrySelect, {
      props: { ...SELECT, label: 'Поле', modelValue: null, ...props },
      attachTo: document.body,
    }),
};
const names = Object.keys(rows);

const shellOf = (w: ReturnType<typeof mount>) =>
  w.element.matches('[data-field-shell]') ? w.element : w.get('[data-field-shell]').element;
const controlOf = (w: ReturnType<typeof mount>) =>
  w.element.matches('button') ? w.element : w.get('input, select, textarea, button').element;
const textById = (w: ReturnType<typeof mount>, ids: string | null) =>
  (ids ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => {
      const el = w.element.id === id ? w.element : w.element.querySelector(`#${CSS.escape(id)}`);
      if (!el) throw new Error(`nothing has the id ${id}`);
      return el.textContent?.trim();
    })
    .join(' ');

/* A row that holds an answer already in it cannot be left empty, so it has no «optional». */
const canBeEmpty = names.filter((n) => n !== 'SwitchRow' && n !== 'CurrencySelect');

describe('what every form row shares', () => {
  it.each(names)('%s stands in the same shell: one fill, one edge, 56px', (name) => {
    const classes = [...shellOf(rows[name]!()).classList];
    expect(classes).toEqual(
      expect.arrayContaining(['bg-surface', 'border', 'border-input', 'min-h-14', 'rounded-lg']),
    );
  });

  it.each(names)('%s says what is wrong in words tied to the control', (name) => {
    const w = rows[name]!({ error: 'Так нельзя' });
    const control = controlOf(w);
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(textById(w, control.getAttribute('aria-describedby'))).toBe('Так нельзя');
    expect([...shellOf(w).classList]).toContain('border-destructive');
    expect([...shellOf(w).classList]).not.toContain('border-input');
  });

  it.each(names)('%s reads its hint out with the control', (name) => {
    const w = rows[name]!({ hint: 'Подсказка' });
    const control = controlOf(w);
    expect(textById(w, control.getAttribute('aria-describedby'))).toBe('Подсказка');
    expect(control.hasAttribute('aria-invalid')).toBe(false);
  });

  it.each(names)('%s puts the error in the place of the hint, not under it', (name) => {
    const w = rows[name]!({ hint: 'Подсказка', error: 'Так нельзя' });
    expect(w.text()).not.toContain('Подсказка');
    expect(w.text()).toContain('Так нельзя');
  });

  it.each(names)('%s points at no description when it has none', (name) => {
    const control = controlOf(rows[name]!());
    expect(control.hasAttribute('aria-describedby')).toBe(false);
    expect(control.hasAttribute('aria-invalid')).toBe(false);
  });

  it.each(canBeEmpty)('%s marks a field that may stay empty in words', (name) => {
    expect(rows[name]!({ optional: 'необязательно' }).text()).toContain('Поле, необязательно');
  });

  it.each(names)('%s stays legible while it is locked', (name) => {
    const w = rows[name]!({ disabled: true, hint: 'Почему закрыто' });
    const classes = [...shellOf(w).classList];
    expect(classes).toContain('bg-surface-sunken');
    expect(classes.some((c) => c.includes('opacity'))).toBe(false);
  });
});

describe('FormField', () => {
  it('names the control by its label and hands the rest over as attributes', () => {
    const w = mount(FormField, {
      props: { label: 'Название', required: true, hint: 'Как в банке' },
      slots: { default: ({ control }: { control: object }) => h('input', control) },
    });
    const input = w.get('input');
    expect(w.get('label').attributes('for')).toBe(input.attributes('id'));
    /* Only the label is the name: a hint inside it would be read every time. */
    expect(w.get('label').text()).toBe('Название');
    expect(input.attributes('aria-required')).toBe('true');
    /* The browser's own bubble speaks the browser's language, one field at a time. */
    expect(input.attributes('required')).toBeUndefined();
  });

  it('is one target: a press on its edge lands in the control', async () => {
    const w = mount(FormField, {
      props: { label: 'Название' },
      slots: { default: ({ control }: { control: object }) => h('input', control) },
      attachTo: document.body,
    });
    await w.trigger('click');
    expect(document.activeElement).toBe(w.get('input').element);
    w.unmount();
  });
});

describe('InputRow', () => {
  it('takes several lines when asked to', async () => {
    const w = rows['InputRow (multiline)']!({ modelValue: 'Старое' });
    const area = w.get('textarea');
    expect((area.element as HTMLTextAreaElement).value).toBe('Старое');
    await area.setValue('Новое');
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['Новое']);
  });

  it('is written at 16px: under that a phone zooms the page to the field', () => {
    expect(rows.InputRow!().get('input').classes()).toContain('text-base');
  });
});

describe('MoneyRow', () => {
  const row = (props: Record<string, unknown> = {}) =>
    mount(MoneyRow, {
      props: {
        label: 'Лимит',
        modelValue: '100',
        scale: 2,
        currency: 'EUR',
        locale: 'ru',
        invalidText: 'Проверьте сумму',
        ...props,
      },
    });

  it('hands back the exact decimal string', async () => {
    const w = row();
    await w.get('input').setValue('1 250,50');
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['1250.50']);
  });

  it('says so itself when what is typed is not an amount, and tells the form', async () => {
    const w = row();
    await w.get('input').setValue('12,345');
    expect(w.emitted('invalid-change')?.at(-1)).toEqual([true]);
    expect(w.get('input').attributes('aria-invalid')).toBe('true');
    expect(w.text()).toContain('Проверьте сумму');
    await w.get('input').setValue('12,34');
    expect(w.emitted('invalid-change')?.at(-1)).toEqual([false]);
    expect(w.get('input').attributes('aria-invalid')).toBeUndefined();
    expect(w.text()).not.toContain('Проверьте сумму');
  });

  it('prefers what is wrong with the typing to what the form says', async () => {
    const w = row({ error: 'Больше нуля' });
    expect(w.text()).toContain('Больше нуля');
    await w.get('input').setValue('12,345');
    expect(w.text()).toContain('Проверьте сумму');
    expect(w.text()).not.toContain('Больше нуля');
  });
});

describe('PercentRow', () => {
  it('tells the form about a rate that is not one, instead of keeping the last good one quietly', async () => {
    const w = rows.PercentRow!();
    await w.get('input').setValue('120');
    expect(w.emitted('invalid-change')?.at(-1)).toEqual([true]);
    expect(w.get('input').attributes('aria-invalid')).toBe('true');
    expect(w.get('[data-slot="field-row-error"]').text()).toBe('!');
    await w.get('input').setValue('13');
    expect(w.emitted('invalid-change')?.at(-1)).toEqual([false]);
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['0.13']);
  });
});

describe('SwitchRow', () => {
  const row = (props: Record<string, unknown> = {}) =>
    mount(SwitchRow, {
      props: { label: 'Обязательный расход', modelValue: false, ...props },
      attachTo: document.body,
    });

  it('is named by its question alone, with the hint as its description', () => {
    const w = row({ hint: 'Входит в минимум' });
    const control = w.get('[role="switch"]');
    expect(textById(w, control.attributes('aria-labelledby')!)).toBe('Обязательный расход');
    expect(textById(w, control.attributes('aria-describedby')!)).toBe('Входит в минимум');
    w.unmount();
  });

  it.each(['[role="switch"]', 'label', '[data-slot="switch-row"]'])(
    'turns over once for one press on %s',
    async (target) => {
      const w = row();
      (w.element.matches(target) ? w.element : w.get(target).element).dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true }),
      );
      expect(w.emitted('update:modelValue')).toEqual([[true]]);
      w.unmount();
    },
  );

  it('does not turn while it is locked', async () => {
    const w = row({ disabled: true });
    await w.trigger('click');
    expect(w.emitted('update:modelValue')).toBeUndefined();
    w.unmount();
  });
});

describe('the pickers in a form', () => {
  const EUR = { code: 'EUR', kind: 'fiat', name: 'Евро', symbol: '€' };
  const PT = { code: 'PT', name: 'Португалия', altName: 'Portugal' };

  it('CurrencySelect is named by the question and the answer, not by the library', () => {
    const w = rows.CurrencySelect!({ options: [EUR] });
    const trigger = w.get('[data-testid="currency-trigger"]');
    expect(textById(w, trigger.attributes('aria-labelledby')!)).toBe('Поле Евро');
  });

  it('CountrySelect is too', () => {
    const w = rows.CountrySelect!({ options: [PT], modelValue: 'PT' });
    const trigger = w.get('[data-testid="country-trigger"]');
    expect(textById(w, trigger.attributes('aria-labelledby')!)).toBe('Поле Португалия');
  });

  it('beside an amount the currency keeps its label and shortens the answer to the code', () => {
    const w = rows.CurrencySelect!({ options: [EUR], variant: 'pair' });
    expect(w.get('[data-testid="currency-value"]').text()).toBe('EUR');
    expect(textById(w, w.get('button').attributes('aria-labelledby')!)).toBe('Поле EUR');
    expect([...shellOf(w).classList]).toEqual(expect.arrayContaining(['bg-surface', 'min-h-14']));
  });
});

describe('an amount field while amounts are hidden', () => {
  let release = () => {};
  const hide = (ask = vi.fn()) => {
    release = bindAmountPrivacy({
      hidden: () => true,
      label: () => 'Сумма скрыта',
      reveal: () => 'Показать суммы',
      ask,
    });
    return ask;
  };
  afterEach(() => release());

  it.each(['MoneyRow', 'PercentRow'])(
    '%s keeps its label and says both what is hidden and its own hint',
    (name) => {
      hide();
      const w = rows[name]!({ modelValue: '0.37', hint: 'Подсказка', required: true });
      const button = w.get('[data-slot="hidden-field"]');
      expect(w.find('input').exists()).toBe(false);
      expect(w.html()).not.toContain('37');
      expect(w.get('label').attributes('for')).toBe(button.attributes('id'));
      expect(textById(w, button.attributes('aria-describedby')!)).toBe(
        'Сумма скрыта. Показать суммы Подсказка',
      );
      /* A button is neither required nor invalid; the field it stands for is. */
      expect(button.attributes('aria-required')).toBeUndefined();
    },
  );

  it.each(['MoneyRow', 'PercentRow'])('%s says no press while it is locked', async (name) => {
    const ask = hide();
    const w = rows[name]!({ disabled: true });
    await w.get('[data-slot="hidden-field"]').trigger('click');
    expect(ask).not.toHaveBeenCalled();
  });
});

describe('FieldPair', () => {
  it('lets the second field go under the first when there is no room for both', () => {
    const w = mount(FieldPair, { slots: { default: () => [h('i'), h('b')] } });
    expect(w.classes()).toEqual(expect.arrayContaining(['flex', 'flex-wrap']));
  });
});

describe('an empty date', () => {
  /* Safari draws today's date in a date field nobody has filled in. */
  it('is set in the ink of a placeholder, and a chosen one is not', () => {
    const input = (type: string, modelValue: string) =>
      mount(InputRow, { props: { label: 'Дата окончания', type, modelValue } })
        .get('input')
        .classes();
    expect(input('date', '')).toContain('text-muted-foreground');
    expect(input('date', '')).not.toContain('text-ink');
    expect(input('date', '2026-12-27')).toContain('text-ink');
    expect(input('text', '')).toContain('text-ink');
  });
});
