let last = 0;

/** Stands in for `xmin`: every write of a row gives it a version nobody has seen (ADR 0031). */
export const nextVersion = (): string => String(++last);
