import type { SnapshotDto } from '@magermoney/contracts';

/** A stored Snapshot with its rows, as the API answers with it, plus whose it is. */
export interface SnapshotRow {
  /** Which state of the row this is; the repository says it (ADR 0031). */
  version?: string | undefined;
  id: string;
  userId: string;
  /** `YYYY-MM`: the month closed (stored as its first day). */
  month: string;
  kind: 'closed' | 'legacy';
  takenOn: string | null;
  /** The moment the balances were written, a retake's own; null for legacy. ISO. */
  takenAt: string | null;
  plannedOutgoUsd: string | null;
  comment: string | null;
  /** Ordered by account id. */
  balances: SnapshotDto['balances'];
  /** Ordered by base. */
  rates: SnapshotDto['rates'];
  /** Ordered by currency. */
  totals: SnapshotDto['totals'];
}

/** What a close freezes, or a retake freezes again. */
export interface FrozenMonth {
  takenOn: string;
  plannedOutgoUsd: string | null;
  comment: string | null;
  balances: SnapshotDto['balances'];
  rates: SnapshotDto['rates'];
}
export interface NewClosedSnapshot extends FrozenMonth {
  month: string;
}
export interface NewLegacySnapshot {
  month: string;
  takenOn: string | null;
  comment: string | null;
  totals: SnapshotDto['totals'];
}

/**
 * Every method filters by `userId`; one person never reads or writes another's
 * months. A write spans the Snapshot and its rows, so call the writing methods
 * on the repositories a `deps.uow` hands out: on the pool, a failure halfway
 * would leave a month without its balances or rates.
 */
export interface SnapshotRepository {
  /** Every Snapshot of the person with its rows, by month. */
  list(userId: string): Promise<SnapshotRow[]>;
  /** When each month was closed, by month, without what it froze. */
  closes(userId: string): Promise<Pick<SnapshotRow, 'month' | 'kind' | 'takenOn' | 'takenAt'>[]>;
  findById(userId: string, id: string): Promise<SnapshotRow | null>;
  /** Null when the person already has a Snapshot for that month; nothing is written then. */
  insertClosed(userId: string, data: NewClosedSnapshot): Promise<SnapshotRow | null>;
  /**
   * Replaces what a closed Snapshot froze, its day and its comment. Null when
   * it is not the person's closed one. Its first statement locks the
   * Snapshot's row, so a second retake of the same month that got this far
   * waits for this one and then replaces the rows it wrote.
   */
  replaceClosed(userId: string, id: string, data: FrozenMonth): Promise<SnapshotRow | null>;
  /** Writes imported months; returns how many. */
  insertLegacy(userId: string, rows: NewLegacySnapshot[]): Promise<number>;
  /** Deletes the person's legacy Snapshots of those months, never a closed one; returns how many. */
  deleteLegacy(userId: string, months: string[]): Promise<number>;
}
