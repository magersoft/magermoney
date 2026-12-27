import { nextTick, onScopeDispose, watch, type Ref } from 'vue';
import { useToast } from '@magermoney/ui';

/** Where the person was when the screen closed. */
interface Place {
  path: string;
  scroll: number;
  focused: HTMLElement | null;
  selection: readonly [number, number] | null;
}

function look(): Place {
  const active = document.activeElement;
  const focused = active instanceof HTMLElement && active !== document.body ? active : null;
  const field =
    focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement ? focused : null;
  // `null` where a selection has no meaning: a checkbox, a date.
  const start = field?.selectionStart ?? null;
  const end = field?.selectionEnd ?? null;
  return {
    path: location.href,
    scroll: window.scrollY,
    focused,
    selection: start === null || end === null ? null : [start, end],
  };
}

/**
 * Takes what the account's app puts outside its own tree off the page while the
 * lock is shut, and gives the person their place back once it opens.
 *
 * Sheets, menus and toasts are drawn into one element instead of the body. The
 * element leaves the document whole and at once, with everything Vue knows
 * about it intact, so a half-typed sheet is the same sheet afterwards. The tree
 * itself is `App.vue`'s to put away (`KeepAlive`).
 *
 * A passing message is not kept: by the time the lock opens it is old. One that
 * stays until it is closed was meant to be read, and waits.
 *
 * `arrive` names the screen to a reader when there is no focus to give back
 * after a check: the button the person pressed went with the lock screen.
 */
export function usePrivateLayer(
  closed: Readonly<Ref<boolean>>,
  /** Whether the lock screen has asked for a check since the screen closed. */
  asked: () => boolean,
  arrive: () => void,
): HTMLElement {
  const layer = document.createElement('div');
  layer.dataset.slot = 'private-layer';
  const { toast } = useToast();
  let place: Place | null = null;
  let started = false;

  function close() {
    // Closed again before the page was put back: the first look is the good one.
    if (started) place ??= look();
    layer.remove();
    for (const { id, ...message } of toast.getToasts())
      if (!('duration' in message) || message.duration !== Infinity) toast.dismiss(id);
  }

  async function reopen() {
    const verified = asked();
    // The mask may have changed meanwhile: a sheet is drawn with it before it is seen.
    await nextTick();
    if (closed.value) return;
    document.body.append(layer);
    const before = place;
    place = null;
    if (before?.path === location.href) window.scrollTo(0, before.scroll);
    if (before?.focused?.isConnected) {
      before.focused.focus({ preventScroll: true });
      if (before.selection)
        (before.focused as HTMLInputElement).setSelectionRange(...before.selection);
    } else if (verified) arrive();
  }

  // Sync: the page may be frozen, or its picture taken, right after the event that closed it.
  watch(closed, (shut) => void (shut ? close() : reopen()), { flush: 'sync' });
  if (!closed.value) document.body.append(layer);
  else close();
  started = true;
  onScopeDispose(() => layer.remove());
  return layer;
}
