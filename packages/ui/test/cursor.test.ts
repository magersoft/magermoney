import { nextTick, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import CountrySelect from '../src/components/country-select/CountrySelect.vue';
import CurrencySelect from '../src/components/currency-select/CurrencySelect.vue';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '../src/components/ui/alert-dialog';
import {
  focusFirstInvalid,
  focusField,
  InputRow,
  provideSheetSwitch,
  QuickActionSheet,
  Sheet,
  SheetContent,
  SheetTitle,
} from '../src/index';

/*
 * On a phone a cursor put in a field by the app brings the keyboard up over the
 * sheet that has just come (TASK-179). So by touch nothing but a tap on a field
 * puts it there, and these fail as soon as anything else does.
 */
const pointer = (touch: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: touch && query === '(pointer: coarse)',
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
beforeEach(() => pointer(true));
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

/** The press itself, before the browser moves the focus to what was pressed. */
function down(selector: string) {
  const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  find(selector).dispatchEvent(event);
  return event;
}
const settled = async () => {
  await flushPromises();
  await new Promise((r) => setTimeout(r, 5));
  await flushPromises();
};
const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const at = () => document.activeElement as HTMLElement;
/** Every field the focus has been in, however short. */
function watchFields() {
  const been: string[] = [];
  const see = (e: FocusEvent) => {
    const el = e.target as HTMLElement;
    if (el.matches('input, textarea')) been.push(el.outerHTML.slice(0, 80));
  };
  document.addEventListener('focusin', see);
  return { been, stop: () => document.removeEventListener('focusin', see) };
}

const KINDS = [
  { value: 'expense', label: 'Расход' },
  { value: 'income', label: 'Доход' },
];
const host = {
  components: { QuickActionSheet },
  setup: () => ({ ...provideSheetSwitch(), KINDS }),
  data: () => ({ open: false, type: 'expense', amount: '' }),
  methods: {
    show(this: { open: boolean; opened: () => void }) {
      this.opened();
      this.open = true;
    },
  },
  template: `
    <div>
      <button data-test="trigger" @click="show">плюс</button>
      <QuickActionSheet v-for="kind in [type]" :key="kind" :title="'Новая: ' + kind" :type="kind"
        :types="KINDS" :open="open" v-model:amount="amount" amount-label="Сумма" code="USD"
        confirm-label="Записать" close-label="Закрыть" enter-saves
        @update:open="open = $event" @update:type="type = $event" />
    </div>`,
};
async function sheet(focused = false) {
  const w = mount(host, { attachTo: document.body });
  /* Safari gives a button no focus for a tap; the others do. */
  if (focused) (w.get('[data-test="trigger"]').element as HTMLElement).focus();
  await w.get('[data-test="trigger"]').trigger('click');
  await settled();
  return w;
}
const amount = () => find<HTMLInputElement>('[data-slot="quick-action-amount"] input');
async function toKind(value: string) {
  const kind = find(`[data-value="${value}"]`);
  kind.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  kind.click();
  await settled();
}

describe('by touch', () => {
  it('a sheet opens on its name and in no field, and closes back to what was tapped', async () => {
    const seen = watchFields();
    const w = await sheet();
    expect(at().textContent?.trim()).toBe('Новая: expense');
    expect(at().getAttribute('data-slot')).toBe('quick-action-title');
    expect(at().className).toContain('outline-none');
    find('[data-slot="quick-action-close"]').click();
    await settled();
    expect(at()).toBe(w.get('[data-test="trigger"]').element);
    expect(seen.been).toEqual([]);
    seen.stop();
    w.unmount();
  });

  it('another kind brings no keyboard with it', async () => {
    const seen = watchFields();
    const w = await sheet();
    await toKind('income');
    expect(at().textContent?.trim()).toBe('Новая: income');
    expect(seen.been).toEqual([]);
    seen.stop();
    w.unmount();
  });

  it('and one that is up stays up', async () => {
    const w = await sheet();
    amount().focus();
    await toKind('income');
    expect(at()).toBe(amount());
    w.unmount();
  });

  it('what the screen does with the amount by itself leaves the focus where it is', async () => {
    const w = await sheet();
    const name = at();
    const quick = w.getComponent(QuickActionSheet).vm as unknown as { resumeAmount(): void };
    quick.resumeAmount();
    expect(at()).toBe(name);
    /* With the keys up it goes on to the amount. */
    const other = document.createElement('input');
    find('[data-slot="quick-action-body"]').append(other);
    other.focus();
    quick.resumeAmount();
    expect(at()).toBe(amount());
    w.unmount();
  });

  it('the button that saves leaves the cursor, and the keys, in the field', async () => {
    const w = await sheet();
    amount().focus();
    expect(down('[data-slot="quick-action-confirm"]').defaultPrevented).toBe(true);
    w.unmount();
  });

  it('a sheet of choices opens on its name, whatever field it has', async () => {
    const open = ref(false);
    const w = mount(
      {
        components: { Sheet, SheetContent, SheetTitle },
        setup: () => ({ open }),
        template: `
          <input id="under" />
          <Sheet v-model:open="open">
            <SheetContent side="bottom" :aria-describedby="undefined" :show-close-button="false">
              <SheetTitle>Фильтр</SheetTitle><input id="inside" />
            </SheetContent>
          </Sheet>`,
      },
      { attachTo: document.body },
    );
    find('#under').focus();
    open.value = true;
    await settled();
    expect(at().textContent?.trim()).toBe('Фильтр');
    /* Closed, it does not bring the keys back up either. */
    const seen = watchFields();
    open.value = false;
    await settled();
    expect(seen.been).toEqual([]);
    seen.stop();
    w.unmount();
  });

  it('a question over a field gives the place back without the keyboard', async () => {
    const open = ref(false);
    const w = mount(
      {
        components: {
          AlertDialog,
          AlertDialogCancel,
          AlertDialogContent,
          AlertDialogDescription,
          AlertDialogTitle,
          InputRow,
        },
        setup: () => ({ open }),
        template: `
          <InputRow label="Название" model-value="" />
          <AlertDialog v-model:open="open">
            <AlertDialogContent>
              <AlertDialogTitle>Удалить?</AlertDialogTitle>
              <AlertDialogDescription>Насовсем</AlertDialogDescription>
              <AlertDialogCancel>Оставить</AlertDialogCancel>
            </AlertDialogContent>
          </AlertDialog>`,
      },
      { attachTo: document.body },
    );
    find('input').focus();
    open.value = true;
    await settled();
    const seen = watchFields();
    open.value = false;
    await settled();
    expect(seen.been).toEqual([]);
    /* Not nowhere: at the edge of the field, by its name. */
    expect(at()).toBe(find('[data-field-shell]'));
    seen.stop();
    w.unmount();
  });

  it.each([
    [
      'currency',
      CurrencySelect,
      {
        options: [{ code: 'EUR', kind: 'fiat', name: 'Евро' }],
        modelValue: 'EUR',
        label: 'Валюта',
      },
    ],
    [
      'country',
      CountrySelect,
      { options: [{ code: 'GE', name: 'Грузия' }], modelValue: 'GE', label: 'Страна' },
    ],
  ])('the search in the list of a %s waits to be tapped', async (what, component, props) => {
    const seen = watchFields();
    const w = mount(component as never, { props: props as never, attachTo: document.body });
    await w.get(`[data-testid="${what}-trigger"]`).trigger('click');
    await settled();
    const search = find<HTMLInputElement>('[data-slot="combobox-input"]');
    expect(seen.been).toEqual([]);
    expect(find('[data-slot="combobox-content"]').contains(at())).toBe(true);
    /* It is there to be typed in all the same. */
    expect(search.disabled).toBe(false);
    search.focus();
    expect(at()).toBe(search);
    seen.stop();
    w.unmount();
  });

  it('a press that finds a field wrong stops at its edge, and goes in while keys are up', () => {
    const w = mount(
      {
        components: { InputRow },
        template: `<div><InputRow id="a" label="Имя" model-value="" error="Нужно имя" /><input id="b" /></div>`,
      },
      { attachTo: document.body },
    );
    const scroll = vi.spyOn(find('[data-field-shell]'), 'scrollIntoView');
    focusFirstInvalid(w.element);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    expect(at()).toBe(find('[data-field-shell]'));
    find('#b').focus();
    focusFirstInvalid(w.element);
    expect(at()).toBe(find('[data-field-shell] input'));
    w.unmount();
  });

  it('brings the reason above a long list back on every press', () => {
    document.body.innerHTML = `<div data-field-shell>
      <span id="reason">Выберите счёт</span>
      <div role="listbox" aria-invalid="true" aria-describedby="reason" tabindex="0"></div>
    </div>`;
    const scroll = vi.spyOn(find('[data-field-shell]'), 'scrollIntoView');
    for (let press = 1; press <= 2; press++) {
      focusFirstInvalid(document.body);
      expect(at()).toBe(find('[role="listbox"]'));
      expect(scroll).toHaveBeenNthCalledWith(press, { block: 'start' });
    }
  });

  it('what is no field takes the focus as ever', async () => {
    document.body.innerHTML = '<button>Да</button>';
    focusField(find('button'));
    expect(at()).toBe(find('button'));
    await nextTick();
  });
});

describe('with a mouse', () => {
  beforeEach(() => pointer(false));

  it('the sheet opens on its name and a change of kind puts the cursor in the amount', async () => {
    const w = await sheet(true);
    expect(at().getAttribute('data-slot')).toBe('quick-action-title');
    await toKind('income');
    expect(at()).toBe(amount());
    find('[data-slot="quick-action-close"]').click();
    await settled();
    expect(at()).toBe(w.get('[data-test="trigger"]').element);
    w.unmount();
  });
});
