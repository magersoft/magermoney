/**
 * A date with one part missing, as a browser holds it: nothing in `value`, and
 * only `validity.badInput` knows that something is there. The test DOM has no
 * parts to a date, so the state is put on the control. `event` is what the
 * browser says of it: Chromium says `input` when a whole date loses a part, and
 * while an empty one is being filled in there is only the `keyup`.
 */
export function halfWrite(input: Element, event?: 'input' | 'keyup'): void {
  (input as HTMLInputElement).value = '';
  Object.defineProperty(input, 'validity', {
    configurable: true,
    value: { badInput: true, valid: false },
  });
  if (event) input.dispatchEvent(new Event(event, { bubbles: true }));
}

/** The person finishes it, or empties it for good. */
export function finishWriting(input: Element, value: string): void {
  Object.defineProperty(input, 'validity', {
    configurable: true,
    value: { badInput: false, valid: true },
  });
  (input as HTMLInputElement).value = value;
  input.dispatchEvent(new Event(value === '' ? 'keyup' : 'input', { bubbles: true }));
}
