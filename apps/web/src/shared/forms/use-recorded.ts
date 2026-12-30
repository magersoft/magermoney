import { computed, onScopeDispose, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { focusField, revealFirst, untilNextSheet, useToast } from '@magermoney/ui';
import { ApiError, isUnanswered } from '@/shared/api/client';
import { deleteErrorKeyFor, staysFor } from '@/shared/api/error-messages';
import { onQueueMoving, type WriteOutcome } from '@/shared/api/offline-write';
import { onAccountChange } from '@/shared/cache/client-caches';
import { focusQuietly } from '@/shared/layout/screen-focus';

/** Long enough to read what was written and to reach «Undo»; it waits under a pointer and in a hidden window. */
const TO_READ = 10_000;
/** A quick answer needs no word of its own. */
const SLOW = 600;

/** The server looked, and something newer stands on the record. */
const TOO_LATE = new Set([
  'entry_not_latest',
  'entry_not_manual',
  'transfer_not_latest',
  'inflow_not_latest',
]);

/** Why it was not undone; what is not known is not said to be there still. */
function undoErrorKey(e: unknown): string {
  if (e instanceof ApiError && TOO_LATE.has(e.code)) return 'written.undoTooLate';
  if (isUnanswered(e) || (e instanceof ApiError && [502, 504].includes(e.status)))
    return 'offline.deleteUnknown';
  return deleteErrorKeyFor(e, 'written.undoFailed');
}

/** What is on the screen names one person's accounts and amounts: nobody else may meet it. */
let takeAway: (() => void) | undefined;
let account = 0;
onAccountChange(() => {
  account += 1;
  takeAway?.();
  takeAway = undefined;
});

/**
 * The toast goes away with the button that was pressed in it. From the keyboard
 * the person goes back to where they were before they came to it, or to the name
 * of the screen: never to nowhere.
 */
function rememberPlace() {
  let place: HTMLElement | undefined;
  const come = ({ target }: FocusEvent) => {
    if (target instanceof HTMLElement && !target.closest('[data-sonner-toaster]')) place = target;
  };
  document.addEventListener('focusin', come);
  return {
    forget: () => document.removeEventListener('focusin', come),
    goBack(event: MouseEvent) {
      if (event.detail !== 0) return;
      if (place?.isConnected) focusField(place);
      if (place && document.activeElement === place) return;
      const screen = document.querySelector('main');
      const name = screen?.querySelector('h1') ?? screen;
      if (name) focusQuietly(name);
    },
  };
}

export interface Recorded {
  /** It waits on the device for a connection: not said to be recorded, and not to be undone from here. */
  parked: boolean;
  /**
   * What was written and where, asked for whenever it is drawn, so that it
   * follows the mask: while amounts are hidden it names no amount.
   */
  what: () => string;
  /** Takes the record back the way its own «Delete» does. Left out where it cannot be. */
  undo?: (() => Promise<unknown>) | undefined;
  /** What the person can do instead, where taking it back was refused for this. */
  instead?: ((failure: unknown) => { label: string; onClick: () => void } | undefined) | undefined;
  /** A follow-up tap on the previous Save can land on the newly appeared Undo. */
  earlyUndo?: () => boolean;
  /** What stays after the record is taken back, if anything does. */
  left?: (() => string) | undefined;
}

/** Takes the record back and says what came of it. */
async function undoOnce(
  undo: Recorded['undo'],
): Promise<{ key: string; done: boolean; failure?: unknown }> {
  try {
    const outcome = (await undo?.()) as WriteOutcome | undefined;
    return { key: outcome === 'parked' ? 'offline.deleted' : 'written.undone', done: true };
  } catch (e) {
    return { key: undoErrorKey(e), done: false, failure: e };
  }
}

/**
 * A toast that the next press of any sheet takes away, and another person never
 * meets. One of something `done` goes as soon as the next sheet opens; why
 * something was not done stays to be read.
 */
function useSay(told: (id: string | number) => void) {
  const { toast } = useToast();
  return (done: boolean, words: () => string, options: Parameters<typeof toast>[1] = {}) => {
    const id = toast(words, options);
    if (done) untilNextSheet(id);
    takeAway = () => toast.dismiss(id);
    told(id);
    return id;
  };
}

/**
 * What a sheet says once a new record is written and it has closed (Q-7): what
 * went where, and a way to take it back at once. It is told apart by what became
 * of the write: recorded is said only of what the server has taken. A refusal is
 * not told here but by the sheet, which stays open.
 *
 * Undoing is the ordinary deletion, and the server has the last word on whether
 * it may be: what came of it is said after the balances have been read again.
 *
 * `told` takes the toast that is up, as `useWriteHold` keeps it: the next press
 * of any sheet clears it, so there is one at a time.
 */
export function useRecorded(told: (id: string | number) => void) {
  const { t } = useI18n();
  const { toast } = useToast();
  const say = useSay(told);
  const from = account;

  async function takeBack({ undo, left, instead }: Recorded): Promise<void> {
    /* Another person may be here by the time the answer is. */
    let gone = false;
    const stop = onAccountChange(() => void (gone = true));
    let waiting: string | number | undefined;
    const slow = setTimeout(() => {
      if (!gone) waiting = say(true, () => t('written.undoing'), { duration: Infinity });
    }, SLOW);
    const { key, done, failure } = await undoOnce(undo);
    const action = done ? undefined : instead?.(failure);
    clearTimeout(slow);
    stop();
    if (waiting !== undefined) toast.dismiss(waiting);
    if (gone) return;
    if (action) say(done, () => t(key), { duration: TO_READ, action });
    else say(done, () => t(key), done && left ? { description: left } : staysFor(key));
  }

  return function written(record: Recorded): void {
    /* The answer may come once the screen is somebody else's. */
    if (from !== account) return;
    const { parked, what, undo } = record;
    let undone = false;
    /* «We will send it as soon as we can» is over once it is on its way. */
    const offline = parked ? onQueueMoving(() => toast.dismiss(id)) : () => {};
    const { forget, goBack } = rememberPlace();
    const stop = () => {
      offline();
      forget();
    };
    const id = say(true, () => t(parked ? 'offline.saved' : 'written.title'), {
      description: what,
      duration: TO_READ,
      onDismiss: stop,
      onAutoClose: stop,
      ...(!parked && undo
        ? {
            action: {
              label: t('written.undo'),
              onClick: (event: MouseEvent) => {
                /* Asked to show amounts first, the person comes back to the same words. */
                if (record.earlyUndo?.() || !revealFirst()) return event.preventDefault();
                if (undone) return;
                undone = true;
                goBack(event);
                /* The toaster does not call the pressed one dismissed. */
                stop();
                void takeBack(record);
              },
            },
          }
        : {}),
    });
  };
}

/**
 * The same for a sheet that stays open for the next record. There a toast would
 * lie over what is asked now, name another account than the sheet does, and not
 * take a press under an open dialog. So the record before stands in the sheet
 * (`RecordedLine`) until the next one takes its place, and is told in a toast
 * only when the sheet closes.
 */
export function useRecordedInPlace(open: () => boolean, told: (id: string | number) => void) {
  const { t } = useI18n();
  const written = useRecorded(told);
  const say = useSay(told);
  const last = shallowRef<Recorded>();
  /** What came of taking it back; empty until it was tried. */
  const outcome = shallowRef<string>();
  const undoing = shallowRef(false);
  let undone: (() => void) | undefined;

  function clear() {
    last.value = undefined;
    outcome.value = undefined;
    undone = undefined;
  }
  watch(open, (now) => {
    /* One that is being taken back is told of when the answer is here. */
    if (now || undoing.value) return;
    if (last.value && outcome.value === undefined) written(last.value);
    clear();
  });
  /* What waited for a connection, or for a silent server, waits no more. */
  onScopeDispose(
    onQueueMoving(() => {
      if (last.value?.parked) clear();
    }),
  );

  return {
    clear,
    last: computed(() => last.value),
    outcome: computed(() => outcome.value),
    undoing: computed(() => undoing.value),
    /** `then` is called once the record is taken back. */
    tell(record: Recorded, then?: () => void): void {
      clear();
      last.value = record;
      undone = then;
    },
    async undo(): Promise<void> {
      const record = last.value;
      if (!record?.undo || undoing.value || outcome.value !== undefined || !revealFirst()) return;
      let gone = false;
      const stop = onAccountChange(() => void (gone = true));
      const then = undone;
      undoing.value = true;
      const { key, done } = await undoOnce(record.undo);
      undoing.value = false;
      stop();
      if (gone) return;
      if (done) then?.();
      if (open()) {
        outcome.value = key;
        return;
      }
      clear();
      say(done, () => t(key), staysFor(key));
    },
  };
}
export type RecordedInPlace = ReturnType<typeof useRecordedInPlace>;
