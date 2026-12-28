import { onScopeDispose } from 'vue';
import { focusField } from '@magermoney/ui';
import { focusQuietly } from './screen-focus';

/** The button of another question («Delete?») goes away with it, so it is no place to come back to. */
function control(el: Element | null): HTMLElement | null {
  const found = el?.closest<HTMLElement>('a, button, input, select, textarea') ?? null;
  return found?.closest('[role="alertdialog"]') ? null : found;
}

/** The nearest thing a person can go on from: a field of the same form or sheet, or else its first button. */
function near(place: HTMLElement): HTMLElement | undefined {
  const around = place.closest('[role="dialog"], form, main');
  for (const what of ['input, select, textarea', 'button, a[href]'])
    for (const element of around?.querySelectorAll<HTMLElement>(what) ?? [])
      if (!element.matches(':disabled') && element.tabIndex >= 0) return element;
  return undefined;
}

/**
 * Where the person was when a question came up over the screen, for the
 * questions nobody opened with a button of their own: «show amounts?», «leave
 * without saving?». `remember` as it is asked, `goBack` once it is gone.
 */
export function useAskedFrom() {
  /* Safari does not focus a button that was pressed, so what was pressed is remembered here. */
  let pressed: HTMLElement | null = null;
  let askedFrom: HTMLElement | null = null;
  const press = (event: Event) => {
    pressed = control(event.target as Element) ?? pressed;
  };
  document.addEventListener('click', press, true);
  onScopeDispose(() => document.removeEventListener('click', press, true));

  return {
    remember(): void {
      askedFrom = control(document.activeElement);
    },
    /**
     * Back to where the person was, or to the name of the screen: never to
     * nowhere. A button that asked may be disabled by now — over an amount that
     * is missing — and cannot take the focus itself.
     */
    goBack(): void {
      for (const asker of [askedFrom, pressed]) {
        if (!asker?.isConnected) continue;
        const place = asker.matches(':disabled') ? near(asker) : asker;
        /* By touch a field is come back to at its edge: the keyboard waits for a tap on it. */
        focusField(place);
        const at = document.activeElement;
        if (place && at && at !== document.body && at.contains(place)) return;
      }
      const screen = document.querySelector('main');
      const name = screen?.querySelector('h1') ?? screen;
      if (name) focusQuietly(name);
    },
  };
}
