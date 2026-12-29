import { addDays, type IsoDate } from '@magermoney/domain';

/**
 * How far before a window its Inflows are read from. A window starts on the day
 * after a close, but an Inflow of the closing day, or of a day before it,
 * written down after the close is not in that Snapshot: it belongs to the
 * window that goes on (`sideOfInflow` tells which).
 */
const BEFORE = 7;

export const readFrom = (from: IsoDate): IsoDate => addDays(from, -BEFORE);
