import { onlineManager } from '@tanstack/vue-query';
import { useI18n } from 'vue-i18n';
import { revealFirst, useToast } from '@magermoney/ui';
import { ApiError, isUnanswered } from '@/shared/api/client';
import { deleteErrorKeyFor } from '@/shared/api/error-messages';
import type { WriteOutcome } from '@/shared/api/offline-write';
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
onAccountChange(() => {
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
      if (place?.isConnected) place.focus({ preventScroll: true });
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
  /** What stays after the record is taken back, if anything does. */
  left?: (() => string) | undefined;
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

  function say(words: () => string, options: Parameters<typeof toast>[1] = {}) {
    const id = toast(words, options);
    takeAway = () => toast.dismiss(id);
    told(id);
    return id;
  }

  async function takeBack({ undo, left }: Recorded): Promise<void> {
    /* Another person may be here by the time the answer is. */
    let gone = false;
    const stop = onAccountChange(() => void (gone = true));
    let waiting: string | number | undefined;
    const slow = setTimeout(() => {
      if (!gone) waiting = say(() => t('written.undoing'), { duration: Infinity });
    }, SLOW);
    let words: () => string;
    let more: (() => string) | undefined;
    try {
      const outcome = (await undo?.()) as WriteOutcome | undefined;
      words = () => t(outcome === 'parked' ? 'offline.deleted' : 'written.undone');
      more = left;
    } catch (e) {
      words = () => t(undoErrorKey(e));
    }
    clearTimeout(slow);
    stop();
    if (waiting !== undefined) toast.dismiss(waiting);
    if (!gone) say(words, more && { description: more });
  }

  return function written(record: Recorded): void {
    const { parked, what, undo } = record;
    let undone = false;
    /* «We will send it once there is a connection» is over as soon as there is one. */
    const offline = parked
      ? onlineManager.subscribe((online) => {
          if (online) toast.dismiss(id);
        })
      : () => {};
    const { forget, goBack } = rememberPlace();
    const stop = () => {
      offline();
      forget();
    };
    const id = say(() => t(parked ? 'offline.saved' : 'written.title'), {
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
                if (!revealFirst()) return event.preventDefault();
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
