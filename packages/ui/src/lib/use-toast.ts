import { hasInjectionContext, inject, type InjectionKey } from 'vue';
import { toast } from './drop-toasts';

/** Who is at the screen, as the app provides it: another value is another person, `null` is nobody. */
export const TOAST_AUDIENCE_KEY: InjectionKey<() => string | null> = Symbol('toast-audience');

/** The id of what was not said. Never `undefined`: a toaster told to dismiss that dismisses everything. */
const UNSAID = 'unsaid';

/**
 * Toasts. `Toaster` mounts once in the app shell; `useToast()` is how a screen
 * raises one, so callers never import `vue-sonner` directly.
 *
 * A screen speaks to the person it was built for. Most of what it says it says of
 * an answer it has waited for, and somebody else may be there by then: what came
 * of another's write is not theirs to read, even with no name and no amount in it.
 */
export function useToast() {
  const who = hasInjectionContext() ? inject(TOAST_AUDIENCE_KEY, undefined) : undefined;
  if (!who) return { toast };
  let mine = who();
  const only = <A extends unknown[]>(say: (...args: A) => string | number) => {
    return (...args: A) => {
      const now = who();
      mine ??= now;
      return now === mine ? say(...args) : UNSAID;
    };
  };
  return {
    toast: Object.assign(only(toast) as typeof toast, toast, {
      success: only(toast.success),
      info: only(toast.info),
      warning: only(toast.warning),
      error: only(toast.error),
      message: only(toast.message),
      loading: only(toast.loading),
      custom: only(toast.custom),
    }),
  };
}
