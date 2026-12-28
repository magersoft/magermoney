import { inject, provide, watch, type InjectionKey } from 'vue';
import { cameFrom } from '../../lib/cursor';

/**
 * What one sheet tells the next when the kind of operation is changed in it.
 *
 * Every kind is a sheet of its own, so a change of kind takes one down and puts
 * another in its place. For the person it is one sheet that stayed where it was:
 * the new one does not slide up again, the cursor goes where they were heading,
 * closing it still leads back to what opened the first, and a kind that is come
 * back to is as it was left.
 */
interface SheetSwitch {
  /**
   * How the kind was changed: by the arrows, by a press, or by a press while the
   * cursor was in a field. `undefined` for a sheet that is really opening.
   */
  by: 'keys' | 'touch' | 'typing' | undefined;
  /** What had the focus before the first sheet took it. */
  opener: HTMLElement | null;
  /** Which opening this is, counted; 0 where no kinds are switched. */
  opening: number;
  /** The sheets something is written in and not saved, in this opening (`useWritten`). */
  written: Map<symbol, string | undefined>;
  kind?: () => string;
}

const SHEET_SWITCH: InjectionKey<SheetSwitch> = Symbol('sheet-switch');

/** For whoever holds the sheets of all kinds: call `opened` as the first of them opens. */
export function provideSheetSwitch(kind?: () => string) {
  const state: SheetSwitch = { by: undefined, opener: null, opening: 0, kind, written: new Map() };
  provide(SHEET_SWITCH, state);
  return {
    /** Return to a form with a draft even after passing through an empty one. */
    writtenKind: () => [...state.written.values()].at(-1),
    opened() {
      state.by = undefined;
      state.opening += 1;
      state.written.clear();
      state.opener = cameFrom();
    },
  };
}

/** A sheet nobody switches gets a state of its own, which nothing ever fills in. */
export const useSheetSwitch = (): SheetSwitch =>
  inject(
    SHEET_SWITCH,
    () => ({ by: undefined, opener: null, opening: 0, written: new Map() }),
    true,
  );

/**
 * Fills a sheet's fields for a new opening. A sheet that only comes back within
 * the same one, because the person looked at another kind, keeps what they typed.
 */
export function useSheetStart(open: () => boolean, start: () => void): void {
  const sheet = useSheetSwitch();
  let filled: number | undefined;
  watch(
    open,
    (now) => {
      if (!now || (sheet.opening > 0 && filled === sheet.opening)) return;
      filled = sheet.opening;
      start();
    },
    { immediate: true },
  );
}
