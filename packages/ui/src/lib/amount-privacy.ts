/**
 * Whether amounts may be on the screen: one answer for every component and
 * every formatter, asked for at the moment something is drawn.
 *
 * It sits under the formatting itself rather than in each screen, so a screen
 * that prints an amount the usual way hides it without knowing that hiding
 * exists. The app says who decides (`bindAmountPrivacy`). Nothing is stored
 * here, and with nobody to ask the answer is «hidden»: a screen drawn too early
 * shows a mask, never a balance.
 *
 * The answer is reactive when the source is, so a render or a `computed` that
 * formats an amount is redrawn when the person hides them. Text formatted once
 * and kept is not: never keep a formatted amount in a `ref` or a toast.
 */
import { shallowRef } from 'vue';

/** One length for every amount, zero included. */
export const AMOUNT_MASK = '••••';

export interface AmountPrivacy {
  hidden: () => boolean;
  /** «Сумма скрыта», in the interface's language. */
  label: () => string;
  /** «Показать суммы»: what the stand-in for a field does. */
  reveal: () => string;
  /** Ask the person whether to show amounts; `then` runs only if they agree. */
  ask: (then?: () => void) => void;
}

const bound = shallowRef<AmountPrivacy | null>(null);

/** Called by the composition root. Returns the way to let go. */
export function bindAmountPrivacy(source: AmountPrivacy): () => void {
  bound.value = source;
  return () => {
    if (bound.value === source) bound.value = null;
  };
}

export const amountsHidden = (): boolean => bound.value?.hidden() ?? true;
export const hiddenAmountLabel = (): string => bound.value?.label() ?? AMOUNT_MASK;
export const revealAmountsLabel = (): string => bound.value?.reveal() ?? '';

/**
 * The first line of every action that writes money: `if (!revealFirst()) return;`
 *
 * While amounts are hidden it asks to show them and says no. It never carries
 * the action on after the answer: the person has yet to see what they are about
 * to save, so they press again. `then` is for where the focus goes.
 */
export function revealFirst(then?: () => void): boolean {
  if (!amountsHidden()) return true;
  bound.value?.ask(then);
  return false;
}
