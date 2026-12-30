export type BalanceOrigin = 'manual' | 'transfer' | 'inflow' | 'spend';

export interface BalanceEntryRow {
  /** Which state of the row this is; the repository says it (ADR 0031). */
  version?: string | undefined;
  id: string;
  userId: string;
  accountId: string;
  amount: string;
  recordedAt: string; // ISO
  origin: BalanceOrigin;
  spendId?: string | null;
  spent?: string | null;
  transferId: string | null;
  /** Set exactly when origin = 'inflow'. */
  inflowId: string | null;
  note: string | null;
  /** The order of writing among entries of one moment, and nothing else. */
  createdAt: string; // ISO
}
/** `inflowId` is optional on the way in, so manual and transfer writers need not mention it. */
export type NewBalanceEntry = Omit<
  BalanceEntryRow,
  'id' | 'version' | 'userId' | 'createdAt' | 'inflowId'
> & {
  inflowId?: string | null;
};
export type BalanceEntryPatch = Partial<Pick<BalanceEntryRow, 'amount' | 'recordedAt' | 'note'>>;

export interface BalanceRepository {
  listByAccount(
    userId: string,
    accountId: string,
    limit: number,
    before?: string,
  ): Promise<BalanceEntryRow[]>;
  latest(userId: string, accountId: string): Promise<BalanceEntryRow | null>;
  findById(userId: string, id: string): Promise<BalanceEntryRow | null>;
  /** The create key can only cover the original debit, never a later correction. */
  firstSpendEntry(userId: string, spendId: string): Promise<string | null>;
  findByTransfer(userId: string, transferId: string): Promise<BalanceEntryRow[]>;
  /** A credited inflow has exactly one entry. */
  findByInflow(userId: string, inflowId: string): Promise<BalanceEntryRow | null>;
  /**
   * The entry is written after every other one of the same moment (`recordedAt`), and holds
   * the balance over them; so is one an `update` gives the moment of another. Whoever writes
   * holds the account (`accounts.lock`): only behind that lock is «after» settled.
   */
  insert(userId: string, data: NewBalanceEntry): Promise<BalanceEntryRow>;
  update(userId: string, id: string, patch: BalanceEntryPatch): Promise<BalanceEntryRow | null>;
  delete(userId: string, id: string): Promise<boolean>;
  deleteByTransfer(userId: string, transferId: string): Promise<number>;
  deleteByInflow(userId: string, inflowId: string): Promise<number>;
}

/** The cursor is the last row seen; rows strictly older come next. */
export const parseCursor = (before: string): { recordedAt: string; id: string } => {
  const [recordedAt, id] = before.split('|') as [string, string];
  return { recordedAt, id };
};

/** Newest first: recordedAt desc, then createdAt desc, then id desc as a final tiebreak. */
export const newestFirst = (a: BalanceEntryRow, b: BalanceEntryRow): number =>
  b.recordedAt.localeCompare(a.recordedAt) ||
  b.createdAt.localeCompare(a.createdAt) ||
  b.id.localeCompare(a.id);
