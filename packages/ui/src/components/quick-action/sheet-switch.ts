import { inject, provide, type InjectionKey } from 'vue';

/**
 * What one sheet tells the next when the kind of operation is changed in it.
 *
 * Every kind is a sheet of its own, so a change of kind takes one down and puts
 * another in its place. For the person it is one sheet that stayed where it was:
 * the new one does not slide up again, the cursor goes where they were heading,
 * and closing it still leads back to what opened the first.
 */
interface SheetSwitch {
  /** How the kind was changed; `undefined` for a sheet that is really opening. */
  by: 'keys' | 'touch' | undefined;
  /** What had the focus before the first sheet took it. */
  opener: HTMLElement | null;
}

const SHEET_SWITCH: InjectionKey<SheetSwitch> = Symbol('sheet-switch');

/** For whoever holds the sheets of all kinds: call `opened` as the first of them opens. */
export function provideSheetSwitch(): { opened: () => void } {
  const state: SheetSwitch = { by: undefined, opener: null };
  provide(SHEET_SWITCH, state);
  return {
    opened() {
      state.by = undefined;
      state.opener = document.activeElement as HTMLElement | null;
    },
  };
}

/** A sheet nobody switches gets a state of its own, which nothing ever fills in. */
export const useSheetSwitch = (): SheetSwitch =>
  inject(SHEET_SWITCH, () => ({ by: undefined, opener: null }), true);
