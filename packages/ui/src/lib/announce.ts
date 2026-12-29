import { readonly, shallowRef } from 'vue';

const words = shallowRef('');
let timer: ReturnType<typeof setTimeout> | undefined;

/** Long enough to be read out, and gone before the same words are news again. */
const SAID_FOR = 3_000;

/** What `LiveAnnouncer` says now. */
export const announced = readonly(words);

/**
 * Says something to a screen reader, once, whichever screen or sheet is open: that a
 * wait has begun, that a form was saved. An error has a place on the screen and an
 * alert of its own, and is not said here as well.
 */
export function announce(text: string): void {
  clearTimeout(timer);
  words.value = text;
  timer = setTimeout(() => (words.value = ''), SAID_FOR);
}
