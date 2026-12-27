import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { mount } from '@vue/test-utils';
import { formatAmountInput, parseAmountInput } from '../src/components/money-input/parse';
import MoneyInput from '../src/components/money-input/MoneyInput.vue';

describe('parseAmountInput', () => {
  it('accepts locale separators and spaces, never a float', () => {
    expect(parseAmountInput('13 723,27', 2, false)).toBe('13723.27');
    expect(parseAmountInput('13 723.27', 2, false)).toBe('13723.27');
    expect(parseAmountInput('0,33', 8, false)).toBe('0.33');
    expect(parseAmountInput('', 2, false)).toBe('');
  });
  it('accepts the narrow no-break space Intl.NumberFormat("ru-RU") uses as a group separator', () => {
    expect(parseAmountInput('13 723,27', 2, false)).toBe('13723.27');
    expect(parseAmountInput('13 723,27', 2, false)).toBe('13723.27');
  });
  it('rejects junk, two separators, too many decimals, and negatives unless allowed', () => {
    expect(parseAmountInput('1.2.3', 2, false)).toBeNull();
    expect(parseAmountInput('abc', 2, false)).toBeNull();
    expect(parseAmountInput('1.234', 2, false)).toBeNull();
    expect(parseAmountInput('-5', 2, false)).toBeNull();
    expect(parseAmountInput('-5', 2, true)).toBe('-5');
  });
  it.each([
    // Input, locale, scale, result. A single group can also be a fraction.
    ['1,000', 'en', 2, '1000'],
    ['1.000', 'en', 2, null],
    ['1,234', 'en', 0, '1234'],
    ['1,234', 'en', 1, '1234'],
    ['1,234', 'en', 2, '1234'],
    ['1,234', 'en', 3, null],
    ['1,234', 'en', 8, null],
    ['12,345,678', 'en', 8, '12345678'],
    ['1.234', 'en', 2, null],
    ['1,000', 'ru', 2, null],
    ['1.000', 'ru', 2, null],
    ['1,234', 'ru', 2, null],
    ['1.234', 'ru', 2, null],
    ['1,234', 'ru', 8, '1.234'],
    ['1.234', 'ru', 8, '1.234'],
    ['1 234', 'ru', 2, '1234'],
    ['1.234', 'en', 8, '1.234'],
    ['1,000.00', 'en', 2, '1000.00'],
    ['1,234.56', 'en', 2, '1234.56'],
    ['1,234,567', 'en', 2, '1234567'],
    ['1,234.56', 'ru', 2, null],
    ['1 000', 'ru', 2, '1000'],
    ['1 234,56', 'ru', 2, '1234.56'],
    ['1 234,56', 'ru', 2, '1234.56'],
    ['1 234,56', 'ru', 2, '1234.56'],
    ['1.5', 'en', 2, '1.5'],
    ['1,5', 'en', 2, '1.5'],
    ['1.5', 'ru', 2, '1.5'],
    ['1,5', 'ru', 2, '1.5'],
    ['0.123', 'en', 8, '0.123'],
    ['1234,567', 'ru', 8, '1234.567'],
    ['-1,234.56', 'en', 2, '-1234.56'],
    ['−1 234,56', 'ru', 2, '-1234.56'],
    ['+1 234,56', 'ru', 2, '1234.56'],
    ['$1,234.56', 'en', 2, null],
    ['1 234,56 €', 'ru', 2, null],
    ['1 23,45', 'ru', 2, null],
    ['1,23.45', 'en', 2, null],
    ['0,123456780', 'ru', 8, null],
    ['12.3000', 'en', 2, null],
    ['12.00', 'en', 0, null],
  ] as const)(
    'parses pasted numbers without guessing (case %#)',
    (raw, locale, scale, expected) => {
      expect(parseAmountInput(raw, scale, true, locale)).toBe(expected);
    },
  );

  describe.each(['ru', 'en'] as const)('round trips in %s', (locale) => {
    it.each([0, 2, 8])('preserves every displayed digit at scale %i', (scale) => {
      const whole = fc.stringMatching(/^(0|[1-9][0-9]{0,20})$/);
      const fraction = fc.array(fc.integer({ min: 0, max: 9 }), { maxLength: scale });
      fc.assert(
        fc.property(fc.boolean(), whole, fraction, (negative, integer, digits) => {
          const value =
            (negative ? '-' : '') + integer + (digits.length ? '.' + digits.join('') : '');
          const displayed = formatAmountInput(value, locale, scale);
          return parseAmountInput(displayed, scale, true, locale) === value;
        }),
        { numRuns: 500 },
      );
    });
  });
  it('treats a leading-dot fraction as zero point something', () => {
    expect(parseAmountInput('.5', 2, false)).toBe('0.5');
    expect(parseAmountInput(',5', 2, false)).toBe('0.5');
  });
  it('formats for the locale without rounding', () => {
    expect(formatAmountInput('13723.27', 'ru')).toBe('13 723,27');
    expect(formatAmountInput('13723.27', 'en')).toBe('13,723.27');
    expect(formatAmountInput('0.00000001', 'en')).toBe('0.00000001');
  });
});

describe('MoneyInput', () => {
  it('keeps every prefix of a Russian BTC fraction valid while typing', async () => {
    const w = mount(MoneyInput, {
      props: { modelValue: '', currency: 'BTC', scale: 8, locale: 'ru' },
    });
    const input = w.get('input');
    for (const prefix of ['1', '1,', '1,2', '1,23', '1,234', '1,2345']) {
      await input.setValue(prefix);
      expect(input.attributes('aria-invalid')).toBeUndefined();
    }
    expect(w.emitted('invalid-change')).toEqual([[false]]);
    expect(w.emitted('update:modelValue')?.slice(-2)).toEqual([['1.234'], ['1.2345']]);
  });
  it('can paste its own unambiguous English integer back at high precision', async () => {
    const w = mount(MoneyInput, {
      props: { modelValue: '1234', currency: 'BTC', scale: 8, locale: 'en' },
    });
    const input = w.get('input');
    const shown = input.element.value;
    await input.setValue('');
    await input.setValue(shown);
    expect(input.attributes('aria-invalid')).toBeUndefined();
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['1234']);
  });
  it('emits the normalised decimal string and keeps invalid input unemitted', async () => {
    const w = mount(MoneyInput, { props: { modelValue: '', scale: 2, locale: 'ru' } });
    const input = w.get('input');
    await input.setValue('1 250,5');
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['1250.5']);
    await input.setValue('1,2,3');
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['1250.5']);
    expect(input.attributes('aria-invalid')).toBe('true');
  });
  it('preserves an open draft and emits no change on switching languages', async () => {
    const w = mount(MoneyInput, { props: { modelValue: '', scale: 8, locale: 'ru' } });
    const input = w.get('input');
    await input.setValue('0,00000001');
    await w.setProps({ modelValue: '0.00000001' });
    await w.setProps({ locale: 'en' });
    expect(input.element.value).toBe('0,00000001');
    await input.trigger('blur');
    expect(input.element.value).toBe('0.00000001');
    expect(w.emitted('update:modelValue')).toEqual([['0.00000001']]);
  });
  it('trusts amounts loaded after mount until the user edits them', async () => {
    const w = mount(MoneyInput, { props: { modelValue: '', scale: 2, locale: 'ru' } });
    await w.setProps({ modelValue: '12.3456' });
    const input = w.get('input');
    expect(input.attributes('aria-invalid')).toBeUndefined();
    await input.setValue('12,3457');
    expect(input.attributes('aria-invalid')).toBe('true');
    expect(w.emitted('update:modelValue')).toBeUndefined();
    await w.setProps({ modelValue: '17.3456' });
    expect(input.attributes('aria-invalid')).toBeUndefined();
    expect(input.element.value).toBe('17,3456');
  });
  it('rechecks the typed draft on a currency switch without requiring another keystroke', async () => {
    const w = mount(MoneyInput, { props: { modelValue: '', scale: 2, locale: 'ru' } });
    const input = w.get('input');
    await input.setValue('0,00000001');
    expect(w.emitted('invalid-change')?.at(-1)).toEqual([true]);
    await w.setProps({ scale: 8 });
    expect(w.emitted('invalid-change')?.at(-1)).toEqual([false]);
    expect(w.emitted('update:modelValue')).toEqual([['0.00000001']]);
    expect(input.element.value).toBe('0,00000001');
  });
  it('rechecks the exact stored value, never the English grouping commas', async () => {
    const w = mount(MoneyInput, {
      props: { modelValue: '1234.567', currency: 'BTC', scale: 8, locale: 'en' },
    });
    await w.setProps({ currency: 'USD', scale: 2 });
    expect(w.get('input').attributes('aria-invalid')).toBe('true');
    await w.setProps({ scale: 3 });
    expect(w.get('input').attributes('aria-invalid')).toBeUndefined();
    expect(w.emitted('update:modelValue')).toBeUndefined();
  });
  it('distinguishes stored padding from digits typed or pasted by the user', async () => {
    const w = mount(MoneyInput, {
      props: { modelValue: '0.123456780', currency: 'BTC', scale: 8, locale: 'en' },
    });
    await w.setProps({ currency: 'ALT' });
    const input = w.get('input');
    expect(input.attributes('aria-invalid')).toBeUndefined();
    await input.setValue('0.1234567800');
    expect(input.attributes('aria-invalid')).toBe('true');
    await input.setValue('1,000');
    expect(input.attributes('aria-invalid')).toBe('true');
    expect(w.emitted('update:modelValue')).toBeUndefined();
    await input.setValue('1,000.00');
    expect(w.emitted('update:modelValue')).toEqual([['1000.00']]);
  });
  it('does not count late metadata or a new record as a user edit', async () => {
    const w = mount(MoneyInput, { props: { modelValue: '12.3456', scale: 8, locale: 'ru' } });
    await w.setProps({ scale: 2 });
    expect(w.get('input').attributes('aria-invalid')).toBeUndefined();
    await w.setProps({ modelValue: '13.3456', currency: 'EUR' });
    expect(w.get('input').attributes('aria-invalid')).toBeUndefined();
    await w.setProps({ currency: 'USD' });
    expect(w.get('input').attributes('aria-invalid')).toBe('true');
  });
  it('does not turn a blurred draft into a padded stored value when the scale narrows', async () => {
    const w = mount(MoneyInput, {
      props: { modelValue: '', currency: 'BTC', scale: 8, locale: 'ru' },
    });
    const input = w.get('input');
    await input.setValue('12,3400');
    await w.setProps({ modelValue: '12.3400' });
    await input.trigger('blur');
    await w.setProps({ currency: 'EUR', scale: 2 });
    expect(input.attributes('aria-invalid')).toBe('true');
  });
  it('uses the decimal keyboard', () => {
    const w = mount(MoneyInput, { props: { modelValue: '', scale: 2, locale: 'en' } });
    expect(w.get('input').attributes('inputmode')).toBe('decimal');
  });
  it('clears invalid once an external update replaces the text', async () => {
    const w = mount(MoneyInput, { props: { modelValue: '', scale: 2, locale: 'ru' } });
    const input = w.get('input');
    await input.setValue('1,2,3');
    expect(input.attributes('aria-invalid')).toBe('true');
    await w.setProps({ modelValue: '7' });
    expect(input.element.value).toBe('7');
    expect(input.attributes('aria-invalid')).toBeUndefined();
  });
});
