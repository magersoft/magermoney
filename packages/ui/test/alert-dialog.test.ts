import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent, h, type Component } from 'vue';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '../src/components/ui/alert-dialog';
import { buttonVariants, type ButtonVariants } from '../src/components/ui/button';

/*
 * Every confirmation the app asks — delete a balance entry, a goal, an asset,
 * sign out with writes still unsent — ends in these two buttons. The design
 * system's touch rule (`styles/index.css`) only reaches `[data-slot=button]`,
 * and these carry their own slot names, so the size is asked of them here.
 */
let w: VueWrapper | undefined;

afterEach(() => {
  /* Torn down here rather than on a test's last line, which a failed assertion never reaches. */
  w?.unmount();
  w = undefined;
  /* The portal's markup stays in the body after its component unmounts. */
  document.body.innerHTML = '';
});

async function mountButton(button: Component, size?: ButtonVariants['size']) {
  w = mount(
    defineComponent({
      setup: () => () =>
        h(AlertDialog, { open: true }, () =>
          h(AlertDialogContent, null, () => [
            h(AlertDialogTitle, () => 'Удалить запись?'),
            h(AlertDialogDescription, () => 'Её не вернуть.'),
            h(AlertDialogFooter, () => [h(button, { size }, () => 'Удалить')]),
          ]),
        ),
    }),
    { attachTo: document.body },
  );
  await flushPromises();
  return document.body.querySelector('[data-slot="alert-dialog-footer"] button')!;
}

const BUTTONS = [
  ['action', AlertDialogAction],
  ['cancel', AlertDialogCancel],
] as const;

/* Every screen of the app leaves the size unset; the rest are what a screen could pick. */
const SIZES = ([undefined, 'xs', 'sm', 'default', 'lg'] as const).map((size) => ({
  size,
  label: size ?? 'unset',
}));

/* Classes that set a box's height, with no variant in front of them. */
const heights = (classes: Iterable<string>) =>
  [...classes].filter((c) => /^(min-|max-)?h-/.test(c));

describe('AlertDialog buttons', () => {
  /*
   * A finger needs 44px whatever size the screen picked (docs/design/direction.md).
   * The confirmation is the last step before something is deleted, and both of
   * its ways out have to be easy to hit and hard to miss for each other.
   */
  describe.each(BUTTONS)('the %s button', (_, button) => {
    it.each(SIZES)('is 44px under a finger at size $label', async ({ size }) => {
      const el = await mountButton(button, size);
      expect(el.classList).toContain('pointer-coarse:min-h-11');
    });

    /*
     * A mouse needs no more than the button already is: on a wide screen the
     * dialog keeps the button's own height, so the fix reaches only the finger.
     */
    it.each(SIZES)('keeps the button height under a mouse at size $label', async ({ size }) => {
      const el = await mountButton(button, size);
      expect(heights(el.classList)).toEqual(heights(buttonVariants({ size }).split(' ')));
    });
  });
});
