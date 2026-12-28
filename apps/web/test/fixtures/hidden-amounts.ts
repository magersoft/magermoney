import { flushPromises, type VueWrapper } from '@vue/test-utils';
import { MotionGlobalConfig } from 'motion-v';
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
      observe(element: Element) {
        const contentRect = element.classList.contains('relief-sample')
          ? { width: 12, height: 14 }
          : { width, height };
        this.tell([{ contentRect }]);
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
 *
 * Motion lands at once for the same reason. How far a block has faded in says
 * how fast the machine was, and leaving that style out of the comparison would
 * leave out an amount drawn with it too.
 */
export function stillClock(at = new Date()) {
  vi.setSystemTime(at);
  MotionGlobalConfig.skipAnimations = true;
  onTestFinished(() => {
    vi.useRealTimers();
    MotionGlobalConfig.skipAnimations = false;
  });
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
  return comparable(copy.innerHTML);
}

/**
 * The whole page as text, attributes and geometry, without the ids a component
 * counts up. Hidden, two sets of amounts have to give the same one: the size,
 * the sign, the order and the share of an amount all give it away.
 */
export const page = (wrapper: VueWrapper) => comparable(wrapper.html());

/** The same for all that is on the screen, with the sheets and questions that sit in the body and what the fields hold. */
export const screen = () =>
  comparable(document.body.innerHTML) +
  [...document.querySelectorAll('input, textarea')]
    .map((field) => (field as HTMLInputElement).value)
    .join('|');

function comparable(html: string) {
  if (!vi.getMockedSystemTime() || !MotionGlobalConfig.skipAnimations)
    throw new Error('Pages are compared under a stopped clock: call stillClock() first');
  return html.replace(/\b(SVG\w+|(reka-[\w-]*|v)-\d+(-\d+)*)\b/g, 'id');
}
