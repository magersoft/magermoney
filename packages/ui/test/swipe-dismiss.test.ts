/* eslint-disable vue/one-component-per-file -- the stand-in sheet and its host are fixtures. */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { defineComponent, h, nextTick, ref, toHandlers } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import QuickActionSheet from '../src/components/quick-action/QuickActionSheet.vue';
import { Sheet as SheetRoot, SheetContent, SheetTitle } from '../src/components/ui/sheet';
import {
  SWIPE_DISTANCE,
  SWIPE_VELOCITY,
  swipeOutcome,
} from '../src/components/swipe-dismiss/swipe';
import { useSwipeDismiss } from '../src/components/swipe-dismiss/use-swipe-dismiss';
import { useWritten } from '../src/components/swipe-dismiss/use-written';

describe('swipe arithmetic', () => {
  it('closes a sheet dragged far enough, whatever the speed', () => {
    expect(swipeOutcome({ distance: SWIPE_DISTANCE, velocity: 0, height: 800 })).toBe('dismiss');
    expect(swipeOutcome({ distance: SWIPE_DISTANCE - 1, velocity: 0, height: 800 })).toBe('settle');
  });

  it('asks a short sheet for a third of its height rather than the full distance', () => {
    expect(swipeOutcome({ distance: 90, velocity: 0, height: 240 })).toBe('dismiss');
    expect(swipeOutcome({ distance: 70, velocity: 0, height: 240 })).toBe('settle');
  });

  it('closes on a flick, but not on a flick that barely moved', () => {
    expect(swipeOutcome({ distance: 30, velocity: SWIPE_VELOCITY, height: 800 })).toBe('dismiss');
    expect(swipeOutcome({ distance: 8, velocity: SWIPE_VELOCITY * 3, height: 800 })).toBe('settle');
  });

  it('never closes on an upward drag', () => {
    expect(swipeOutcome({ distance: -300, velocity: 5, height: 800 })).toBe('settle');
  });
});

const Sheet = defineComponent({
  props: { onDismiss: { type: Function, required: true } },
  setup(props) {
    const swipe = useSwipeDismiss(() => props.onDismiss());
    return () =>
      h('div', { ...toHandlers(swipe), 'data-testid': 'sheet' }, [
        h('p', 'body'),
        h('textarea', { 'data-testid': 'note' }),
      ]);
  },
});

const at = (clientY: number, clientX = 0) => ({ touches: [{ clientY, clientX }] });
function touchEvent(type: string, target: Element, clientY?: number, clientX = 0) {
  const e = Object.assign(
    new Event(type, { bubbles: true, cancelable: true }),
    clientY === undefined ? { touches: [] } : at(clientY, clientX),
  );
  target.dispatchEvent(e);
  return e;
}

describe('useSwipeDismiss', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function drag(target: Element, to: number, x = 0) {
    touchEvent('touchstart', target, 0);
    touchEvent('touchmove', target, to / 2, x / 2);
    const move = touchEvent('touchmove', target, to, x);
    touchEvent('touchend', target);
    vi.runAllTimers();
    return move;
  }

  /* The listeners go on once the sheet is in the document, a tick after mount. */
  async function mountSheet(onDismiss: () => void) {
    const w = mount(Sheet, { props: { onDismiss }, attachTo: document.body });
    await nextTick();
    return w;
  }

  it('closes the sheet when it is dragged down far enough', async () => {
    const onDismiss = vi.fn();
    const w = await mountSheet(onDismiss);
    const move = drag(w.get('p').element, 400);

    expect(move.defaultPrevented).toBe(true);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    w.unmount();
  });

  it('follows the finger while it drags, and settles back when let go short', async () => {
    const onDismiss = vi.fn();
    const w = await mountSheet(onDismiss);
    const sheet = w.get('[data-testid="sheet"]').element as HTMLElement;
    const p = w.get('p').element;

    touchEvent('touchstart', p, 0);
    touchEvent('touchmove', p, 20);
    expect(sheet.style.transform).toBe('translate3d(0, 20px, 0)');

    touchEvent('touchend', p);
    vi.runAllTimers();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(sheet.style.transform).toBe('');
    w.unmount();
  });

  /**
   * A sheet as the app has them: a grip and a name, fields that scroll under
   * them, a button below. Anything typed is only in the sheet, and closing it
   * loses that.
   */
  describe('over a form', () => {
    const Form = defineComponent({
      props: { onDismiss: { type: Function, required: true } },
      setup(props) {
        const written = useWritten();
        const swipe = useSwipeDismiss(() => props.onDismiss(), { written: written.any });
        return () =>
          h('div', { ...toHandlers(swipe), ...toHandlers(written.on), id: 'sheet' }, [
            h('div', { id: 'grip', 'data-slot': 'sheet-grip' }),
            h('header', [h('h2', { id: 'name' }, 'Новая операция')]),
            h('div', { id: 'body', style: 'overflow-y: auto' }, [
              h('label', { id: 'around' }, [h('span', { id: 'caption' }, 'Сумма'), h('input')]),
              h('div', { 'data-field-shell': '', id: 'shell' }, [
                h('span', { id: 'shell-caption' }, 'Заметка'),
                h('textarea'),
              ]),
              h('label', { id: 'tick-row' }, [h('input', { type: 'checkbox', id: 'tick' })]),
              h('input', { type: 'search', id: 'search' }),
              h('div', { 'data-slot': 'hidden-field', id: 'hidden' }, '•••'),
              h('button', { id: 'fill', onClick: () => (find('#around input').value = '500') }),
              h('p', { id: 'gap' }, 'body'),
            ]),
            h('footer', { id: 'foot' }, 'save'),
          ]);
      },
    });
    const find = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
    const type = (selector: string, value: string) => {
      find(selector).value = value;
      find(selector).dispatchEvent(new Event('input', { bubbles: true }));
    };
    /** Not fast: a finger that has gone `to` px in half a second. */
    function slowly(selector: string, to: number, ms = 500) {
      const go = (kind: string, y: number | undefined, at: number) => {
        const e = Object.assign(
          new Event(kind, { bubbles: true, cancelable: true }),
          y === undefined ? { touches: [] } : { touches: [{ clientY: y, clientX: 0 }] },
        );
        Object.defineProperty(e, 'timeStamp', { value: at });
        find(selector).dispatchEvent(e);
      };
      go('touchstart', 0, 1000);
      for (let i = 1; i <= 10; i++) go('touchmove', (to * i) / 10, 1000 + (ms * i) / 10);
      go('touchend', undefined, 1000 + ms);
      vi.runAllTimers();
    }

    let dismissed: ReturnType<typeof vi.fn<() => void>>;
    let w: ReturnType<typeof mount>;
    beforeEach(async () => {
      dismissed = vi.fn<() => void>();
      w = mount(Form, { props: { onDismiss: dismissed }, attachTo: document.body });
      await nextTick();
      /* Vue passes over an event that is no later than its listener, and the clock stands still here. */
      vi.advanceTimersByTime(1);
      // A tall sheet, 120px is what closes it, and the finger is far from its top.
      find('#sheet').getBoundingClientRect = () => new DOMRect(0, -300, 390, 700);
    });
    afterEach(() => w.unmount());
    const scrolled = (top: number) => {
      for (const [key, value] of Object.entries({
        scrollHeight: 2000,
        clientHeight: 500,
        scrollTop: top,
      }))
        Object.defineProperty(find('#body'), key, { value, configurable: true });
    };

    it.each([
      '#around input',
      '#caption',
      '#shell textarea',
      '#shell-caption',
      '#search',
      '#hidden',
    ])('leaves a drag that starts on a field to the field: %s', (from) => {
      slowly(from, 400);
      expect(dismissed).not.toHaveBeenCalled();
      expect(find('#sheet').style.transform).toBe('');
    });

    it.each(['#grip', '#name', '#gap', '#tick-row', '#foot'])(
      'closes as ever from anywhere else while nothing is typed: %s',
      (from) => {
        slowly(from, 150);
        expect(dismissed).toHaveBeenCalledTimes(1);
      },
    );

    it('closes on a flick while nothing is typed', () => {
      slowly('#gap', 40, 50);
      expect(dismissed).toHaveBeenCalledTimes(1);
    });

    it('is not closed from its button while its fields are scrolled', () => {
      scrolled(300);
      slowly('#foot', 400);
      slowly('#gap', 400);
      expect(dismissed).not.toHaveBeenCalled();
      slowly('#name', 400);
      expect(dismissed).toHaveBeenCalledTimes(1);
    });

    describe('with something typed', () => {
      it.each(['#gap', '#tick-row', '#foot'])(
        'keeps it, however far the finger goes from %s',
        (from) => {
          type('#around input', '4567');
          slowly(from, 400);
          expect(dismissed).not.toHaveBeenCalled();
          expect(find('#sheet').style.transform).toBe('');
        },
      );

      it.each(['#grip', '#name'])('still closes when it is pulled down by %s', (from) => {
        type('#around input', '4567');
        slowly(from, 150);
        expect(dismissed).toHaveBeenCalledTimes(1);
      });

      /* The grip is 4px high: a finger that means it lands beside it. */
      it('is held by the strip along its top as well', () => {
        type('#around input', '4567');
        find('#sheet').getBoundingClientRect = () => new DOMRect(0, -30, 390, 700);
        slowly('#gap', 150);
        expect(dismissed).toHaveBeenCalledTimes(1);
      });

      it('counts an amount that a button has put in', () => {
        find('#fill').dispatchEvent(new Event('pointerdown', { bubbles: true }));
        find('#fill').click();
        vi.runAllTimers();
        slowly('#gap', 400);
        expect(dismissed).not.toHaveBeenCalled();
      });

      it('does not count what stood there before anyone wrote', () => {
        find('#around input').value = '500';
        find('#gap').dispatchEvent(new Event('pointerdown', { bubbles: true }));
        find('#gap').click();
        vi.runAllTimers();
        slowly('#gap', 150);
        expect(dismissed).toHaveBeenCalledTimes(1);
      });

      it('takes a flick for a slip, also by the grip', () => {
        type('#shell textarea', 'milk');
        slowly('#grip', 40, 50);
        expect(dismissed).not.toHaveBeenCalled();
        expect(find('#sheet').style.transform).toBe('');
      });

      it('is a sheet like any other once it is all erased', () => {
        type('#around input', '4567');
        type('#around input', '');
        slowly('#gap', 150);
        expect(dismissed).toHaveBeenCalledTimes(1);
      });

      /* «+» keeps what is typed under one kind while another is looked at. */
      it('remembers what was typed when the sheet itself empties the field', () => {
        type('#around input', '4567');
        find('#around input').value = '';
        slowly('#gap', 400);
        expect(dismissed).not.toHaveBeenCalled();
      });

      /* Hiding the amounts takes the field away, and leaves the draft. */
      it('remembers what was typed in a field that is not there now', () => {
        type('#around input', '4567');
        find('#around input').remove();
        slowly('#gap', 400);
        expect(dismissed).not.toHaveBeenCalled();
      });

      it.each([
        ['a search', '#search', 'milk'],
        ['a tick', '#tick', 'on'],
      ])('does not count %s, which nobody would miss', (_, field, value) => {
        type(field, value);
        slowly('#gap', 150);
        expect(dismissed).toHaveBeenCalledTimes(1);
      });
    });
  });

  /* A palm, or the start of a pinch: the drag is over, and a sheet left halfway down would stay there. */
  it('settles back when a second finger comes down on the drag', async () => {
    const onDismiss = vi.fn();
    const w = await mountSheet(onDismiss);
    const sheet = w.get('[data-testid="sheet"]').element as HTMLElement;
    const p = w.get('p').element;

    touchEvent('touchstart', p, 0);
    touchEvent('touchmove', p, 200);
    expect(sheet.style.transform).toBe('translate3d(0, 200px, 0)');
    p.dispatchEvent(
      Object.assign(new Event('touchstart', { bubbles: true, cancelable: true }), {
        touches: [
          { clientY: 200, clientX: 0 },
          { clientY: 300, clientX: 90 },
        ],
      }),
    );
    touchEvent('touchend', p, 200);
    touchEvent('touchend', p);
    vi.runAllTimers();
    expect(sheet.style.transform).toBe('');
    expect(sheet.style.transition).toBe('');
    expect(onDismiss).not.toHaveBeenCalled();
    w.unmount();
  });

  it('is not dragged by two fingers that came down together', async () => {
    const onDismiss = vi.fn();
    const w = await mountSheet(onDismiss);
    const sheet = w.get('[data-testid="sheet"]').element as HTMLElement;
    const p = w.get('p').element;
    const both = (type: string, y: number) =>
      p.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
          touches: [
            { clientY: y, clientX: 0 },
            { clientY: y + 90, clientX: 90 },
          ],
        }),
      );

    both('touchstart', 0);
    both('touchmove', 200);
    both('touchmove', 400);
    expect(sheet.style.transform).toBe('');
    touchEvent('touchend', p);
    vi.runAllTimers();
    expect(onDismiss).not.toHaveBeenCalled();
    w.unmount();
  });

  /* A call, a system gesture: the phone took the finger away, the person did not let go. */
  it('settles back when the phone takes the finger away, however far it had gone', async () => {
    const onDismiss = vi.fn();
    const w = await mountSheet(onDismiss);
    const sheet = w.get('[data-testid="sheet"]').element as HTMLElement;
    const p = w.get('p').element;

    touchEvent('touchstart', p, 0);
    touchEvent('touchmove', p, 200);
    touchEvent('touchmove', p, 400);
    touchEvent('touchcancel', p);
    vi.runAllTimers();
    expect(sheet.style.transform).toBe('');
    expect(onDismiss).not.toHaveBeenCalled();
    w.unmount();
  });

  /* Caught on its way back: the end of the first settling must not touch the second drag. */
  it('is still the finger’s when it is caught while settling back', async () => {
    const w = await mountSheet(vi.fn());
    const sheet = w.get('[data-testid="sheet"]').element as HTMLElement;
    const p = w.get('p').element;

    touchEvent('touchstart', p, 0);
    touchEvent('touchmove', p, 20);
    touchEvent('touchend', p);
    vi.advanceTimersByTime(100);
    touchEvent('touchstart', p, 0);
    touchEvent('touchmove', p, 30);
    vi.advanceTimersByTime(1000);
    expect(sheet.style.transition).toBe('none');
    expect(sheet.style.transform).toBe('translate3d(0, 30px, 0)');
    w.unmount();
  });

  it('leaves a sideways drag alone', async () => {
    const onDismiss = vi.fn();
    const w = await mountSheet(onDismiss);
    const move = drag(w.get('p').element, 60, 300);

    expect(move.defaultPrevented).toBe(false);
    expect(onDismiss).not.toHaveBeenCalled();
    w.unmount();
  });

  it('leaves a drag inside a text field to the field', async () => {
    const onDismiss = vi.fn();
    const w = await mountSheet(onDismiss);
    drag(w.get('[data-testid="note"]').element, 400);

    expect(onDismiss).not.toHaveBeenCalled();
    w.unmount();
  });

  it('scrolls a sheet that is scrolled down instead of closing it', async () => {
    const onDismiss = vi.fn();
    const w = await mountSheet(onDismiss);
    const sheet = w.get('[data-testid="sheet"]').element as HTMLElement;
    sheet.style.overflowY = 'auto';
    Object.defineProperty(sheet, 'scrollHeight', { value: 2000 });
    Object.defineProperty(sheet, 'clientHeight', { value: 500 });
    Object.defineProperty(sheet, 'scrollTop', { value: 300 });

    const move = drag(w.get('p').element, 400);
    expect(move.defaultPrevented).toBe(false);
    expect(onDismiss).not.toHaveBeenCalled();
    w.unmount();
  });
});

describe('the sheets the app is built from', () => {
  let warn: MockInstance<typeof console.warn>;
  beforeEach(() => {
    vi.useFakeTimers();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    warn.mockRestore();
    /* jsdom keeps a portal's markup after its component unmounts. */
    document.body.innerHTML = '';
  });

  function swipe(target: Element) {
    touchEvent('touchstart', target, 0);
    touchEvent('touchmove', target, 200);
    touchEvent('touchmove', target, 400);
    touchEvent('touchend', target);
    vi.runAllTimers();
  }

  const mountSide = async (side: 'bottom' | 'right') => {
    const w = mount(
      defineComponent({
        setup() {
          const open = ref(true);
          return () =>
            h(
              SheetRoot,
              { open: open.value, 'onUpdate:open': (v: boolean) => (open.value = v) },
              () =>
                /* No description, so the dialog is told it has none, as every such sheet in the app is. */
                h(SheetContent, { side, 'aria-describedby': undefined }, () => [
                  h(SheetTitle, () => 'Период'),
                  h('p', { 'data-testid': 'inside' }, 'body'),
                ]),
            );
        },
      }),
      { attachTo: document.body },
    );
    await flushPromises();
    /* A sheet built the way the app builds one is one reka has nothing to say about. */
    expect(warn).not.toHaveBeenCalled();
    return w;
  };

  it('closes a bottom sheet dragged down, and shows the grip that says it can be', async () => {
    const w = await mountSide('bottom');
    expect(document.querySelector('[data-slot="sheet-grip"]')).not.toBeNull();

    swipe(document.querySelector('[data-testid="inside"]')!);
    await flushPromises();
    expect(document.querySelector('[data-slot="sheet-content"]')).toBeNull();
    w.unmount();
  });

  it('leaves a side sheet to its own exits', async () => {
    const w = await mountSide('right');
    expect(document.querySelector('[data-slot="sheet-grip"]')).toBeNull();

    swipe(document.querySelector('[data-testid="inside"]')!);
    await flushPromises();
    expect(document.querySelector('[data-slot="sheet-content"]')).not.toBeNull();
    w.unmount();
  });

  it('closes the quick action sheet dragged down', async () => {
    const w = mount(QuickActionSheet, {
      props: {
        open: true,
        title: 'Новая операция',
        amount: '0',
        code: 'RUB',
        amountLabel: 'Сумма',
        confirmLabel: 'Добавить',
        closeLabel: 'Закрыть',
      },
      attachTo: document.body,
    });
    await flushPromises();

    swipe(document.querySelector('[data-slot="quick-action-sheet"] header')!);
    expect(w.emitted('update:open')?.at(-1)).toEqual([false]);
    w.unmount();
  });
});
