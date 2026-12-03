import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { defineComponent, h, type VNode } from 'vue';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '../src/components/ui/sheet';

/*
 * The sheet every screen of the app opens is this one, so what a screen reader
 * hears from its frame is said here once: the name of the cross, and whether
 * the dialog points at a description.
 */
let warn: MockInstance<typeof console.warn>;
let w: VueWrapper | undefined;

beforeEach(() => {
  /* Reka warns from its own mount, so the spy has to be in place first. */
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  /* Torn down here rather than on a test's last line, which a failed assertion never reaches. */
  w?.unmount();
  w = undefined;
  warn.mockRestore();
  /* The portal's markup stays in the body after its component unmounts. */
  document.body.innerHTML = '';
});

async function mountSheet(content: Record<string, unknown>, children: () => VNode[]) {
  w = mount(
    defineComponent({
      setup: () => () =>
        h(Sheet, { open: true }, () => h(SheetContent, { side: 'bottom', ...content }, children)),
    }),
    { attachTo: document.body },
  );
  await flushPromises();
  return document.body.querySelector('[role="dialog"]')!;
}

const close = () => document.body.querySelector('[data-slot="sheet-close"]')!;

describe('SheetContent', () => {
  it('names its cross in English when nobody says otherwise', async () => {
    await mountSheet({ 'aria-describedby': undefined }, () => [h(SheetTitle, () => 'Period')]);
    expect(close().textContent?.trim()).toBe('Close');
  });

  /* The app speaks Russian, and the cross's name is the one word of the frame it hears. */
  it('names its cross in the words it is given', async () => {
    await mountSheet({ 'aria-describedby': undefined, closeLabel: 'Закрыть' }, () => [
      h(SheetTitle, () => 'Период'),
    ]);
    expect(close().textContent?.trim()).toBe('Закрыть');
  });

  /*
   * A sheet with nothing to describe says so with `aria-describedby` handed over
   * as undefined: the dialog then points at nothing, not at reka's id for a
   * description that never renders, and reka stays quiet about it.
   */
  it('points at no description when told there is none, and reka does not warn', async () => {
    const dialog = await mountSheet({ 'aria-describedby': undefined }, () => [
      h(SheetTitle, () => 'Период'),
    ]);
    expect(dialog.hasAttribute('aria-describedby')).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('points at its description when it has one', async () => {
    const dialog = await mountSheet({}, () => [
      h(SheetTitle, () => 'Ручной курс'),
      h(SheetDescription, () => 'Курс к доллару на дату'),
    ]);
    const describedBy = dialog.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent?.trim()).toBe(
      'Курс к доллару на дату',
    );
    expect(warn).not.toHaveBeenCalled();
  });

  /*
   * The positive control for the two `not.toHaveBeenCalled` above: a sheet that
   * neither renders a description nor says it has none is the case reka warns
   * about, so a spy that hears nothing here would prove nothing there.
   */
  it('lets reka warn about a sheet that neither describes itself nor says it has nothing to say', async () => {
    await mountSheet({}, () => [h(SheetTitle, () => 'Период')]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Missing `Description`'));
  });
});
