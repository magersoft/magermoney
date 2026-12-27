import type { VueWrapper } from '@vue/test-utils';
import { ref } from 'vue';
import { vi } from 'vitest';
import { bindAmountPrivacy } from '@magermoney/ui';

/** The person's choice, for a screen mounted without the app around it. */
export function amountsSwitch(now = false) {
  const hidden = ref(now);
  bindAmountPrivacy({
    hidden: () => hidden.value,
    label: () => 'Сумма скрыта',
    reveal: () => '',
    ask: () => {},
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
export const page = (wrapper: VueWrapper) =>
  wrapper
    .html()
    .replace(/\b(SVG\w+|(reka-[\w-]*|v)-\d+(-\d+)*)\b/g, 'id')
    .replace(/ style="opacity: [\d.e-]+; transform: (translateY\([\d.e-]+px\)|none);"/g, '');
