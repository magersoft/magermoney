import { computed, onScopeDispose, shallowReactive, watch } from 'vue';
import { TELL_AFTER } from './read-time';
import { afterWaiting, SLOW_AFTER } from './write-time';

/**
 * Who has pressed «Save» and still looks at a form that says nothing. The app
 * tells them (`useWriteWords`), once for however many writes, for as long as
 * somebody waits for one of them.
 *
 * `useWriteHold`, `useDraft` and `useDeletion` do it for every form and sheet;
 * only a screen that writes past all three calls it itself.
 *
 * It counts from the press and not from the last request: each of the tries may
 * be lost at its own time. When the wait ends without an answer is another thing
 * (`LET_GO_AFTER`).
 */
const slow = shallowReactive(new Set<symbol>());
const waits = shallowReactive(new Set<symbol>());
/** For longer than usual (`SLOW_AFTER`), and then so long that something may be wrong. */
export const waitedSome = computed(() => slow.size > 0);
export const waitedLong = computed(() => waits.size > 0);

/** `open`: the sheet it is written on. Closed, it has nobody waiting in front of it. */
export function useWriteWait(open?: () => boolean) {
  const mine = new Set<() => void>();

  /** From the press on. Returns what ends it, whatever came of the write. */
  function begin(): () => void {
    const wait = Symbol('wait');
    const callOff = [
      afterWaiting(SLOW_AFTER, () => slow.add(wait)),
      afterWaiting(TELL_AFTER, () => waits.add(wait)),
    ];
    const end = () => {
      callOff.forEach((stop) => stop());
      slow.delete(wait);
      mine.delete(end);
      waits.delete(wait);
    };
    mine.add(end);
    return end;
  }
  const endAll = () => mine.forEach((end) => end());

  if (open) watch(open, (now) => void (!now && endAll()), { flush: 'sync' });
  onScopeDispose(endAll);
  return { begin };
}
