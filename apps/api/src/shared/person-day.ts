import type { Clock, IsoDate } from '@magermoney/domain';

const HOUR = 3_600_000;
const dayAt = (clock: Clock, hours: number): IsoDate =>
  new Date(clock.now().getTime() + hours * HOUR).toISOString().slice(0, 10);

/** The latest day that has begun somewhere on Earth: UTC+14. A date after it is in the future. */
export const newestDay = (clock: Clock): IsoDate => dayAt(clock, 14);
/** The earliest day that is not over everywhere: UTC−12. */
export const oldestDay = (clock: Clock): IsoDate => dayAt(clock, -12);

/** The day the person says it is, when it can be; the server's own otherwise. */
export const personDay = (clock: Clock, said: IsoDate | undefined): IsoDate =>
  said !== undefined && said >= oldestDay(clock) && said <= newestDay(clock) ? said : clock.today();
