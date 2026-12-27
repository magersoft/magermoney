/**
 * What a press on a form's button does around the form's own check, the same on
 * a screen and in a sheet: first every field is asked whether it holds something
 * half written, then the person is taken to the first field that is wrong.
 */

/**
 * A date with its year missing reads as an empty one, and only the control knows
 * better (`validity.badInput`). The browser would stop the save, but the forms
 * speak for themselves (`novalidate`), and Enter sends one while the cursor is
 * still in the field. So each such control is told `invalid`, as the browser
 * would tell it, and `InputRow` passes that on before the form is checked.
 */
export function askUnfinished(root: ParentNode | null | undefined): void {
  for (const input of root?.querySelectorAll('input') ?? [])
    if (input.validity.badInput) input.dispatchEvent(new Event('invalid', { cancelable: true }));
}

const touched = () => Boolean(window.matchMedia?.('(pointer: coarse)').matches);

/**
 * A cursor in a date opens the picker of a phone, and iOS writes today's date the
 * moment one opens over an empty field. So by touch the focus stops at the
 * field's edge, which for as long as it is there goes by the field's name and
 * reason. False where the cursor may go into the field.
 */
export function stopAtEdge(control: HTMLElement): boolean {
  const edge = touched() && control.closest<HTMLElement>('[data-field-shell]');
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
const emptyDate = (control: HTMLElement) =>
  control instanceof HTMLInputElement &&
  control.type.startsWith('date') &&
  control.value === '' &&
  !control.validity.badInput;

/**
 * The cursor goes to the first wrong field, and the whole field comes into
 * view: its label and its reason, not only the line the cursor is in. What
 * covers the edges of the scroller is the scroller's `scroll-padding` to say.
 */
export function focusFirstInvalid(root: ParentNode | null | undefined): void {
  const control = root?.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (!control) return;
  if (!emptyDate(control) || !stopAtEdge(control)) control.focus({ preventScroll: true });
  (control.closest('[data-field-shell]') ?? control).scrollIntoView({ block: 'nearest' });
}
