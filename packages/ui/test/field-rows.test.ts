import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h, ref } from 'vue';
import InputRow from '../src/components/field-row/InputRow.vue';
import { askUnfinished, focusFirstInvalid } from '../src/index.js';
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

  it('keeps size containment off a name but available to the date picker', () => {
    const contained = (props: Record<string, unknown>) =>
      mountRow(props).get('input').element.parentElement!.classList.contains('@container');
    expect(contained({})).toBe(false);
    expect(
      contained({
        type: 'date',
        modelValue: '2026-09-19',
        optional: 'Можно пропустить',
        clearLabel: 'Убрать дату',
      }),
    ).toBe(true);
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

/*
 * An empty date is drawn by Safari on a computer as today's in grey, and by an
 * iPhone as nothing at all. The row says in words that there is none.
 */
describe('InputRow with an empty date', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });
  const mountDate = (props: Record<string, unknown> = {}) => {
    const w = mount(InputRow, {
      attachTo: document.body,
      props: {
        label: 'Дата окончания',
        type: 'date',
        modelValue: '',
        optional: 'необязательно',
        emptyText: 'Не указано',
        clearLabel: 'Убрать дату',
        invalidText: 'Допишите дату',
        ...props,
        'onUpdate:modelValue': (value: string) => w.setProps({ modelValue: value }),
      },
    });
    return w;
  };
  type Row = ReturnType<typeof mountDate>;
  const words = (w: Row) => w.find('[data-slot="input-row-empty"]');
  /** The words are what is seen, and the browser's own parts are not. */
  const says = (w: Row) =>
    words(w).exists() &&
    !words(w).classes().includes('invisible') &&
    w.get('input').classes().includes('text-transparent');
  const opened = (w: Row) => {
    const picker = vi.fn();
    (w.get('input').element as HTMLInputElement).showPicker = picker;
    return picker;
  };
  const press = async (on: { trigger(event: string): Promise<void> }) => {
    await on.trigger('pointerdown');
    await on.trigger('click');
  };

  it.each(['date', 'datetime-local'])('says of a %s that there is none', async (type) => {
    const w = mountDate({ type });
    expect(words(w).text()).toBe('Не указано');
    expect(says(w)).toBe(true);
    await w.setProps({ modelValue: type === 'date' ? '2027-02-28' : '2027-02-28T10:00' });
    expect(words(w).exists()).toBe(false);
    expect(w.get('input').classes()).not.toContain('text-transparent');
  });

  it('tells it to a screen reader beside the error, and does not read it out twice', () => {
    const w = mountDate({ error: 'Укажите дату' });
    const said = w
      .get('input')
      .attributes('aria-describedby')!
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent?.trim());
    expect(said).toEqual(['Не указано', 'Укажите дату']);
    expect(words(w).attributes('aria-hidden')).toBe('true');
    expect(w.get('label').text()).toBe('Дата окончания, необязательно');
  });

  it('gives way to the parts of the date as soon as they are written or walked', async () => {
    for (const [event, key] of [
      ['keydown', '2'],
      ['keyup', 'Tab'],
    ] as const) {
      const w = mountDate();
      await w.get('input').trigger('focus');
      expect(says(w)).toBe(true);
      await w.get('input').trigger(event, { key });
      expect(says(w)).toBe(false);
      await w.get('input').trigger('blur');
      expect(says(w)).toBe(true);
    }
  });

  it('stays when the picker is only shut again', async () => {
    const w = mountDate();
    await w.get('input').trigger('focus');
    await w.get('input').trigger('keydown', { key: 'Escape' });
    expect(says(w)).toBe(true);
  });

  it('never covers a date left half written', async () => {
    const w = mountDate();
    await w.get('input').trigger('keydown', { key: '2' });
    halfWrite(w.get('input').element, 'keyup');
    await w.get('input').trigger('blur');
    expect(w.text()).toContain('Допишите дату');
    expect(says(w)).toBe(false);
  });

  it('opens the picker from the words, the label and the edge, once a press', async () => {
    for (const on of ['input', 'label', '[data-slot="input-row"]']) {
      const w = mountDate();
      const picker = opened(w);
      const target = on.startsWith('[') ? w : w.get(on);
      await press(target);
      expect(picker, on).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(w.get('input').element);
      w.unmount();
    }
  });

  it('leaves a press on a date that is there, or is locked, to the browser', async () => {
    for (const props of [{ modelValue: '2027-02-28' }, { disabled: true }]) {
      const w = mountDate(props);
      const picker = opened(w);
      await press(w);
      expect(picker).not.toHaveBeenCalled();
    }
  });

  it('is no worse where the browser will not open a picker', async () => {
    const w = mountDate();
    opened(w).mockImplementation(() => {
      throw new DOMException('', 'NotAllowedError');
    });
    await press(w.get('input'));
    expect(says(w)).toBe(true);
  });

  it('takes an optional date away, and stays by the field', async () => {
    const w = mountDate({ modelValue: '2027-02-28' });
    const clear = w.get('button');
    expect(clear.attributes('aria-label')).toBe('Убрать дату');
    await clear.trigger('click');
    expect(w.emitted('update:modelValue')).toEqual([['']]);
    expect(says(w)).toBe(true);
    expect(w.find('button').exists()).toBe(false);
    expect(document.activeElement).toBe(w.get('input').element);
    /* The key that pressed the button is let go in the field: that is not writing. */
    await w.get('input').trigger('keyup', { key: 'Enter' });
    expect(says(w)).toBe(true);
  });

  /* The cursor in the field opens the picker of a phone, and iOS writes today's date at once. */
  it('does not put a finger back into the field it has just emptied', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
    const w = mountDate({ modelValue: '2027-02-28' });
    await w.get('button').trigger('click');
    expect(document.activeElement).toBe(w.element);
    expect(says(w)).toBe(true);
  });

  describe('a press on the button that finds it wrong', () => {
    const wrong = async (props: Record<string, unknown>, touch: boolean) => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: touch && query === '(pointer: coarse)',
      }));
      const w = mountDate({ error: 'Укажите дату', ...props });
      focusFirstInvalid(w.element.parentElement);
      return w;
    };

    it('stops at the edge of an empty date under a finger, by its name and its reason', async () => {
      const w = await wrong({}, true);
      expect(document.activeElement).toBe(w.element);
      const named = (by: string) =>
        (w.attributes(by) ?? '')
          .split(' ')
          .map((id) => document.getElementById(id)?.textContent)
          .join(' ');
      expect(w.attributes('role')).toBe('group');
      expect(named('aria-labelledby')).toContain('Дата окончания');
      expect(named('aria-describedby')).toContain('Укажите дату');
      expect(w.text()).toContain('Укажите дату');
      /* A group only while it stands for the field. */
      await w.trigger('blur');
      expect(w.attributes('role')).toBeUndefined();
      expect(w.attributes('tabindex')).toBeUndefined();
    });

    it('goes into the field with a mouse, and by touch leaves that to a tap', async () => {
      for (const props of [{}, { modelValue: '2027-02-28' }, { type: 'text' }])
        for (const touch of [false, true]) {
          const w = await wrong(props, touch);
          expect(document.activeElement).toBe(touch ? w.element : w.get('input').element);
          w.unmount();
        }
    });
  });

  it('offers no way to empty a date that has to be there, or is locked', () => {
    const date = { modelValue: '2027-02-28' };
    expect(
      mountDate({ ...date, optional: undefined })
        .find('button')
        .exists(),
    ).toBe(false);
    expect(
      mountDate({ ...date, disabled: true })
        .find('button')
        .exists(),
    ).toBe(false);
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
