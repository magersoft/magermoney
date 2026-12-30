import { readonly, shallowRef } from 'vue';

const words = shallowRef({ text: '', turn: 0 });
let saidAt = -Infinity;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Long enough to be read out, and then gone: what is no longer so is not to be come upon. */
const SAID_FOR = 3_000;
/** Two parts of a screen that say the same of one press do it in the same moment; the next press never comes so soon. */
const ONE_MOMENT = 100;

/** What `LiveAnnouncer` says now. A new `turn` is a new thing said, the same words included. */
export const announced = readonly(words);

/**
 * Says something to a screen reader, once, whichever screen or sheet is open: that a
 * wait has begun, that a form was saved. An error has a place on the screen and an
 * alert of its own, and is not said here as well.
 *
 * The same words are news again as soon as they are about another press: a second try right
 * after a refusal is heard like the first.
 */
export function announce(text: string): void {
  const now = performance.now();
  if (text && text === words.value.text && now - saidAt < ONE_MOMENT) return;
  saidAt = now;
  clearTimeout(timer);
  words.value = { text, turn: words.value.turn + 1 };
  timer = setTimeout(() => (words.value = { ...words.value, text: '' }), SAID_FOR);
}
