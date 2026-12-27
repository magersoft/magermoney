import type { VueWrapper } from '@vue/test-utils';
import { ref } from 'vue';
import { vi } from 'vitest';
import { bindAmountPrivacy } from '@magermoney/ui';

/** The person's choice, for a screen mounted without the app around it. `ask` hears each question to show amounts. */
export function amountsSwitch(now = false, ask: () => void = () => {}) {
  const hidden = ref(now);
  bindAmountPrivacy({
    hidden: () => hidden.value,
    label: () => 'Сумма скрыта',
    reveal: () => '',
    ask,
  });
  return hidden;
}

/** A width, so the relief draws: happy-dom measures everything as nothing. */
export function giveWidth(width = 390, height = 220) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private tell: (entries: unknown[]) => void) {}
      observe() {
        this.tell([{ contentRect: { width, height } }]);
      }
      unobserve() {}
      disconnect() {}
    },
  );
}

/**
 * The whole page as text, attributes and geometry, without the ids a component
 * counts up. Hidden, two sets of amounts have to give the same one: the size,
 * the sign, the order and the share of an amount all give it away.
 *
 * How far a block has faded in is left out too: `fadeUp` runs on real frames,
 * so it says how fast the machine was between two mounts. Only that style, as
 * a whole: any other one stays, an amount can be drawn with it.
 */
export const page = (wrapper: VueWrapper) => comparable(wrapper.html());

/** The same for all that is on the screen, with the sheets and questions that sit in the body and what the fields hold. */
export const screen = () =>
  comparable(document.body.innerHTML) +
  [...document.querySelectorAll('input, textarea')]
    .map((field) => (field as HTMLInputElement).value)
    .join('|');

/* `fadeUp`, and what an open sheet and the shade under it add to theirs. */
const ARRIVING = [
  / style="(pointer-events: auto; )?opacity: [\d.e-]+; transform: (translateY\([\d.e-]+px\)|none);( pointer-events: auto;)?"/g,
  / style="pointer-events: auto; opacity: [\d.e-]+;"/g,
];
const comparable = (html: string) =>
  ARRIVING.reduce(
    (left, style) => left.replace(style, ''),
    html.replace(/\b(SVG\w+|(reka-[\w-]*|v)-\d+(-\d+)*)\b/g, 'id'),
  );
