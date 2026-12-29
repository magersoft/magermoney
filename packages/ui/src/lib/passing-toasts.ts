import { toast } from './drop-toasts';

/*
 * What a toast says of a record that is done is over once the person starts on
 * the next one. A sheet comes up to the top of a low window, where toasts are:
 * it would lie on the name of what is being asked about, and under an open
 * dialog its button takes no press. A failure is another matter: it has to be
 * read, so it stays, and the sheet stands under it (`useSheetRoom`).
 */
const passing = new Set<string | number>();

/** Marks a toast about something done, by the id `toast()` gave: the next quick action or payday sheet takes it away. */
export function untilNextSheet(id: string | number): string | number {
  passing.add(id);
  return id;
}

export function takePassingToasts(): void {
  passing.forEach((id) => toast.dismiss(id));
  passing.clear();
}
