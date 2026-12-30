/**
 * What the open screen puts in the top bar: its title, and the one action in
 * the right-hand corner. A screen of one record gives its name with
 * `useRecordTitle`, every other screen its title with `usePageTitle`.
 *
 * The bar owns the places, the screen owns the meaning. The shell has no way
 * of knowing that this screen is called "Exchange rates" and that one saves an
 * account, and a bar that read either off the route would have to be edited
 * every time a screen changed its mind. So the screen declares and the bar
 * renders whatever it was handed.
 *
 * `null` is a first-class answer to both. A screen with nothing to offer
 * leaves the corner empty rather than inventing something to put there, and a
 * screen that carries its own large title — the tab's own screen — leaves the
 * bar's title unset rather than saying the same word twice.
 */
import {
  inject,
  onScopeDispose,
  provide,
  shallowRef,
  toValue,
  watch,
  type Component,
  type InjectionKey,
  type MaybeRefOrGetter,
  type ShallowRef,
} from 'vue';

type PageWord = {
  /**
   * The word on the button, and short enough to sit in a bar: "Edit", "Add".
   * Ten letters at most: what needs more is the first row of a list or a button
   * on the screen. The screen around it says what is being edited or added.
   */
  readonly label: string;
  /**
   * What stands in for the word where the bar is narrow for its text: a 320px
   * phone, or a wider one with the text enlarged. The button keeps its name.
   * Without one the word stays at every width and the title has less room.
   */
  readonly icon?: Component;
  /** A familiar symbol like the eye, with its word always available to voice control. */
  readonly iconOnly?: boolean;
  /**
   * The whole phrase, for when the short one is too little on its own — a
   * screen reader that lands on the button has no screen around it to read.
   * It has to contain `label` word for word, or the voice and the eye are
   * naming two different buttons.
   */
  readonly ariaLabel?: string;
  /** The action exists but cannot run yet — an incomplete form, most often. */
  readonly disabled?: boolean;
  /** The action is running: the button says so and refuses a second press. */
  readonly pending?: boolean;
  /** What it says meanwhile: «Saving…». */
  readonly pendingLabel?: string;
  /** The id of the words that say why it cannot be pressed. */
  readonly describedBy?: string | undefined;
  /**
   * The same in two or three words, where the words themselves have no room to be in
   * sight from everywhere. The shell holds these under the bar then.
   */
  readonly heldBy?: string | undefined;
  readonly testid?: string;
};
/**
 * What a press does. The action of a form names the form by its id and is its button
 * wherever it stands: Enter in a field presses it, and the form hears its own `submit`.
 * It is a word at every width, so there the title gives way (`AppHeader`).
 */
export type PageAction = PageWord &
  (
    | { readonly onSelect: () => void; readonly form?: undefined }
    | { readonly form: string; readonly onSelect?: undefined; readonly icon?: undefined }
  );

export type PageBar = {
  readonly title: ShallowRef<string | null>;
  /** The record's whole name, for the tab, whatever word the bar has for it. */
  readonly name: ShallowRef<string | null>;
  readonly currencyNote: ShallowRef<string | null>;
  readonly action: ShallowRef<PageAction | null>;
};

const KEY: InjectionKey<PageBar> = Symbol('mm:page-bar');

/**
 * Opens the bar's places, or hands back the ones already open above. The refs
 * it returns are what the bar reads.
 *
 * The composition root opens them above both layouts, because the tab's title
 * follows the screen's name, sign-in included, and sign-in is drawn without the
 * shell. The shell then renders the root's places rather than opening a second
 * set the root cannot see. A shell mounted on its own, as in every test of a
 * screen, opens its own.
 */
export function providePageBar(): PageBar {
  const open = inject(KEY, null);
  if (open) return open;
  const bar: PageBar = {
    title: shallowRef(null),
    name: shallowRef(null),
    currencyNote: shallowRef(null),
    action: shallowRef(null),
  };
  provide(KEY, bar);
  return bar;
}

/** Everyone who has a claim to a place, in the order they came. */
const CLAIMS = new WeakMap<object, { says: unknown }[]>();

/**
 * Claims one of the bar's places for as long as this screen is mounted.
 *
 * The last to come with something to say has the place, and whoever held it before
 * gets it back. Vue mounts the arriving screen before the departing one is torn down,
 * so a clear on unmount would wipe the new screen's claim a tick after it was set. And
 * a form inside a screen that has an action of its own is still there, and may still
 * change its word, when that screen asks for the place again.
 */
function claim<T>(
  pick: (bar: PageBar) => ShallowRef<T | null>,
  source: MaybeRefOrGetter<T | null>,
) {
  /* Screens also render with no bar open at all: every test that mounts one alone. */
  const bar = inject(KEY, null);
  if (!bar) return;

  const slot = pick(bar);
  const claims = CLAIMS.get(slot) ?? [];
  CLAIMS.set(slot, claims);
  const mine: { says: unknown } = { says: null };
  claims.push(mine);
  const show = () => {
    slot.value = (claims.filter(({ says }) => says !== null).at(-1)?.says ?? null) as T | null;
  };
  watch(
    () => toValue(source),
    (next) => {
      mine.says = next;
      show();
    },
    { immediate: true },
  );
  onScopeDispose(() => {
    claims.splice(claims.indexOf(mine), 1);
    show();
  });
}

/** The screen's name, shown in the bar on a phone and in the tab's title everywhere. */
export function usePageTitle(source: MaybeRefOrGetter<string | null>): void {
  claim((bar) => bar.title, source);
}

/**
 * As many letters as the bar of a narrow phone holds in the height it has
 * anyway: two lines beside the buttons, or the one line under them where the
 * text is large (296px at 320px and twice the text; thirteen letters take 263).
 */
const BAR_LETTERS = 13;
export const fitsBar = (name: string): boolean => name.length <= BAR_LETTERS;

/**
 * The title of a screen about one record, whose name is somebody's own text and
 * arrives with the data. Until then the bar holds the word for such a record
 * («Счёт»), and it keeps that word when the name is too long for it. So the bar
 * is as high before the name as after it and nothing under it moves. A long
 * name is the screen's to write, whole: its heading is
 * `fitsBar(name) && 'sr-only md:not-sr-only'`. Both are `null` while the record
 * stands beside the list that names the screen.
 */
export function useRecordTitle(
  name: MaybeRefOrGetter<string | null | undefined>,
  kind: MaybeRefOrGetter<string | null>,
): void {
  usePageTitle(() => {
    const known = toValue(name);
    return known && fitsBar(known) ? known : toValue(kind);
  });
  claim(
    (bar) => bar.name,
    () => toValue(name) ?? null,
  );
}

/** A historical screen explains what its figures use instead of today's rates. */
export function usePageCurrencyNote(source: MaybeRefOrGetter<string | null>): void {
  claim((bar) => bar.currencyNote, source);
}

/** The screen's one action, shown in the bar's right-hand corner. */
export function usePageAction(source: MaybeRefOrGetter<PageAction | null>): void {
  claim((bar) => bar.action, source);
}
