let last = 0;

/** Stands in for `xmin`: every write of a row gives it a version nobody has seen (ADR 0031). */
export const nextVersion = (): string => String(++last);

let lastAt = 0;
/** A clock this far behind the last row was put back by a test, which starts its own time. */
const PUT_BACK = 60_000;

/** Stands in for `default now()`: the moment a row is written, later than that of every row before it. */
export const nextInstant = (): string => {
  const now = Date.now();
  lastAt = now < lastAt - PUT_BACK ? now : Math.max(now, lastAt + 1);
  return new Date(lastAt).toISOString();
};
