import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent, h, reactive } from 'vue';
import QuickActionSheet from '../src/components/quick-action/QuickActionSheet.vue';
import { provideSheetSwitch } from '../src/components/quick-action/sheet-switch';
import { Sheet, SheetContent, SheetTitle } from '../src/components/ui/sheet';

/**
 * What is written in a sheet is lost with it. A slip does not close such a sheet,
 * and what is meant to close it does.
 */
type Kind = 'transfer' | 'expense';
const KINDS = ['transfer', 'expense'] as const;
const state = reactive({
  open: false,
  type: 'transfer' as Kind,
  amounts: { transfer: '', expense: '' },
  note: '',
});

/** «+» as the app has it: a sheet for every kind, and those looked at stay mounted. */
const Plus = defineComponent(() => {
  const { opened } = provideSheetSwitch();
  return () => [
    h('button', {
      id: 'plus',
      onClick: () => {
        opened();
        Object.assign(state, { open: true, type: 'transfer' });
        Object.assign(state, { amounts: { transfer: '', expense: '' }, note: '' });
      },
    }),
    ...KINDS.map((kind) =>
      h(
        QuickActionSheet,
        {
          key: kind,
          open: state.open && state.type === kind,
          title: 'Новая операция',
          amount: state.amounts[kind],
          amountLabel: 'Сумма',
          code: 'USD',
          confirmLabel: 'Записать',
          closeLabel: 'Закрыть',
          types: KINDS.map((value) => ({ value, label: value })),
          type: kind,
          quickAmounts: ['500'],
          'onUpdate:open': (now: boolean) => (state.open = now),
          'onUpdate:amount': (amount: string) => (state.amounts[kind] = amount),
          'onUpdate:type': (type: string) => (state.type = type as Kind),
        },
        {
          fields: () => [
            h('input', { type: 'date', value: '2026-12-28' }),
            h('input', {
              id: 'note',
              value: state.note,
              onInput: (e: Event) => (state.note = (e.target as HTMLInputElement).value),
            }),
          ],
        },
      ),
    ),
  ];
});

const find = <E extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<E>(selector);
const sheet = () => find('[data-slot="quick-action-sheet"], [data-slot="sheet-content"]');
const settled = async () => {
  await flushPromises();
  await new Promise((done) => setTimeout(done, 5));
  await flushPromises();
};
async function press(selector: string) {
  find(selector)!.click();
  await settled();
}
async function type(value: string, selector = '[data-slot="money-input"]') {
  const field = find<HTMLInputElement>(selector)!;
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settled();
}
/** A mouse or a finger on the page behind the sheet. */
async function beside() {
  document.body.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }),
  );
  await settled();
}

let app: ReturnType<typeof mount>;
afterEach(() => {
  app.unmount();
  state.open = false;
  document.body.innerHTML = '';
});

describe('a tap beside «+»', () => {
  const up = () => press('#plus');
  const start = async () => {
    app = mount(Plus, { attachTo: document.body });
    await up();
  };
  const kind = (value: Kind) => press(`[data-value="${value}"]`);

  it('closes it while nothing is written', async () => {
    await start();
    await kind('expense');
    await beside();
    expect(sheet()).toBeNull();
  });

  it('does not once something is, under this kind or another', async () => {
    await start();
    await type('4567');
    await beside();
    expect(sheet()).not.toBeNull();
    await kind('expense');
    await beside();
    expect(sheet()).not.toBeNull();
    await kind('transfer');
    await press('#note');
    await beside();
    expect(sheet()).not.toBeNull();
    expect(state.amounts.transfer).toBe('4567');
  });

  it('comes back to its top instead, where the cross is', async () => {
    await start();
    await type('4567');
    await kind('expense');
    const body = find('[data-slot="quick-action-body"]')!;
    body.scrollTop = 300;
    await beside();
    await new Promise((done) => setTimeout(done, 50));
    expect(body.scrollTop).toBe(0);
  });

  it('counts an amount taken from the row of ready ones', async () => {
    await start();
    await press('[data-slot="quick-amount-grid"] button');
    expect(state.amounts.transfer).toBe('500');
    await beside();
    expect(sheet()).not.toBeNull();
  });

  it('closes it again once all is erased, also after another kind was looked at', async () => {
    await start();
    await type('4567');
    await kind('expense');
    await type('12');
    await type('');
    await beside();
    expect(sheet()).not.toBeNull();
    await kind('transfer');
    await type('');
    await beside();
    expect(sheet()).toBeNull();
  });

  it('does not while one of two fields is left, also after another kind was looked at', async () => {
    await start();
    await type('4567');
    await type('milk', '#note');
    await kind('expense');
    await kind('transfer');
    await type('');
    await beside();
    expect(sheet()).not.toBeNull();
    await type('', '#note');
    await beside();
    expect(sheet()).toBeNull();
  });

  it.each([
    ['the cross', () => find('[data-slot="quick-action-close"]')!.click()],
    [
      'Escape',
      () => sheet()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    ],
  ])('%s closes it all the same, and the next one starts with nothing', async (_, close) => {
    await start();
    await type('4567');
    close();
    await settled();
    expect(sheet()).toBeNull();
    await up();
    await beside();
    expect(sheet()).toBeNull();
  });
});

describe('a tap beside an ordinary sheet', () => {
  const Ordinary = defineComponent(
    () => () =>
      h(Sheet, { open: state.open, 'onUpdate:open': (now: boolean) => (state.open = now) }, () =>
        h(SheetContent, { side: 'bottom', 'aria-describedby': undefined }, () => [
          h(SheetTitle, () => 'Фильтр'),
          h('input', { id: 'least' }),
        ]),
      ),
  );

  it('closes it only while nothing is written, at every opening anew', async () => {
    state.open = true;
    app = mount(Ordinary, { attachTo: document.body });
    await settled();
    await type('12', '#least');
    await beside();
    expect(sheet()).not.toBeNull();

    await press('[data-slot="sheet-close"]');
    expect(sheet()).toBeNull();
    state.open = true;
    await settled();
    await beside();
    expect(sheet()).toBeNull();

    state.open = true;
    await settled();
    await type('12', '#least');
    await press('[data-slot="sheet-close"]');
    state.open = true;
    await settled();
    await press('#least');
    await beside();
    expect(sheet()).toBeNull();
  });
});
