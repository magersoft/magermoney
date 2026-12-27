/**
 * The month that was closed a moment ago, handed from the close to the month's
 * own screen, where it comes up into the relief once. It is asked for once and
 * forgotten: coming back to the month, or reloading it, is not closing it.
 */
let closed: string | null = null;

export function markJustClosed(monthKey: string): void {
  closed = monthKey;
}

/** True once, for the month that was closed. */
export function claimJustClosed(monthKey: string): boolean {
  if (closed !== monthKey) return false;
  closed = null;
  return true;
}
