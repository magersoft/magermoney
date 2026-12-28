const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * The arrows of a radio group whose buttons are its only children: the next one
 * is chosen, both ends meet, and the focus follows the choice, as in a native
 * group.
 */
export function moveByArrows(
  event: KeyboardEvent,
  index: number,
  options: readonly { value: string }[],
  choose: (value: string) => void,
): void {
  const step = STEP[event.key];
  if (!step) return;
  event.preventDefault();
  const at = (index + step + options.length) % options.length;
  const next = options[at];
  if (!next) return;
  choose(next.value);
  const group = (event.currentTarget as HTMLElement).parentElement;
  (group?.children[at] as HTMLElement | undefined)?.focus();
}
