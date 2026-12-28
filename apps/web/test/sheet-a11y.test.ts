import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { Component } from 'vue';
import { flushPromises } from '@vue/test-utils';
import ManualRateSheet from '../src/modules/rates/ui/ManualRateSheet.vue';
import PeriodSheet from '../src/modules/accounts/ui/PeriodSheet.vue';
import SheetFallback from '../src/shared/layout/SheetFallback.vue';
import { apiOf, json, mountAt } from './fixtures/income-mount.js';

/*
 * What a screen reader hears when one of these sheets opens: the dialog points
 * at a description only when there is one on the screen, never at an empty
 * string or at the id of one that never rendered, and the cross is named in
 * the language the rest of the app speaks.
 */
let warn: MockInstance<typeof console.warn>;
let wrapper: { unmount: () => void } | undefined;

beforeEach(() => {
  /* Reka warns about a dangling description from its own mount, so the spy goes in first. */
  warn = vi.spyOn(console, 'warn');
});
afterEach(() => {
  /* Here rather than on a test's last line, which a failed assertion never reaches. */
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
  /* The portal's markup stays in the body after its component unmounts. */
  document.body.innerHTML = '';
});

async function open(component: Component, props: Record<string, unknown>) {
  ({ wrapper } = await mountAt(
    component,
    '/',
    apiOf(() => undefined),
    { props },
  ));
  await flushPromises();
  return document.body.querySelector('[role="dialog"]')!;
}

const cross = () => document.body.querySelector('[data-slot="sheet-close"]')!;

/* Where a cross stands is its sheet's business; the rest of it is its face. */
const PLACEMENT = /^(-?m[trblxy]?-\S+|absolute|shrink-0|(top|right|bottom|left|inset)-\S+)$/;
const face = (el: Element) => [...el.classList].filter((c) => !PLACEMENT.test(c)).sort();

describe('the manual rate sheet', () => {
  it('points at no description, since it has none, and reka does not warn', async () => {
    const dialog = await open(ManualRateSheet, { open: true });
    expect(dialog.hasAttribute('aria-describedby')).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ['ru', '2 января 2001', 'Устарел', '1,25'],
    ['en', 'Jan 2, 2001', 'Out of date', '1.25'],
  ] as const)('dates a manual quote by its own row in %s', async (locale, date, old, amount) => {
    const fetch = apiOf((path) =>
      path === '/rates'
        ? json([
            { base: 'EUR', quote: 'USD', value: '0.95', date: '2001-01-01', source: 'api' },
            { base: 'EUR', quote: 'USD', value: '1.25', date: '2001-01-02', source: 'manual' },
            { base: 'RUB', quote: 'USD', value: '0.01', date: '2002-03-04', source: 'api' },
          ])
        : undefined,
    );
    ({ wrapper } = await mountAt(
      ManualRateSheet,
      '/',
      fetch,
      { props: { open: true, base: 'EUR' } },
      false,
      undefined,
      locale,
    ));
    await flushPromises();
    const text = document.body.querySelector('[role="dialog"]')!.textContent;
    expect(text).toContain(amount);
    expect(text).toContain(date);
    expect(text).toContain(old);
    expect(text).not.toContain('API');
  });

  it('names its cross in Russian', async () => {
    const dialog = await open(ManualRateSheet, { open: true });
    expect(
      dialog.querySelector('[data-slot="quick-action-close"]')!.getAttribute('aria-label'),
    ).toBe('Закрыть');
  });
});

describe('the period sheet', () => {
  const props = { open: true, month: '2026-09-11', latest: '2026-09-30' };

  it('points at no description, since it has none, and reka does not warn', async () => {
    const dialog = await open(PeriodSheet, props);
    expect(dialog.hasAttribute('aria-describedby')).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('names its cross in Russian', async () => {
    await open(PeriodSheet, props);
    expect(cross().textContent?.trim()).toBe('Закрыть');
  });
});

describe('the sheet standing in for one whose code has not arrived', () => {
  /* While loading there is only a skeleton: nothing to describe, and an empty attribute is not "nothing". */
  it('points at no description while the form is on its way', async () => {
    const dialog = await open(SheetFallback, { open: true, title: 'Доход', state: 'loading' });
    expect(dialog.hasAttribute('aria-describedby')).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('points at what went wrong once the form did not arrive', async () => {
    const dialog = await open(SheetFallback, { open: true, title: 'Доход', state: 'failed' });
    const describedBy = dialog.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toContain('Форма не загрузилась');
    expect(warn).not.toHaveBeenCalled();
  });

  /*
   * It stands where the "+" was about to open a sheet, and it closes like one:
   * the same 44px cross as every other sheet of the app, not a look-alike.
   */
  it('wears the same cross as every other sheet', async () => {
    await open(PeriodSheet, { open: true, month: '2026-09-11', latest: '2026-09-30' });
    const other = { button: face(cross()), glyph: face(cross().querySelector('svg')!) };
    wrapper!.unmount();
    document.body.innerHTML = '';

    await open(SheetFallback, { open: true, title: 'Доход', state: 'loading' });
    const own = document.body.querySelector('[data-testid="sheet-fallback-close"]')!;

    expect({ button: face(own), glyph: face(own.querySelector('svg')!) }).toEqual(other);
  });
});
