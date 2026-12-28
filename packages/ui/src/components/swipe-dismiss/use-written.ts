/**
 * Whether something has been written in a sheet since it was opened. It is only
 * in the sheet, and closing loses it, so a movement that may be a slip — a flick,
 * a tap beside the sheet — does not close one that has. The cross, Escape and the
 * handle pulled the whole way are meant, and close it as ever.
 *
 * What was there when the sheet opened does not count, and neither does a choice:
 * a tick, a colour, an account. Only the person takes back what they wrote, by
 * erasing it: a field that the sheet has emptied or taken away (hidden amounts)
 * leaves what was typed in the draft.
 *
 * Under «+» every kind of operation is a sheet of its own and the person sees one,
 * so what is written under one kind holds them all until «+» is closed.
 */
import { onScopeDispose } from 'vue';
import { prefersReducedMotion } from '../../motion/presets';
import { useSheetSwitch } from '../quick-action/sheet-switch';

type Field = HTMLInputElement | HTMLTextAreaElement;

/** Inputs nobody writes in. */
export const NOT_WRITTEN_IN = [
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'image',
  'hidden',
  'file',
]
  .map((type) => `:not([type="${type}"])`)
  .join('');
/** A search is typed anew in a second; anything else would be missed. */
const KEPT = `input:not([type="search"])${NOT_WRITTEN_IN}, textarea`;
/** A date stands in its field from the start, so it says nothing of what is left. */
const DATES = ['date', 'time', 'datetime-local', 'month'];

export interface Written {
  /** For the sheet itself, in its template: `v-on="written.on"`. */
  on: {
    input: (e: Event) => void;
    pointerdown: (e: Event) => void;
    keydown: (e: Event) => void;
    focusin: (e: Event) => void;
    click: (e: Event) => void;
  };
  any: () => boolean;
  /** For `@interact-outside`: the sheet stays while there is something to lose, and shows its cross. */
  hold: (e: Event) => void;
  /** The sheet goes on to another record without closing: what was written was of the last one. */
  forget: () => void;
}

export function useWritten(): Written {
  const sheets = useSheetSwitch();
  const me = Symbol('sheet');
  /** The fields of the sheet on the screen; it is a new element at every opening. */
  const fields = new Set<Field>();
  let sheet: HTMLElement | null = null;
  /** What the fields said before the press that is being made. */
  let before = new Map<Field, string>();

  function look(e: Event) {
    const now = e.currentTarget as HTMLElement;
    if (now === sheet) return;
    sheet = now;
    fields.clear();
    /* An opening begins with the focus coming in. Where kinds are switched it only came back, and what was written in it is there. */
    if (!sheets.opening) sheets.written.delete(me);
  }
  const keptIn = (within: HTMLElement) => [...within.querySelectorAll<Field>(KEPT)];

  function note(field: Field) {
    fields.add(field);
    sheets.written.set(me, sheets.kind?.());
  }

  function onInput(e: Event) {
    look(e);
    const field = e.target as Field;
    if (!field.matches(KEPT)) return;
    if (field.value) return note(field);
    fields.delete(field);
    /* Written before another kind was looked at, it is in fields that are new and not known here. */
    const left = keptIn(sheet!).some((other) => other.value && !DATES.includes(other.type));
    if (!fields.size && !left) sheets.written.delete(me);
  }

  /*
   * Before the click and not in its capture phase: Vue then compares the event with
   * the device's clock for every listener below, and a clock set back while the
   * sheet is open would leave its buttons dead.
   */
  function remember(e: Event) {
    look(e);
    before = new Map(keptIn(sheet!).map((field) => [field, field.value]));
  }

  /** An amount put in by a button is as much of a loss as a typed one. */
  function onClick(e: Event) {
    look(e);
    const was = before;
    setTimeout(() => {
      for (const [field, value] of was) if (field.value && field.value !== value) note(field);
    });
  }

  /** A long sheet takes its cross away as it scrolls, and a tap that did nothing would look like a dead end. */
  function showTheWayOut() {
    const top = sheet?.querySelector('[data-slot="sheet-grip"]');
    for (let el = top?.parentElement; el && sheet?.contains(el); el = el.parentElement)
      el.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }

  const any = () => sheets.written.size > 0;
  onScopeDispose(() => sheets.written.delete(me));

  return {
    on: {
      input: onInput,
      pointerdown: remember,
      keydown: remember,
      focusin: remember,
      click: onClick,
    },
    any,
    hold: (e) => {
      if (!any()) return;
      e.preventDefault();
      showTheWayOut();
    },
    forget() {
      fields.clear();
      sheets.written.delete(me);
    },
  };
}
