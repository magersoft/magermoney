import { IDEMPOTENCY_TTL_DAYS, type Written } from '@magermoney/contracts';
import { addDays, type Clock } from '@magermoney/domain';

/** When a person wrote what has just arrived, by the clock of the server. */
export interface WrittenAt {
  /** What to date it by. ISO. */
  at: string;
  /**
   * What has come since this moment the person did not see. Null from an app that does
   * not say when it was written: then nobody is asked. ISO.
   */
  asOf: string | null;
  /** The keys of the device's own writes it was made after. */
  after: readonly string[];
  /** The records the device had changed by then, and what each change leaves on the Accounts. */
  edits: ReadonlyMap<string, NonNullable<Written['edits']>[number]>;
  /** The newest entry the person was shown on an Account, when this is their answer about it. */
  over: ReadonlyMap<string, string>;
}

/**
 * The device says how long ago it was, and the server counts back from its own clock
 * (ADR 0008). The future is now. Older than a write may wait on a device is no day to
 * date it by, for that is a clock put forward rather than a wait: then it is dated now,
 * and still asked about against the moment it claims.
 */
export function writtenAt(clock: Clock, written: Written | undefined): WrittenAt {
  const now = clock.now();
  const today = now.toISOString();
  if (!written) return { at: today, asOf: null, after: [], edits: new Map(), over: new Map() };
  const oldest = Date.parse(addDays(clock.today(), -IDEMPOTENCY_TTL_DAYS));
  const said = now.getTime() - Math.max(written.ago, 0);
  /* An age of nonsense goes no further back than the clock itself does. */
  const asOf = new Date(Math.max(said, 0)).toISOString();
  return {
    at: said >= oldest ? asOf : today,
    asOf,
    after: written.after ?? [],
    edits: new Map(written.edits?.map((e) => [e.id, e])),
    over: new Map(written.over?.map((o) => [o.accountId, o.entryId])),
  };
}

/** The clock as it stood when the person wrote it: a day is theirs, not the one it arrived on. */
export const clockAt = (at: string): Clock => ({
  now: () => new Date(at),
  today: () => at.slice(0, 10),
});

/** The latest of several moments, all as `toISOString` writes them. */
export const latestOf = (...moments: (string | null)[]): string =>
  moments.reduce<string>((max, m) => (m !== null && m > max ? m : max), '');
