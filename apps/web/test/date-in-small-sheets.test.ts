import { afterEach, describe, expect, it } from 'vitest';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import type { Component } from 'vue';
import { onlineManager } from '@tanstack/vue-query';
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

const SHEETS: [string, Component, Record<string, unknown>, string, string][] = [
  [
    'a valuation',
    ValuationSheet,
    { assetId: '33333333-3333-4333-8333-333333333333', currency: 'EUR', scale: 2 },
    'valuation-date',
    'valuedOn',
  ],
  ['a rate', ManualRateSheet, { base: 'EUR' }, 'manual-date', 'date'],
];

const amount = () => body().get('[data-slot="quick-action-amount"] input');
const button = () => body().get('[data-slot="quick-action-confirm"]');
/** The sheet, opened, and what it sent. */
async function opened(sheet: Component, props: Record<string, unknown>) {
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
  return { wrapper, writes };
}

describe.each(SHEETS)('%s', (_, sheet, props) => {
  afterEach(() => onlineManager.setOnline(true));

  it('is more than nothing', async () => {
    const { wrapper, writes } = await opened(sheet, props);
    for (const nothing of ['0', '0,00']) {
      await amount().setValue(nothing);
      await button().trigger('click');
      await settle();
      expect(amount().attributes('aria-invalid'), nothing).toBe('true');
      expect(writes).toEqual([]);
    }
    await amount().setValue('0,01');
    await button().trigger('click');
    await settle();
    expect(writes).toHaveLength(1);
    wrapper.unmount();
  });

  it('waits for the connection, says so and keeps what is typed', async () => {
    const { wrapper, writes } = await opened(sheet, props);
    await amount().setValue('5');
    onlineManager.setOnline(false);
    await settle();
    expect(button().attributes('disabled')).toBeDefined();
    const why = button().attributes('aria-describedby')!;
    expect(document.getElementById(why)?.textContent).toContain(ru.form.offline);
    await amount().trigger('keydown', { key: 'Enter' });
    await settle();
    expect(writes).toEqual([]);

    onlineManager.setOnline(true);
    await settle();
    expect(body().text()).not.toContain(ru.form.offline);
    expect((amount().element as HTMLInputElement).value).toBe('5');
    await button().trigger('click');
    await settle();
    expect(writes).toHaveLength(1);
    wrapper.unmount();
  });
});

describe.each(SHEETS)('the date of %s', (_, sheet, props, date, sentAs) => {
  it('is asked for in the field when it is empty or half written', async () => {
    const { wrapper, writes } = await opened(sheet, props);
    const save = async () => {
      await button().trigger('click');
      await settle();
    };
    const input = () => at(date).get('input');
    /* The press marks everything wrong at once, and the cursor goes to the first of it. */
    await input().setValue('');
    await save();
    expect(amount().attributes('aria-invalid')).toBe('true');
    expect(input().attributes('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(amount().element);
    await wrapper.setProps({ open: false } as never);
    await wrapper.setProps({ open: true } as never);
    await settle();
    expect(amount().attributes('aria-invalid')).toBeUndefined();
    await amount().setValue('5');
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
    await settle();
    await input().trigger('keydown', { key: 'Enter' });
    await settle();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toContain(`"${sentAs}":"2026-12-03"`);
    wrapper.unmount();
  });
});
