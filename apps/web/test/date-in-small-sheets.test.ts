import { afterEach, describe, expect, it } from 'vitest';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import type { Component } from 'vue';
import { finishWriting, halfWrite } from '@magermoney/ui/test/half-written';
import ru from '../src/locales/ru.json';
import ValuationSheet from '../src/modules/assets/ui/ValuationSheet.vue';
import ManualRateSheet from '../src/modules/rates/ui/ManualRateSheet.vue';
import { apiOf, json, mountAt } from './fixtures/income-mount.js';

/** A valuation and a rate are of a day: without one there is nothing to write down. */
const body = () => new DOMWrapper(document.body);
const at = (id: string) => body().get(`[data-testid="${id}"]`);
const settle = async () => {
  for (let i = 0; i < 5; i++) await flushPromises();
};
afterEach(() => {
  document.body.innerHTML = '';
});

describe.each<[string, Component, Record<string, unknown>, string, string, string]>([
  [
    'a valuation',
    ValuationSheet,
    { assetId: '33333333-3333-4333-8333-333333333333', scale: 2 },
    'valuation-value',
    'valuation-date',
    'valuedOn',
  ],
  ['a rate', ManualRateSheet, { base: 'EUR' }, 'manual-value', 'manual-date', 'date'],
])('the date of %s', (_, sheet, props, amount, date, sentAs) => {
  it('is asked for in the field when it is empty or half written', async () => {
    const writes: string[] = [];
    const { wrapper } = await mountAt(
      sheet,
      '/',
      apiOf((path, init) => {
        if (!init?.method || init.method === 'GET') return undefined;
        writes.push(`${path} ${String(init.body)}`);
        return json({ error: { code: 'internal', message: '' } }, 500);
      }),
      { props: { open: false, ...props } } as never,
    );
    await wrapper.setProps({ open: true } as never);
    await settle();
    const save = async () => {
      await body().get('form').trigger('submit');
      await settle();
    };
    const input = () => at(date).get('input');
    await at(amount).setValue('5');
    expect((input().element as HTMLInputElement).value).not.toBe('');

    await input().setValue('');
    expect(at(date).text()).toContain(ru.form.dateEmpty);
    expect(at(date).text()).not.toContain(ru.form.dateRequired);
    await save();
    expect(at(date).text()).toContain(ru.form.dateRequired);

    halfWrite(input().element);
    await save();
    expect(at(date).text()).toContain(ru.form.dateUnfinished);
    expect(writes).toEqual([]);

    finishWriting(input().element, '2026-12-03');
    await save();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toContain(`"${sentAs}":"2026-12-03"`);
    wrapper.unmount();
  });
});
