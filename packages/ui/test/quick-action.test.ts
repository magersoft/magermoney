import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import FieldRow from '../src/components/field-row/FieldRow.vue';
import QuickAmountGrid from '../src/components/quick-action/QuickAmountGrid.vue';
import QuickActionSheet from '../src/components/quick-action/QuickActionSheet.vue';
import { provideSheetSwitch } from '../src/components/quick-action/sheet-switch';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '../src/components/ui/alert-dialog';
import { sheetUp } from '../src/motion/presets';
import * as ui from '../src/index';
import { Toaster, untilNextSheet, useToast } from '../src/index';
import { halfWrite } from './support/half-written';

/* A test that fails never comes to its `unmount`, and its sheet would be the one the next test finds. */
enableAutoUnmount(afterEach);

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

  /* A sheet that was a form keeps the key that sends one; the others never had it. */
  it.each([true, false])(
    'is sent by Enter in a field only where asked to: %s',
    async (enterSaves) => {
      const w = await mountSheet({ amount: '5', enterSaves });
      const amount = panel()!.querySelector<HTMLInputElement>(
        '[data-slot="quick-action-amount"] input',
      )!;
      const press = (at: Element, init: KeyboardEventInit = {}) =>
        at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...init }));
      press(amount);
      expect(w.emitted('confirm') ?? []).toHaveLength(enterSaves ? 1 : 0);
      /* Held down, choosing a word of an input method, or on a button that has a meaning of its own. */
      press(amount, { repeat: true });
      press(amount, { isComposing: true });
      press(panel()!.querySelector('[data-test="currency"]')!);
      expect(w.emitted('confirm') ?? []).toHaveLength(enterSaves ? 1 : 0);
      await w.setProps({ busy: true });
      press(amount);
      expect(w.emitted('confirm') ?? []).toHaveLength(enterSaves ? 1 : 0);
      w.unmount();
    },
  );

  it('says a hint under the amount and reads it with the field', async () => {
    const w = await mountSheet({ amountHint: 'Сегодня 1,16' });
    const amount = panel()!.querySelector<HTMLInputElement>(
      '[data-slot="quick-action-amount"] input',
    )!;
    const hint = document.getElementById(amount.getAttribute('aria-describedby')!)!;
    expect(hint.textContent).toBe('Сегодня 1,16');
    w.unmount();
  });

  /* The button never goes out over what is typed (Q-6): the amount says what is wrong with it, at once. */
  it('accepts a legacy amount when the account loads, then says which edits and currencies it does not fit', async () => {
    const w = await mountSheet({ amount: '12.3456', code: '', amountInvalidText: 'Проверьте' });
    try {
      const wrong = () => panel()!.querySelector('input')!.getAttribute('aria-invalid') === 'true';
      const told = () => w.emitted('amount-invalid-change')?.at(-1)?.[0];
      await w.setProps({ code: 'EUR' });
      expect([wrong(), told()]).toEqual([false, false]);
      await w.setProps({ code: 'USD' });
      expect([wrong(), told()]).toEqual([true, true]);
      expect(panel()!.textContent).toContain('Проверьте');
      await w.setProps({ code: 'BTC', scale: 8 });
      expect([wrong(), told()]).toEqual([false, false]);
      const input = panel()!.querySelector('input')!;
      input.value = '0.123456789';
      input.dispatchEvent(new Event('input'));
      await nextTick();
      expect([wrong(), told()]).toEqual([true, true]);
      expect(
        panel()!.querySelector<HTMLButtonElement>('[data-slot="quick-action-confirm"]')!.disabled,
      ).toBe(false);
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
    expect(sheet.className).toContain('bottom-(--sheet-under)');
    expect(sheet.querySelector('[data-slot="money-input"]')).toBeTruthy();
    expect(sheet.querySelector('[data-slot="kind-picker"]')).toBeTruthy();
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

  it('confirms once, and not again while it is on its way', async () => {
    const w = await mountSheet({ busy: true, busyLabel: 'Записываем…' });
    const confirm = panel()!.querySelector<HTMLButtonElement>(
      '[data-slot="quick-action-footer"] button',
    )!;
    /* It is not out of reach but at work, and says so to everybody. */
    expect(confirm.disabled).toBe(false);
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    expect(confirm.getAttribute('aria-busy')).toBe('true');
    await vi.waitFor(() =>
      expect(confirm.querySelector('[data-slot="button-pending"]')?.textContent).toContain(
        'Записываем…',
      ),
    );
    confirm.click();
    await w.vm.$nextTick();
    expect(w.emitted('confirm')).toBeUndefined();

    await w.setProps({ busy: false });
    expect(confirm.hasAttribute('aria-busy')).toBe(false);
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
   * The confirm button is what the sheet exists for, so nothing shows through it
   * or beside it: what scrolls is the part above, and the button stands under
   * that part, clear of the home indicator.
   */
  it('scrolls what is written and not the button under it', async () => {
    const w = await mountSheet();
    const sheet = panel()!;
    const body = sheet.querySelector('[data-slot="quick-action-body"]')!;
    const footer = sheet.querySelector('[data-slot="quick-action-footer"]')!;
    expect(body.className).toContain('overflow-y-auto');
    expect(body.querySelector('[data-test="fields"]')).toBeTruthy();
    expect(body.contains(footer)).toBe(false);
    expect(footer.previousElementSibling).toBe(body);
    expect(footer.className).toContain('safe-area-inset-bottom');
    w.unmount();
  });

  describe('over the keyboard', () => {
    /** The part of the screen a phone's keyboard leaves, as the browser tells it. */
    const room = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 });
    const keyboard = async (height: number) => {
      room.height = innerHeight - height;
      room.dispatchEvent(new Event('resize'));
      await nextTick();
      await nextTick();
    };
    const style = () => (panel() as HTMLElement).style;
    beforeEach(() => {
      room.height = innerHeight;
      room.scale = 1;
      vi.stubGlobal('visualViewport', room);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('stands on it, no taller than what is left of the screen', async () => {
      const w = await mountSheet();
      expect(style().getPropertyValue('--sheet-under')).toBe('0px');
      await keyboard(300);
      expect(style().getPropertyValue('--sheet-under')).toBe('300px');
      expect(parseFloat(style().getPropertyValue('--sheet-room'))).toBeLessThanOrEqual(
        innerHeight - 300,
      );
      await keyboard(0);
      expect(style().getPropertyValue('--sheet-under')).toBe('0px');
      w.unmount();
    });

    describe('and under a toast', () => {
      const { toast } = useToast();
      const frames = () => new Promise((done) => setTimeout(done, 120));
      let toaster: ReturnType<typeof mount>;
      beforeEach(() => {
        toaster = mount(Toaster, { attachTo: document.body });
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
          this: HTMLElement,
        ) {
          return this.hasAttribute('data-sonner-toast') ? 100 : 0;
        });
      });
      afterEach(async () => {
        toast.dismiss();
        await frames();
        toaster.unmount();
      });
      const said = () =>
        [...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].map(
          (one) => one.textContent,
        );
      /* Waited for and not slept for: the sheet looks at the toasts by frames, and those can be slow. */
      const drawn = (...toasts: string[]) =>
        vi.waitFor(() => expect(said().sort()).toEqual(toasts), { timeout: 3000 });
      const roomIs = (room: string) =>
        vi.waitFor(() => expect(style().getPropertyValue('--sheet-room')).toBe(room), {
          timeout: 3000,
        });
      const underToast = `${innerHeight - 108}px`;

      it('gives up its top to one that says what went wrong, and has it back after', async () => {
        const w = await mountSheet();
        expect(style().getPropertyValue('--sheet-room')).toBe('92dvh');
        const id = toast('It failed');
        await roomIs(underToast);
        toast.dismiss(id);
        await roomIs('92dvh');
        w.unmount();
      });

      it('takes away what was said of the record before, and leaves a failure', async () => {
        untilNextSheet(toast('Recorded'));
        toast('It failed');
        await drawn('It failed', 'Recorded');
        const w = await mountSheet();
        await drawn('It failed');
        w.unmount();
      });

      it('stands under a failure that was there before it, and rises once that has gone', async () => {
        toast('It failed', { duration: 600 });
        await drawn('It failed');
        /* Under the pointer its time stands still, so it cannot go before it has been seen. */
        const toasts = document.querySelector('[data-sonner-toaster]')!;
        toasts.dispatchEvent(new MouseEvent('mouseenter'));
        const w = await mountSheet();
        await roomIs(underToast);
        toasts.dispatchEvent(new MouseEvent('mouseleave'));
        await roomIs('92dvh');
        w.unmount();
      });

      it('is not left low by one that was on its way out as it opened', async () => {
        untilNextSheet(toast('Recorded'));
        await drawn('Recorded');
        const w = await mountSheet();
        for (let i = 0; i < 10; i++) {
          expect(style().getPropertyValue('--sheet-room')).toBe('92dvh');
          await frames();
        }
        w.unmount();
      });

      /* The toaster marks one as leaving in a frame, and a busy machine is slow with those. */
      it('nor lowered for a moment where frames are slow', async () => {
        untilNextSheet(toast('Recorded'));
        await drawn('Recorded');
        vi.stubGlobal('requestAnimationFrame', (then: FrameRequestCallback) =>
          setTimeout(() => then(performance.now()), 200),
        );
        const w = await mountSheet();
        const rooms = new Set<string>();
        for (let i = 0; i < 45; i++) {
          rooms.add(style().getPropertyValue('--sheet-room'));
          await new Promise((done) => setTimeout(done, 20));
        }
        w.unmount();
        expect([...rooms]).toEqual(['92dvh']);
      });
    });

    it('does not take a pinch for a keyboard', async () => {
      const w = await mountSheet();
      room.scale = 2;
      await keyboard(400);
      expect(style().getPropertyValue('--sheet-under')).toBe('0px');
      w.unmount();
    });

    it('scrolls as one, button and all, where the button would take half of it', async () => {
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        return this.dataset.slot === 'quick-action-footer' ? 120 : 0;
      });
      const w = await mountSheet();
      const whole = () => panel()!.getAttribute('data-whole');
      expect(whole()).toBeNull();
      await keyboard(innerHeight - 200);
      expect(whole()).toBe('');
      await keyboard(0);
      expect(whole()).toBeNull();
      w.unmount();
    });
  });

  it('opens a single-purpose sheet with the cursor in the amount', async () => {
    const w = await mountSheet({ amount: '', types: [] });
    await flushPromises();
    const input = panel()!.querySelector<HTMLInputElement>(
      '[data-slot="quick-action-amount"] input',
    )!;
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('inputmode')).toBe('decimal');
    w.unmount();
  });

  /* Empty, the amount is still a place to write: an edge, and the sign it is counted in. */
  it('shows where the amount goes and in what, before anything is typed', async () => {
    const w = await mountSheet({ amount: '' });
    const field = panel()!.querySelector('[data-slot="quick-action-amount"]')!;
    expect(field.className).toContain('border-input');
    expect(field.querySelector('[data-slot="amount-lead"]')!.textContent).toBe('₽');
    expect(field.querySelector('label')!.textContent).toContain('Сумма');
    await w.setProps({ code: 'USDT' });
    expect(field.querySelector('[data-slot="amount-lead"]')!.textContent).toBe('USDT');
    await w.setProps({ code: '' });
    expect(field.querySelector('[data-slot="amount-lead"]')).toBeNull();
    w.unmount();
  });

  /*
   * Choosing the account brings the currency in. Vue used to move the input to
   * make room for the sign, and a moved input loses the cursor and the keys.
   */
  it('says the currency is the account’s until it is known, and never moves the field', async () => {
    const w = mount(QuickActionSheet, {
      props: { ...props, amount: '', code: '', codeHint: 'в валюте счёта', locale: 'ru' },
      attachTo: document.body,
    });
    await nextTick();
    const hint = () => panel()!.querySelector('[data-slot="amount-code-hint"]');
    const label = () => panel()!.querySelector('[data-slot="quick-action-amount"] label')!;
    expect(hint()?.textContent).toContain('в валюте счёта');
    expect(label().contains(hint())).toBe(true);
    expect(label().textContent).toContain('в валюте счёта');
    const input = panel()!.querySelector('[data-slot="money-input"]')!;
    const watcher = new MutationObserver(() => {});
    watcher.observe(panel()!, { childList: true, subtree: true });
    await w.setProps({ code: 'GEL', showCode: true });
    const removed = watcher.takeRecords().flatMap((record) => [...record.removedNodes]);
    watcher.disconnect();
    expect(removed.some((node) => node.contains(input))).toBe(false);
    expect(hint()).toBeNull();
    expect(label().textContent).toContain('GEL');
    expect(panel()!.querySelector('[data-slot="amount-lead"]')).not.toBeNull();
    w.unmount();
  });

  /* The code follows the number by the rule of every amount: where the sign is not enough. */
  it('adds the code only where the sign does not tell the currency', async () => {
    const w = mount(QuickActionSheet, {
      props: { ...props, amount: '', code: 'EUR', locale: 'ru' },
      attachTo: document.body,
    });
    await nextTick();
    const tail = () =>
      panel()!.querySelector('[data-slot="amount-tail"]')?.textContent?.trim() ?? null;
    expect(tail()).toBeNull();
    await w.setProps({ code: 'GEL' });
    expect(tail()).toBe('GEL');
    await w.setProps({ code: 'EUR', showCode: true });
    expect(tail()).toBe('EUR');
    /* And is heard with the field either way. */
    expect(panel()!.querySelector('label')!.textContent).toContain('EUR');
    w.unmount();
  });

  /* The kinds stay where they are: what one of them has to say goes under them, not over (TASK-178). */
  it('keeps the kinds above the words of a kind, and the sheet at one height for all', async () => {
    const w = await mountSheet({ description: 'Для того, что повторяется' });
    const kinds = panel()!.querySelector('[data-slot="kind-picker"]')!;
    const words = document.getElementById(panel()!.getAttribute('aria-describedby')!)!;
    expect(kinds.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((panel() as HTMLElement).dataset.kinds).toBe('');
    await w.setProps({ types: [] });
    expect((panel() as HTMLElement).dataset.kinds).toBeUndefined();
    w.unmount();
  });

  describe('when the kind is changed and another sheet takes its place', () => {
    const host = {
      components: { QuickActionSheet },
      setup: () => ({ ...provideSheetSwitch() }),
      data: () => ({ open: false, type: 'expense' }),
      methods: {
        show(this: { open: boolean; opened: () => void }) {
          this.opened();
          this.open = true;
        },
      },
      template: `
        <div>
          <button data-test="trigger" @click="show">плюс</button>
          <QuickActionSheet v-for="kind in [type]" :key="kind" v-bind="$attrs" :type="kind" :open="open"
            @update:open="open = $event" @update:type="type = $event" />
        </div>`,
    };
    const up = async () => {
      const w = mount(host, {
        attrs: { ...props, open: undefined, type: undefined },
        attachTo: document.body,
      });
      (w.get('[data-test="trigger"]').element as HTMLElement).focus();
      await w.get('[data-test="trigger"]').trigger('click');
      await flushPromises();
      return w;
    };
    const settled = async () => {
      await flushPromises();
      await new Promise((r) => setTimeout(r, 5));
      await flushPromises();
    };
    const kind = (value: string) =>
      new DOMWrapper(panel()!.querySelector<HTMLElement>(`[data-value="${value}"]`)!);

    it('is typed into at once after a tap', async () => {
      const w = await up();
      await kind('income').trigger('pointerdown');
      await kind('income').trigger('click');
      await settled();
      expect(kind('income').attributes('aria-checked')).toBe('true');
      expect((document.activeElement as HTMLElement).dataset.slot).toBe('money-input');
      w.unmount();
    });

    it('leaves whoever moves by the arrows on the kinds', async () => {
      const w = await up();
      (kind('expense').element as HTMLElement).focus();
      await kind('expense').trigger('keydown', { key: 'ArrowRight' });
      await settled();
      expect(document.activeElement).toBe(kind('income').element);
      w.unmount();
    });

    /* It stands where the other one stood: nothing slides up a second time. */
    it('is there from its first frame', async () => {
      const w = await up();
      await kind('income').trigger('click');
      await nextTick();
      expect((panel() as HTMLElement).style.opacity).not.toBe('0');
      w.unmount();
    });

    it('still gives the focus back to whatever opened the first', async () => {
      const w = await up();
      await kind('income').trigger('click');
      await settled();
      panel()!.querySelector<HTMLElement>('[data-slot="quick-action-close"]')!.click();
      await settled();
      expect(document.activeElement).toBe(w.get('[data-test="trigger"]').element);
      w.unmount();
    });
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
