import { shallowRef, type ComponentPublicInstance } from 'vue';
import { toast as raise, type ToastT } from 'vue-sonner';

/*
 * The library only asks a dismissed message to leave: it is marked two frames
 * later, slides away and is out of the document 200 ms after that. A page that
 * was put away in between and is back sooner meets it again. So what nobody may
 * meet again is not dismissed but taken out: a message meant for a toaster that
 * is not there is one the toaster on the page stops drawing with the next flush,
 * before any frame, and forgets. The others are not touched.
 */
type Id = string | number;
const NOWHERE = 'nowhere';

/** The toaster, as `Sonner.vue` has it: on the page, or put away with the layer it is in. */
export const toaster = shallowRef<ComponentPublicInstance | null>(null);

/** Dismissed and still on their way out. */
const leaving = new Set<Id>();
/** A little over what the library gives a message to slide away. */
const GONE_AFTER = 250;

function takeOut(id: Id): void {
  const known = () => raise.getHistory().find((one) => one.id === id) as ToastT | undefined;
  const one = known();
  if (!one) return;
  raise(one.title ?? '', { ...one, toasterId: NOWHERE });
  raise.dismiss(id);
  /* The next message under the same id is drawn again. */
  delete known()?.toasterId;
}

function takeOutLeaving(): void {
  leaving.forEach(takeOut);
  leaving.clear();
}

function dismiss(id?: Id): Id | undefined {
  const ids = raise.getToasts().flatMap((one) => (id === undefined || one.id === id ? one.id : []));
  raise.dismiss(id);
  ids.forEach((one) => leaving.add(one));
  /* Put away, it is seen by nobody as it leaves, and the page may be back before it has. */
  if ((toaster.value?.$el as Element | undefined)?.isConnected === false) takeOutLeaving();
  /* The same steps the library has just set off on, one behind it: frames may be slow, or not come at all. */
  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      setTimeout(() => ids.forEach((one) => leaving.delete(one)), GONE_AFTER),
    ),
  );
  return id;
}

export const toast = Object.assign(
  ((...args: Parameters<typeof raise>) => raise(...args)) as typeof raise,
  raise,
  { dismiss },
);

/**
 * Takes every message off the page at once, but for those that `stay`: before a
 * frame can be drawn, and one that is on its way out already with the rest.
 */
export function dropToasts(stay: (one: ToastT) => boolean = () => false): void {
  for (const one of raise.getToasts() as ToastT[]) {
    if (stay(one)) continue;
    leaving.add(one.id);
    /* The library says it as a message starts to leave, and this one does not. */
    one.onDismiss?.(one);
  }
  takeOutLeaving();
}
