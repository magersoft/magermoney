import { flushPromises, type VueWrapper } from '@vue/test-utils';
import { ref } from 'vue';
import { onTestFinished, vi } from 'vitest';
import { bindAmountPrivacy } from '@magermoney/ui';

/** The person's choice, for a screen mounted without the app around it. `ask` hears every «show amounts?». */
export function amountsSwitch(now = false, ask: (then?: () => void) => void = () => {}) {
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
 * Stops the clock until the test ends, for tests that compare pages. A new
 * operation offers the present minute and a journal says when a balance was
 * written, so two pages on the two sides of a minute differ with no amount in
 * it. Only `Date` stands still: timers and frames go on.
 */
export function stillClock(at = new Date()) {
  vi.setSystemTime(at);
  onTestFinished(() => void vi.useRealTimers());
}

/**
 * Waits until the answers that have come are on the page. Queries tell of an
 * answer through a zero timer, which `flushPromises` alone may or may not
 * outrun. Timers of one length go in turn, so this one is after theirs.
 */
export async function settled() {
  await flushPromises();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await flushPromises();
}

/**
 * The same for everything in the document, sheets included. The order of
 * attributes says only which of them was set first, so it is evened out.
 */
export function wholePage() {
  const copy = document.body.cloneNode(true) as HTMLElement;
  for (const element of copy.querySelectorAll('*')) {
    const all = [...element.attributes].sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const { name } of all) element.removeAttribute(name);
    for (const attribute of all) element.setAttributeNode(attribute);
  }
  return comparable(copy.innerHTML).replace(FADING, '');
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

/*
 * `fadeUp`, and what an open sheet and the shade under it add to theirs. The
 * height a sheet was given stays in the comparison.
 */
const ARRIVING = [
  / style="(pointer-events: auto; )?opacity: [\d.e-]+; transform: (translateY\([\d.e-]+px\)|none);(?<room> --sheet-under: \d+px; --sheet-room: [\w.]+;)?( pointer-events: auto;)?"/g,
  / style="pointer-events: auto; opacity: [\d.e-]+;"/g,
];
/* `fade` alone: what a sheet swaps inside itself comes in with it. */
const FADING = / style="opacity: [\d.e-]+;"/g;
function comparable(html: string) {
  if (!vi.getMockedSystemTime())
    throw new Error('Pages are compared under a stopped clock: call stillClock() first');
  return ARRIVING.reduce(
    (left, style) => left.replace(style, (...found) => found.at(-1)?.room ?? ''),
    html.replace(/\b(SVG\w+|(reka-[\w-]*|v)-\d+(-\d+)*)\b/g, 'id'),
  );
}
