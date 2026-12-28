import type { IsoDate } from '@magermoney/domain';

/**
 * The local day an instant fell on, as the calendar string the rest of the app speaks.
 * A file of its own: the start needs this line and not what `account-period` counts.
 */
export function localDay(iso: string): IsoDate {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
