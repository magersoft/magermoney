import { nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import FieldRow from '../src/components/field-row/FieldRow.vue';
import QuickAmountGrid from '../src/components/quick-action/QuickAmountGrid.vue';
import QuickActionSheet from '../src/components/quick-action/QuickActionSheet.vue';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '../src/components/ui/alert-dialog';
import { sheetUp } from '../src/motion/presets';
import * as ui from '../src/index';
import { halfWrite } from './support/half-written';

describe('FieldRow', () => {
  const mountField = (props: Record<string, unknown> = {}) =>
    mount(FieldRow, { props: { label: 'Категория', value: 'Продукты', ...props } });

  it('is a control, not a line of text', () => {
    const w = mountField();
    expect(w.element.tagName).toBe('BUTTON');
    expect(w.attributes('type')).toBe('button');
    expect(w.classes().join(' ')).toContain('focus-visible:outline-2');
    expect(w.classes().join(' ')).toContain('min-h-14');
  });

  /*
   * A field without its label is a value nobody can place. The button's name is
   * the pair, so a screen reader hears «Категория, Продукты» rather than
   * «Продукты» on its own, three rows into a form.
   */
  it('is named by its label and its value together', () => {
    const w = mountField();
    const labelId = w.get('[data-slot="field-row-label"]').attributes('id')!;
    const valueId = w.get('[data-slot="field-row-value"]').attributes('id')!;
    expect(labelId).toBeTruthy();
    expect(w.attributes('aria-labelledby')).toBe(`${labelId} ${valueId}`);
    expect(w.get('[data-slot="field-row-label"]').text()).toBe('Категория');
    expect(w.get('[data-slot="field-row-value"]').text()).toBe('Продукты');
  });

  it('shows the placeholder while the field is empty', () => {
    const w = mountField({ value: undefined, placeholder: 'Выбрать' });
    expect(w.get('[data-slot="field-row-value"]').text()).toBe('Выбрать');
    expect(w.attributes('data-empty')).toBe('true');
  });

  it('announces its error rather than only reddening', () => {
    const w = mountField({ error: 'Выберите категорию' });
    const error = w.get('[data-slot="field-row-error"]');
    expect(w.attributes('aria-invalid')).toBe('true');
    expect(w.attributes('aria-describedby')).toBe(error.attributes('id'));
    expect(error.text()).toBe('Выберите категорию');
  });

  it('asks to open its own picker', async () => {
    const w = mountField();
    await w.trigger('click');
    expect(w.emitted('open')).toHaveLength(1);
  });

  it('does not open when it is disabled', async () => {
    const w = mountField({ disabled: true });
    expect(w.attributes('disabled')).toBeDefined();
    await w.trigger('click');
    expect(w.emitted('open')).toBeUndefined();
  });
});

describe('QuickAmountGrid', () => {
  const amounts = ['100.00', '500.00', '1000.00', '5000.00'];

  it('hands back the exact amount it was given, not the one it drew', async () => {
    const w = mount(QuickAmountGrid, {
      props: { amounts, code: 'RUB', ariaLabel: 'Быстрые суммы' },
    });
    const buttons = w.findAll('[data-slot="quick-amount"]');
    expect(buttons).toHaveLength(4);
    await buttons[2]!.trigger('click');
    expect(w.emitted('pick')).toEqual([['1000.00']]);
  });

  it('names the group and gives every button a 44px target', () => {
    const w = mount(QuickAmountGrid, {
      props: { amounts, code: 'RUB', ariaLabel: 'Быстрые суммы' },
    });
    expect(w.attributes('aria-label')).toBe('Быстрые суммы');
    expect(w.get('[data-slot="quick-amount"]').classes().join(' ')).toContain('min-h-11');
  });

  it('is nothing at all when the screen offers no quick amounts', () => {
    const w = mount(QuickAmountGrid, { props: { amounts: [], code: 'RUB' } });
    expect(w.find('[data-slot="quick-amount-grid"]').exists()).toBe(false);
  });
});

describe('QuickActionSheet', () => {
  const props = {
    open: true,
    title: 'Новая операция',
    amount: '0',
    code: 'RUB',
    amountLabel: 'Сумма',
    types: [
      { value: 'expense', label: 'Расход' },
      { value: 'income', label: 'Доход' },
      { value: 'transfer', label: 'Перевод' },
    ],
    type: 'expense',
    typeLabel: 'Тип операции',
    quickAmounts: ['100.00', '500.00', '1000.00'],
    quickLabel: 'Быстрые суммы',
    confirmLabel: 'Добавить',
    closeLabel: 'Закрыть',
  };

  const mountSheet = async (extra: Record<string, unknown> = {}) => {
    const w = mount(QuickActionSheet, {
      props: { ...props, ...extra },
      slots: {
        fields: '<div data-test="fields">поля</div>',
        currency: '<button data-test="currency" type="button">RUB</button>',
      },
      attachTo: document.body,
    });
    /* The panel is teleported, so it lands a tick after the mount. */
    await nextTick();
    return w;
  };

  const panel = () => document.body.querySelector('[data-slot="quick-action-sheet"]');

  it('accepts a legacy amount when the account loads, then validates edits and currency switches', async () => {
    const w = await mountSheet({ amount: '12.3456', code: '' });
    try {
      const confirm = panel()!.querySelector<HTMLButtonElement>(
        '[data-slot="quick-action-confirm"]',
      )!;
      await w.setProps({ code: 'EUR' });
      expect(confirm.disabled).toBe(false);
      await w.setProps({ code: 'USD' });
      expect(confirm.disabled).toBe(true);
      await w.setProps({ code: 'BTC', scale: 8 });
      expect(confirm.disabled).toBe(false);
      const input = panel()!.querySelector('input')!;
      input.value = '0.123456789';
      input.dispatchEvent(new Event('input'));
      await nextTick();
      expect(confirm.disabled).toBe(true);
    } finally {
      w.unmount();
    }
  });

  it('says what is wrong with the amount on the amount, and puts the cursor there', async () => {
    /* The screen answers the press by marking the field, as every form does. */
    const w = await mountSheet({
      onConfirm: () => void w.setProps({ amountError: 'Введите сумму' }),
    });
    try {
      const input = document.querySelector<HTMLInputElement>(
        '[data-slot="quick-action-amount"] input',
      )!;
      expect(input.hasAttribute('aria-describedby')).toBe(false);
      document.querySelector<HTMLElement>('[data-slot="quick-action-confirm"]')!.click();
      await flushPromises();
      expect(input.getAttribute('aria-invalid')).toBe('true');
      const note = document.getElementById(input.getAttribute('aria-describedby')!);
      expect(note?.textContent).toBe('Введите сумму');
      expect(document.activeElement).toBe(input);
    } finally {
      w.unmount();
    }
  });

  it('asks a half-written date before the screen checks what it holds', async () => {
    const order: string[] = [];
    const w = await mountSheet({ onConfirm: () => void order.push('confirm') });
    try {
      const date = document.createElement('input');
      date.addEventListener('invalid', () => order.push('invalid'));
      halfWrite(date);
      panel()!.append(date);
      document.querySelector<HTMLElement>('[data-slot="quick-action-confirm"]')!.click();
      await flushPromises();
      expect(order).toEqual(['invalid', 'confirm']);
    } finally {
      w.unmount();
    }
  });

  it('is held with the reason in words when it cannot be written now', async () => {
    const w = await mountSheet({ heldBy: 'Нет связи' });
    try {
      const confirm = document.querySelector<HTMLButtonElement>(
        '[data-slot="quick-action-confirm"]',
      )!;
      expect(confirm.disabled).toBe(true);
      const reason = document.getElementById(confirm.getAttribute('aria-describedby')!);
      expect(reason?.textContent?.trim()).toBe('Нет связи');
      expect(reason?.getAttribute('role')).toBe('status');
      await w.setProps({ heldBy: undefined });
      expect(confirm.disabled).toBe(false);
      expect(confirm.hasAttribute('aria-describedby')).toBe(false);
    } finally {
      w.unmount();
    }
  });

  it('opens from the bottom with the amount first and the button last', async () => {
    const w = await mountSheet();
    const sheet = panel()!;
    expect(sheet).toBeTruthy();
    expect(sheet.className).toContain('bottom-0');
    expect(sheet.querySelector('[data-slot="money-input"]')).toBeTruthy();
    expect(sheet.querySelector('[data-slot="segmented-control"]')).toBeTruthy();
    expect(sheet.querySelector('[data-test="fields"]')).toBeTruthy();
    expect(sheet.querySelector('[data-slot="quick-action-footer"] button')!.textContent).toContain(
      'Добавить',
    );
    w.unmount();
  });

  /*
   * A number without its currency is not an amount, so the place beside the
   * amount is the sheet's. What stands in it is not: which currencies exist and
   * what they are called is an app's knowledge, and a transfer has nothing to
   * choose at all — so the sheet holds the slot and no list of its own.
   */
  it('keeps a place for the currency beside the amount and lets the screen fill it', async () => {
    const w = await mountSheet();
    const slot = panel()!.querySelector('[data-slot="quick-action-currency"]')!;
    expect(slot.querySelector('[data-test="currency"]')).toBeTruthy();
    expect(slot.className).toContain('shrink-0');
    expect(panel()!.querySelector('select')).toBeNull();
    w.unmount();
  });

  it('changes what kind of operation is being written', async () => {
    const w = await mountSheet();
    const income = panel()!.querySelector<HTMLElement>('[data-value="income"]')!;
    income.click();
    await w.vm.$nextTick();
    expect(w.emitted('update:type')).toEqual([['income']]);
    w.unmount();
  });

  it('fills the amount from the grid above the keyboard', async () => {
    const w = await mountSheet();
    const quick = panel()!.querySelectorAll<HTMLElement>('[data-slot="quick-amount"]');
    expect(quick).toHaveLength(3);
    quick[1]!.click();
    await w.vm.$nextTick();
    expect(w.emitted('update:amount')).toEqual([['500.00']]);
    w.unmount();
  });

  it('confirms once, and not at all while it cannot', async () => {
    const w = await mountSheet({ confirmDisabled: true });
    const confirm = panel()!.querySelector<HTMLButtonElement>(
      '[data-slot="quick-action-footer"] button',
    )!;
    expect(confirm.disabled).toBe(true);
    confirm.click();
    await w.vm.$nextTick();
    expect(w.emitted('confirm')).toBeUndefined();

    await w.setProps({ confirmDisabled: false });
    panel()!.querySelector<HTMLButtonElement>('[data-slot="quick-action-footer"] button')!.click();
    await w.vm.$nextTick();
    expect(w.emitted('confirm')).toHaveLength(1);
    w.unmount();
  });

  it('closes by the button, and asks the screen to close it rather than closing itself', async () => {
    const w = await mountSheet();
    const close = panel()!.querySelector<HTMLButtonElement>('[data-slot="quick-action-close"]')!;
    expect(close.getAttribute('aria-label')).toBe('Закрыть');
    close.click();
    await w.vm.$nextTick();
    expect(w.emitted('update:open')).toEqual([[false]]);
    w.unmount();
  });

  /*
   * A press on the page behind the sheet closes it. The pointer sequence that
   * decides this is the layer's, not ours, and it is the same layer Escape goes
   * through — which the test below actually exercises — so what is asserted
   * here is that the sheet is inside that layer and dims the page behind it.
   */
  it('lies over a dimmed page, inside the layer that a press outside dismisses', async () => {
    const w = await mountSheet();
    expect(panel()!.getAttribute('data-dismissable-layer')).toBe('');
    const overlay = document.body.querySelector('[data-slot="quick-action-overlay"]')!;
    expect(overlay.className).toContain('bg-ink/40');
    expect(overlay.className).toContain('fixed inset-0');
    w.unmount();
  });

  it('closes on Escape', async () => {
    const w = await mountSheet();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await w.vm.$nextTick();
    expect(w.emitted('update:open')).toEqual([[false]]);
    w.unmount();
  });

  /*
   * Opening a sheet moves the focus into it and closing it puts the focus back
   * where it came from. Without the second half, whoever opened the sheet from
   * the keyboard is dropped at the top of the page every time they close it.
   */
  it('takes the focus in and gives it back to whatever opened it', async () => {
    const host = {
      components: { QuickActionSheet },
      data: () => ({ open: false }),
      template: `
        <div>
          <button data-test="trigger" @click="open = true">плюс</button>
          <QuickActionSheet v-bind="$attrs" :open="open" @update:open="open = $event" />
        </div>`,
    };
    const w = mount(host, { attrs: { ...props, open: undefined }, attachTo: document.body });
    const trigger = w.get('[data-test="trigger"]').element as HTMLButtonElement;
    trigger.focus();
    await w.get('[data-test="trigger"]').trigger('click');
    await nextTick();
    await nextTick();
    expect(panel()!.contains(document.activeElement)).toBe(true);

    panel()!.querySelector<HTMLButtonElement>('[data-slot="quick-action-close"]')!.click();
    await nextTick();
    await nextTick();
    expect(document.activeElement).toBe(trigger);
    w.unmount();
  });

  /*
   * The confirm button is what the sheet exists for, so it cannot be the thing
   * the on-screen keyboard covers: the panel is capped in `dvh`, which shrinks
   * with the keyboard, and the footer stays on the bottom edge above the home
   * indicator rather than scrolling away with the fields.
   */
  it('keeps the button reachable past the keyboard and the home indicator', async () => {
    const w = await mountSheet();
    const sheet = panel()!;
    expect(sheet.className).toContain('dvh');
    const footer = sheet.querySelector('[data-slot="quick-action-footer"]')!;
    expect(footer.className).toContain('sticky');
    expect(footer.className).toContain('safe-area-inset-bottom');
    w.unmount();
  });

  /*
   * What a sighted person reads under the title — whose balance this is — has
   * to reach a screen reader too, and it does only through `aria-describedby`
   * on the dialog itself. Reka writes that attribute and then lays whatever it
   * is given on top, so a key handed over as `undefined` wipes it out.
   */
  it('names its description to a screen reader when it has one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const w = await mountSheet({ description: 'Т-Банк, карта' });
    try {
      const dialog = document.body.querySelector('[role="dialog"]')!;
      const describedBy = dialog.getAttribute('aria-describedby');
      expect(describedBy).toBeTruthy();
      expect(document.getElementById(describedBy!)?.textContent?.trim()).toBe('Т-Банк, карта');
      expect(warn).not.toHaveBeenCalled();
    } finally {
      /* A sheet left behind would be the one the next test finds. */
      w.unmount();
      warn.mockRestore();
    }
  });

  /*
   * With nothing to describe the dialog points at nothing: no attribute at all,
   * not an empty one and not reka's own id for a description that never
   * renders — and reka, which warns about that last one, stays quiet.
   */
  it('points at no description when it has none, and reka does not warn', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const w = await mountSheet();
    try {
      expect(warn).not.toHaveBeenCalled();
      const dialog = document.body.querySelector('[role="dialog"]')!;
      expect(dialog.getAttribute('data-slot')).toBe('quick-action-sheet');
      expect(dialog.hasAttribute('aria-describedby')).toBe(false);
    } finally {
      w.unmount();
      warn.mockRestore();
    }
  });

  it('is nothing in the document until it is opened', async () => {
    const w = await mountSheet({ open: false });
    expect(panel()).toBeNull();
    w.unmount();
  });
});

describe('the sheet’s motion', () => {
  /*
   * A sheet is a bigger object than a card, so it travels further than the 8px
   * of `fadeUp` — but it still settles rather than springs, and it leaves
   * faster than it arrives, because going away must never hold anyone up.
   */
  it('settles from below and leaves faster than it arrives', () => {
    expect(sheetUp.initial.transform).toContain('translateY');
    expect(sheetUp.animate.transform).toBe('translateY(0px)');
    expect(sheetUp.exit.transition.duration).toBeLessThan(sheetUp.transition.duration);
  });

  /*
   * A screen asks «are you sure?» over its own sheet — deleting a balance entry,
   * deleting an expense — and the answer is often «no». The sheet has to be
   * there when the question goes away: drawn where it settled, and taking taps.
   *
   * The host is a compiled template on purpose, the way every screen that does
   * this is written. Its slots are stable, so raising the question re-renders
   * only the sheet's own layer inside reka, which is exactly the re-render that
   * used to put the sheet back at its starting frame (opacity 0, 24px down)
   * with nothing to animate it in again. A render-function host would re-render
   * the whole sheet and hide that.
   */
  it('is still there, and still takes taps, after a question over it is cancelled', async () => {
    const host = {
      components: {
        QuickActionSheet,
        AlertDialog,
        AlertDialogCancel,
        AlertDialogContent,
        AlertDialogDescription,
        AlertDialogTitle,
      },
      data: () => ({ asking: false }),
      template: `
        <QuickActionSheet
          :open="true"
          title="Остаток"
          amount="0"
          code="RUB"
          amount-label="Сумма"
          confirm-label="Сохранить"
          close-label="Закрыть"
        >
          <button data-test="delete" type="button" @click="asking = true">Удалить</button>
        </QuickActionSheet>
        <AlertDialog v-model:open="asking">
          <AlertDialogContent>
            <AlertDialogTitle>Удалить запись?</AlertDialogTitle>
            <AlertDialogDescription>Её не вернуть.</AlertDialogDescription>
            <AlertDialogCancel data-test="cancel">Отмена</AlertDialogCancel>
          </AlertDialogContent>
        </AlertDialog>`,
    };
    const w = mount(host, { attachTo: document.body });
    await nextTick();
    const sheet = () =>
      document.body.querySelector<HTMLElement>('[data-slot="quick-action-sheet"]')!;
    const drawn = () => ({ opacity: sheet().style.opacity, transform: sheet().style.transform });
    const settled = { opacity: '1', transform: 'translateY(0px)' };

    await vi.waitFor(() => expect(drawn()).toEqual(settled));

    sheet().querySelector<HTMLButtonElement>('[data-test="delete"]')!.click();
    await vi.waitFor(() => expect(sheet().style.pointerEvents).toBe('none'));
    // Under the question it is dimmed by the question's own backdrop, not gone.
    expect(drawn()).toEqual(settled);

    document.body.querySelector<HTMLButtonElement>('[data-test="cancel"]')!.click();
    await vi.waitFor(() => expect(sheet().style.pointerEvents).toBe('auto'));
    expect(drawn()).toEqual(settled);
    w.unmount();
  });
});

describe('the package', () => {
  it('exports the field row, the grid, the sheet and its preset', () => {
    expect(ui.FieldRow).toBeTruthy();
    expect(ui.QuickAmountGrid).toBeTruthy();
    expect(ui.QuickActionSheet).toBeTruthy();
    expect(ui.sheetUp).toBeTruthy();
  });
});
