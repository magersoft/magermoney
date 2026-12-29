import { readonly, shallowRef, type Ref } from 'vue';
import type { IsoDate } from '@magermoney/domain';

const dayOf = (at: Date): IsoDate => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
};

/** The day an instant fell on where the person is, as the calendar string the rest of the app speaks. */
export const localDay = (iso: string): IsoDate => dayOf(new Date(iso));

/** The day the screens were last told of. */
const told = shallowRef(dayOf(new Date()));

/**
 * Today where the person is: the one source of it in the whole app. Read inside
 * a `computed`, a template or a getter it is read again as the day changes;
 * read once in setup it stays the day the screen was opened on, so there take
 * `useToday()`.
 */
export function todayIso(): IsoDate {
  // The clock is asked every time: what a screen was told may be behind it.
  return told.value && dayOf(new Date());
}

/**
 * The same day as a ref, for a screen that keeps it. A screen that opens asks
 * the clock as well, so it never begins on a day that is over.
 */
export function useToday(): Readonly<Ref<IsoDate>> {
  told.value = dayOf(new Date());
  return readonly(told);
}

/**
 * Tells the screens of a new day: at midnight, and as the app is come back to,
 * because a phone stops the timers of a page nobody looks at. Called once, by
 * the composition root.
 */
export function keepToday(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    clearTimeout(timer);
    const now = new Date();
    told.value = dayOf(now);
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    timer = setTimeout(look, Math.max(midnight.getTime() - now.getTime(), 1_000));
  };
  const events = new AbortController();
  document.addEventListener('visibilitychange', look, { signal: events.signal });
  for (const back of ['pageshow', 'focus'])
    window.addEventListener(back, look, { signal: events.signal });
  look();
  return () => {
    events.abort();
    clearTimeout(timer);
  };
}
