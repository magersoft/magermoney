/**
 * When the app may put the cursor in a field by itself. One rule for every sheet,
 * form, question and list, and this is the only place that knows it (TASK-179).
 *
 * With a mouse a cursor waiting in the first field saves a click and moves
 * nothing. On a phone it brings the keyboard up over a sheet that has just
 * come, before the person has read it or chosen a field. So by touch the
 * keyboard comes from a tap on a field and from nothing else. While it is up
 * already, the cursor may move on: taking the keys down and bringing them
 * back is the jump this rule is against.
 *
 * The PIN is the exception: it is the only thing to do on its screen, and it
 * takes the focus itself.
 */

/** What the person mainly points with is a finger. A laptop with a touch screen still has a mouse first. */
export const byTouch = (): boolean => Boolean(globalThis.matchMedia?.('(pointer: coarse)').matches);

const NO_KEYS = ['button', 'checkbox', 'color', 'file', 'radio', 'range', 'reset', 'submit'];
const FIELD = `input${NO_KEYS.map((type) => `:not([type="${type}"])`).join('')}, textarea`;
/** The cursor in it means the keyboard on a phone. */
const isField = (el: Element | null): boolean => Boolean(el?.matches(FIELD));

/** The person is in a field, so a phone has its keyboard up. */
export const typing = (): boolean => isField(document.activeElement);

export const mayPutCursor = (): boolean => !byTouch() || typing();

/**
 * Stops at the field's edge, which for as long as the focus is there goes by the
 * field's name and reason. False where there is no edge to stop at.
 */
export function standAtEdge(control: HTMLElement): boolean {
  const edge = control.closest<HTMLElement>('[data-field-shell]');
  if (!edge) return false;
  const stand: Record<string, string | null | undefined> = {
    tabindex: '-1',
    role: 'group',
    'aria-labelledby': edge.querySelector('label')?.id,
    'aria-describedby': control.getAttribute('aria-describedby'),
  };
  for (const [name, value] of Object.entries(stand)) if (value) edge.setAttribute(name, value);
  edge.addEventListener(
    'blur',
    () => {
      for (const name of Object.keys(stand)) edge.removeAttribute(name);
    },
    { once: true },
  );
  edge.focus({ preventScroll: true });
  return true;
}

/** Focus from code: into a field only where the cursor may go, and to its edge otherwise. */
export function focusField(control: HTMLElement | null | undefined): void {
  if (!control) return;
  if (!isField(control) || mayPutCursor()) control.focus({ preventScroll: true });
  else standAtEdge(control);
}

/** The name of a sheet: heard as the sheet comes, and the next Tab goes to what is under it. */
export function focusName(name: HTMLElement | null | undefined): boolean {
  if (!name) return false;
  name.setAttribute('tabindex', '-1');
  name.focus({ preventScroll: true });
  return true;
}

/*
 * What was pressed, for as long as the focus has not moved since. Safari gives a
 * button no focus for a tap and leaves it where it was, in a field perhaps, so
 * `activeElement` alone does not know what a sheet was opened by.
 */
let pressed: WeakRef<HTMLElement> | undefined;
globalThis.document?.addEventListener(
  'click',
  (event) => {
    const control = (event.target as Element | null)?.closest?.<HTMLElement>('a, button');
    pressed = control ? new WeakRef(control) : undefined;
  },
  true,
);
globalThis.document?.addEventListener('focusin', () => (pressed = undefined), true);

/** What the person was on when a sheet or a question came: the way back once it is gone. */
export function cameFrom(): HTMLElement | null {
  const last = pressed?.deref();
  if (last?.isConnected) return last;
  const at = document.activeElement;
  return at instanceof HTMLElement && at !== document.body ? at : null;
}
