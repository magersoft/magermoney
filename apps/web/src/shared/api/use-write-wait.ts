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
/** Each with the writes it waits for. */
const waits = shallowReactive(new Map<symbol, ReadonlySet<object>>());
/** The writes the server has taken, while the lists they changed are still being read. */
const taken = shallowReactive(new Set<object>());

const isTaken = (writes: ReadonlySet<object>): boolean =>
  writes.size > 0 && [...writes].every((write) => taken.has(write));

/** For longer than usual (`SLOW_AFTER`), and then so long that something may be wrong. */
export const waitedSome = computed(() => slow.size > 0);
export const waitedLong = computed(() => [...waits.values()].some((writes) => !isTaken(writes)));
/** As long, and the server has said yes to all of it: only the reading is waited for. */
export const waitedRead = computed(() => waits.size > 0 && !waitedLong.value);

/**
 * A wait and the write it is for do not know of each other, and begin in one press,
 * whichever is the first: what begins in one moment belongs together.
 */
let press: { waits: Set<object>[]; writes: object[] } | undefined;
function inThisPress(): NonNullable<typeof press> {
  if (!press) queueMicrotask(() => (press = undefined));
  return (press ??= { waits: [], writes: [] });
}

/** Told by the cache of the writes (`SessionMutationCache`): it is made, it is answered with a yes, it is over. */
export function writeMade(write: object): void {
  const now = inThisPress();
  now.writes.push(write);
  for (const wait of now.waits) wait.add(write);
}
export const writeTaken = (write: object): void => void taken.add(write);
export const writeOver = (write: object): void => void taken.delete(write);

/** `open`: the sheet it is written on. Closed, it has nobody waiting in front of it. */
export function useWriteWait(open?: () => boolean) {
  const mine = new Set<() => void>();

  /** From the press on. Returns what ends it, whatever came of the write. */
  function begin(): () => void {
    const wait = Symbol('wait');
    const now = inThisPress();
    const writes = new Set<object>(now.writes);
    now.waits.push(writes);
    const callOff = [
      afterWaiting(SLOW_AFTER, () => slow.add(wait)),
      afterWaiting(TELL_AFTER, () => waits.set(wait, writes)),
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
