import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h, ref } from 'vue';
import InputRow from '../src/components/field-row/InputRow.vue';
import { askUnfinished } from '../src/index.js';
import { finishWriting, halfWrite } from './support/half-written.js';
import SelectRow from '../src/components/field-row/SelectRow.vue';

describe('InputRow', () => {
  const mountRow = (props: Record<string, unknown> = {}) =>
    mount(InputRow, { props: { label: 'Название', modelValue: 'Аренда', ...props } });

  it('is a labelled control, not a row with a caption floating over it', () => {
    const w = mountRow();
    const input = w.get('input');
    const label = w.get('[data-slot="field-row-label"]');
    expect(label.attributes('for')).toBe(input.attributes('id'));
    expect((input.element as HTMLInputElement).value).toBe('Аренда');
    expect(w.get('[data-slot="input-row"]').classes().join(' ')).toContain('min-h-14');
  });

  it('hands back what was typed', async () => {
    const w = mountRow();
    await w.get('input').setValue('Интернет');
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['Интернет']);
  });

  it('announces its error rather than only reddening', () => {
    const w = mountRow({ error: 'Впишите название' });
    const error = w.get('[data-slot="field-row-error"]');
    const input = w.get('input');
    expect(input.attributes('aria-invalid')).toBe('true');
    expect(input.attributes('aria-describedby')).toBe(error.attributes('id'));
    expect(error.text()).toBe('Впишите название');
  });

  it('takes the type it is given, so a date is a date', () => {
    expect(
      mountRow({ type: 'date', modelValue: '2026-09-19' }).get('input').attributes('type'),
    ).toBe('date');
  });
});

/* An unfinished date reads as an empty one; saved as such, it would erase the date that was there. */
describe('InputRow whose screen keeps less than was typed', () => {
  it('shows what was kept, even when that is what was there before', async () => {
    const kept = ref('');
    const w = mount(
      defineComponent(
        () => () =>
          h(InputRow, {
            label: 'Digits',
            modelValue: kept.value,
            'onUpdate:modelValue': (text: string) => (kept.value = text.replace(/\D/g, '')),
          }),
      ),
    );
    for (const typed of ['1234', '1234a']) {
      await w.get('input').setValue(typed);
      expect(w.get('input').element.value).toBe('1234');
    }
  });
});

describe('InputRow with a date left half written', () => {
  const mountDate = (props: Record<string, unknown> = {}) => {
    const w = mount(InputRow, {
      props: {
        label: 'Срок',
        type: 'date',
        modelValue: '2027-02-28',
        invalidText: 'Допишите дату',
        ...props,
        'onUpdate:modelValue': (value: string) => w.setProps({ modelValue: value }),
      },
    });
    return w;
  };
  const wrong = (w: ReturnType<typeof mountDate>) => w.get('input').attributes('aria-invalid');

  it('says nothing while it is being written, and says so on leaving the field', async () => {
    const w = mountDate();
    halfWrite(w.get('input').element, 'input');
    await w.vm.$nextTick();
    expect(wrong(w)).toBeUndefined();
    await w.get('input').trigger('blur');
    expect(wrong(w)).toBe('true');
    expect(w.text()).toContain('Допишите дату');
    expect(w.emitted('invalid-change')).toEqual([[true]]);
  });

  it('lets the form know from the first key that the person is writing here', async () => {
    const w = mountDate({ modelValue: '' });
    halfWrite(w.get('input').element, 'keyup');
    await w.vm.$nextTick();
    expect(w.emitted('update:modelValue')).toEqual([['']]);
    expect(wrong(w)).toBeUndefined();
  });

  it('says so when the button is pressed with the cursor still in the field', async () => {
    const w = mountDate({ modelValue: '' });
    halfWrite(w.get('input').element);
    askUnfinished(w.element.parentElement);
    /* At once: the form is checked in the same press. */
    expect(w.emitted('invalid-change')).toEqual([[true]]);
    await w.vm.$nextTick();
    expect(wrong(w)).toBe('true');
  });

  it.each([
    ['finished', '2027-03-01'],
    ['emptied', ''],
  ])('lets the field off as soon as the date is %s', async (_how, value) => {
    const w = mountDate({ modelValue: '' });
    halfWrite(w.get('input').element);
    await w.get('input').trigger('blur');
    finishWriting(w.get('input').element, value);
    await w.vm.$nextTick();
    expect(wrong(w)).toBeUndefined();
    expect(w.emitted('invalid-change')).toEqual([[true], [false]]);
  });

  it('takes its word back when the field goes', async () => {
    const heard: boolean[] = [];
    const w = mountDate({ modelValue: '', onInvalidChange: (v: boolean) => heard.push(v) });
    halfWrite(w.get('input').element);
    await w.get('input').trigger('blur');
    w.unmount();
    expect(heard).toEqual([true, false]);
  });
});

describe('SelectRow', () => {
  const options = [
    { value: 'monthly', label: 'Каждый месяц' },
    { value: 'yearly', label: 'Раз в год' },
  ];
  const mountRow = (props: Record<string, unknown> = {}) =>
    mount(SelectRow, { props: { label: 'Как часто', modelValue: 'monthly', options, ...props } });

  it('is a native select: the platform picker is the best one on a phone', () => {
    const w = mountRow();
    const select = w.get('select');
    expect(select.findAll('option').map((o) => o.text())).toEqual(['Каждый месяц', 'Раз в год']);
    expect((select.element as HTMLSelectElement).value).toBe('monthly');
    expect(w.get('[data-slot="field-row-label"]').attributes('for')).toBe(select.attributes('id'));
  });

  it('hands back the value that was chosen', async () => {
    const w = mountRow();
    await w.get('select').setValue('yearly');
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['yearly']);
  });

  it('announces its error rather than only reddening', () => {
    const w = mountRow({ error: 'Выберите период' });
    const error = w.get('[data-slot="field-row-error"]');
    expect(w.get('select').attributes('aria-invalid')).toBe('true');
    expect(w.get('select').attributes('aria-describedby')).toBe(error.attributes('id'));
  });
});
