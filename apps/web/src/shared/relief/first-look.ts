/**
 * The body is looked over once per visit: the lamp runs along it and the discs
 * breathe. Home is opened many times a day, and the second time the same
 * flourish is in the way, so it belongs to the first stage after a cold start.
 */
let looked = false;

/** True once, for the first stage that asks. */
export function claimFirstLook(): boolean {
  if (looked) return false;
  looked = true;
  return true;
}
