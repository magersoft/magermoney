import { cameFrom, focusField } from './cursor';

/**
 * The way back from a sheet or a question. Reka remembers `activeElement` and
 * puts the focus there: by touch that may be a field, whose keyboard would come
 * up by itself, and in Safari it is not the button that was tapped. A screen
 * that knows a better place prevents the event before this one hears it.
 */
export function useWayBack(opener: () => HTMLElement | null = () => null) {
  let from: HTMLElement | null = null;
  return {
    /** As it opens, before the focus has gone in. */
    remember(): void {
      from = cameFrom();
    },
    goBack(event: Event): void {
      const place = [opener(), from].find((el) => el?.isConnected);
      if (event.defaultPrevented || !place) return;
      event.preventDefault();
      focusField(place);
    },
  };
}
