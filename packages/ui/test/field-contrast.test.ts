import { h } from 'vue';
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { Button } from '../src/components/ui/button';
import { Input } from '../src/components/ui/input';
import { Select, SelectTrigger } from '../src/components/ui/select';
import { Switch } from '../src/components/ui/switch';
import MoneyInput from '../src/components/money-input/MoneyInput.vue';
import PercentInput from '../src/components/percent-input/PercentInput.vue';
import FieldRow from '../src/components/field-row/FieldRow.vue';
import InputRow from '../src/components/field-row/InputRow.vue';
import SelectRow from '../src/components/field-row/SelectRow.vue';
import CurrencySelect from '../src/components/currency-select/CurrencySelect.vue';
import CountrySelect from '../src/components/country-select/CountrySelect.vue';
import {
  colourOf,
  contrast,
  formPlacements,
  paint,
  surfaces,
  type Layer,
  type Theme,
} from './support/paint';

/**
 * A field in error says so in words and in red, and the red is the edge of the
 * field: WCAG 1.4.11 asks 3:1 of it against what lies on either side. Outside,
 * that is the surface the form is laid on — and, where the field draws a soft
 * red halo around itself, the halo, which is what actually touches the edge.
 * Inside, it is the field's own fill, which in the dark theme is a grey of its
 * own rather than the surface.
 *
 * The classes come from the mounted components, so what is measured is the
 * class string each one renders; the values come from the stylesheets through
 * `support/paint.ts`. The dark theme used to halve the red edge
 * (`dark:aria-invalid:border-destructive/50`), which read 2.75–3.14:1 to a card
 * or a sheet and under 2.6 to the field's own fill.
 */

const classesOf = (element: Element) => [...element.classList];

/*
 * The shadcn controls and the two typed inputs: a red edge on `aria-invalid`,
 * painted over the field's own background, with a halo outside it where the
 * control draws one. A button dressed as a picker trigger shares the state.
 */
const editors: Record<string, () => string[]> = {
  Input: () => classesOf(mount(Input, { attrs: { 'aria-invalid': 'true' } }).element),
  SelectTrigger: () =>
    classesOf(
      mount({
        render: () => h(Select, null, () => h(SelectTrigger, { 'aria-invalid': 'true' })),
      }).get('[data-slot="select-trigger"]').element,
    ),
  MoneyInput: () =>
    classesOf(
      mount(MoneyInput, { props: { modelValue: '', scale: 2, locale: 'ru' } }).get('input').element,
    ),
  PercentInput: () =>
    classesOf(
      mount(PercentInput, { props: { modelValue: '', locale: 'ru' } }).get('input').element,
    ),
  'Button (outline)': () =>
    classesOf(
      mount(Button, { props: { variant: 'outline' }, attrs: { 'aria-invalid': 'true' } }).element,
    ),
};

/*
 * A switch's inside is its track, which is the control's own outline in
 * `line-strong`; the red edge around it is measured against the outside only.
 */
const toggles: Record<string, () => string[]> = {
  Switch: () =>
    classesOf(
      mount(Switch, { attrs: { 'aria-invalid': 'true' } }).get('[data-slot="switch"]').element,
    ),
};

/*
 * The form rows — FieldRow, InputRow, SelectRow and the two pickers dressed as
 * rows — mark an error with a 1px ring in `negative` around the row: outside
 * is the surface the form stands on, inside is the row's own fill.
 */
const PICKER_WORDS = {
  label: 'Валюта',
  placeholder: 'Выберите',
  searchPlaceholder: 'Название или код',
  emptyLabel: 'Ничего нет',
  error: 'Ошибка',
};
const rows: Record<string, () => string[]> = {
  FieldRow: () =>
    classesOf(mount(FieldRow, { props: { label: 'Категория', error: 'Ошибка' } }).element),
  InputRow: () =>
    classesOf(
      mount(InputRow, { props: { label: 'Название', modelValue: '', error: 'Ошибка' } }).element,
    ),
  SelectRow: () =>
    classesOf(
      mount(SelectRow, {
        props: { label: 'Период', modelValue: '', options: [], error: 'Ошибка' },
      }).element,
    ),
  CurrencySelect: () =>
    classesOf(
      mount(CurrencySelect, {
        props: {
          ...PICKER_WORDS,
          options: [],
          modelValue: 'EUR',
          fiatLabel: 'Валюты',
          cryptoLabel: 'Криптовалюты',
        },
        attachTo: document.body,
      }).get('[data-slot="form-field-row"]').element,
    ),
  CountrySelect: () =>
    classesOf(
      mount(CountrySelect, {
        props: { ...PICKER_WORDS, options: [], modelValue: null, clearLabel: 'Очистить' },
        attachTo: document.body,
      }).get('[data-slot="form-field-row"]').element,
    ),
};

const casesFor = (table: Record<string, () => string[]>) =>
  Object.keys(table).flatMap((name) =>
    formPlacements.map(([theme, surface]) => [name, theme, surface] as const),
  );

const read = (table: Record<string, () => string[]>, name: string) => {
  const classes = table[name];
  if (!classes) throw new Error(`no field called ${name}`);
  return classes();
};

const fillOf = (classes: readonly string[], theme: Theme, under: readonly Layer[]) => {
  const fill = colourOf(classes, theme, '', 'bg');
  return fill ? [...under, fill] : under;
};

/** The red edge, and what it is read against outside: the bare surface and the halo. */
const edgeOf = (classes: readonly string[], theme: Theme, under: readonly Layer[]) => {
  const edge = colourOf(classes, theme, 'aria-invalid:', 'border');
  if (!edge) throw new Error('the field draws no aria-invalid border');
  /*
   * A field's background runs under its border; a button clips its own to the
   * padding box, so its border is laid straight over what the button stands on.
   */
  const beneath = classes.includes('bg-clip-padding') ? under : fillOf(classes, theme, under);
  const band = paint([...beneath, edge]);
  const halo = classes.includes('aria-invalid:ring-3')
    ? colourOf(classes, theme, 'aria-invalid:', 'ring')
    : undefined;
  const outside = [paint(under), ...(halo ? [paint([...under, halo])] : [])];
  return { band, outside };
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the edge of a field in error', () => {
  it.each(casesFor(editors))(
    '%s clears 3:1 to the surface and the halo, in %s, on the %s',
    (name, theme, surface) => {
      const under = surfaces(theme)[surface];
      const { band, outside } = edgeOf(read(editors, name), theme, under);
      for (const neighbour of outside)
        expect(contrast(band, neighbour), 'against what is outside').toBeGreaterThanOrEqual(3);
    },
  );

  it.each(casesFor(editors))(
    '%s clears 3:1 to its own fill, in %s, on the %s',
    (name, theme, surface) => {
      const classes = read(editors, name);
      const under = surfaces(theme)[surface];
      const { band } = edgeOf(classes, theme, under);
      expect(contrast(band, paint(fillOf(classes, theme, under)))).toBeGreaterThanOrEqual(3);
    },
  );

  it.each(casesFor(toggles))(
    '%s clears 3:1 to the surface and the halo, in %s, on the %s',
    (name, theme, surface) => {
      const under = surfaces(theme)[surface];
      const { band, outside } = edgeOf(read(toggles, name), theme, under);
      for (const neighbour of outside)
        expect(contrast(band, neighbour), 'against what is outside').toBeGreaterThanOrEqual(3);
    },
  );
});

describe('the ring of a form row in error', () => {
  it.each(casesFor(rows))(
    '%s clears 3:1 to the surface and to its own fill, in %s, on the %s',
    (name, theme, surface) => {
      const classes = read(rows, name);
      const under = surfaces(theme)[surface];
      const ring = colourOf(classes, theme, '', 'ring');
      if (!ring) throw new Error('the row draws no error ring');
      expect(
        classes.some((c) => /^ring(-\d+)?$/.test(c)),
        'a ring width',
      ).toBe(true);
      const band = paint([...under, ring]);
      const inside = paint(fillOf(classes, theme, under));
      expect(contrast(band, paint(under)), 'against the surface').toBeGreaterThanOrEqual(3);
      expect(contrast(band, inside), 'against the row').toBeGreaterThanOrEqual(3);
    },
  );
});
