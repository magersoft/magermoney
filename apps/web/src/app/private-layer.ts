import { onScopeDispose, ref, watch, type Ref } from 'vue';
import { useToast } from '@magermoney/ui';

/** Where the person was when the screen closed. */
interface Place {
  path: string;
  scroll: number;
  /** A sheet or a strip scrolled inside the page starts over once it has been out of the document. */
  inner: readonly (readonly [Element, number, number])[];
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
    inner: [...document.body.querySelectorAll('*')]
      .filter((el) => el.scrollTop || el.scrollLeft)
      .map((el) => [el, el.scrollTop, el.scrollLeft] as const),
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
 * A question may have opened behind the lock, over the field the person was in.
 * The focus goes to it: that is where they have to answer first.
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

  /** After the flush that put the app back: until then there is no height to scroll and no field to focus. */
  function reopen() {
    if (closed.value) return;
    document.body.append(layer);
    const before = place;
    place = null;
    for (const [el, top, left] of before?.inner ?? []) el.scrollTo(left, top);
    if (before?.path === location.href) window.scrollTo(0, before.scroll);
    const over = [
      ...layer.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]'),
    ].at(-1);
    if (over && !over.contains(before?.focused ?? null)) over.focus({ preventScroll: true });
    else if (before?.focused?.isConnected) {
      before.focused.focus({ preventScroll: true });
      if (before.selection)
        (before.focused as HTMLInputElement).setSelectionRange(...before.selection);
    } else if (verified) arrive();
  }

  let verified = false;
  const opened = ref(0);
  watch(opened, reopen, { flush: 'post' });
  // Sync: the page may be frozen, or its picture taken, right after the event that closed it.
  watch(
    closed,
    (shut) => {
      if (shut) return close();
      verified = asked();
      opened.value++;
    },
    { flush: 'sync' },
  );
  if (!closed.value) document.body.append(layer);
  else close();
  started = true;
  onScopeDispose(() => layer.remove());
  return layer;
}
