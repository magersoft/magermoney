import type { AccountColorway, AccountKind, CardType } from '@magermoney/domain';

export interface AccountRow {
  /** Which state of the row this is; the repository says it (ADR 0031). */
  version?: string | undefined;
  /** The same with the amount it shows, which is a row of its own. */
  versionWithAmount?: string | undefined;
  id: string;
  userId: string;
  name: string;
  bank: string;
  country: string;
  currency: string;
  kind: AccountKind;
  cardType: CardType | null;
  isSpending: boolean;
  isPinned: boolean;
  cardLast4: string | null;
  cardNetwork: string | null;
  cardTier: string | null;
  cardExpires: string | null; // YYYY-MM-DD
  /** The colour the owner picked, or null for the currency's own. */
  colorway: AccountColorway | null;
  note: string | null;
  sortOrder: number;
  archivedAt: string | null; // ISO
  /** The link managed by older clients. */
  goalId: string | null;
  goalIds?: string[];
  hasSpends?: boolean;
  current?: { id: string; version: string } | null;
  stated?: { id: string; version: string; amount: string; at: string } | null;
  /** Latest balance entry, joined. */
  balance: string | null;
  balanceRecordedAt: string | null;
  /** Latest entry the owner wrote themselves (`origin = 'manual'`). */
  balanceDeclaredAt: string | null;
  /** The first entry the owner wrote themselves, by when they wrote it. */
  firstBalance: { amount: string; createdAt: string } | null;
}

/*
 * `goalId` is not part of a new Account: an Account is linked to a Goal from
 * the Goal's side, by a new Goal or from its own screen. It is patchable, and
 * only patchable.
 */
export type NewAccount = Omit<
  AccountRow,
  | 'id'
  | 'version'
  | 'versionWithAmount'
  | 'userId'
  | 'archivedAt'
  | 'goalId'
  | 'goalIds'
  | 'hasSpends'
  | 'current'
  | 'stated'
  | 'balance'
  | 'balanceRecordedAt'
  | 'balanceDeclaredAt'
  | 'firstBalance'
>;
export type AccountPatch = Partial<NewAccount> & { goalId?: string | null; goalIds?: string[] };
export interface OpeningBalance {
  amount: string;
  recordedAt: string;
  note?: string | null;
}

export interface AccountRepository {
  list(userId: string): Promise<AccountRow[]>;
  /** Only active marks count when choosing the accounts to watch (ADR 0033). */
  hasSpendingAccount(userId: string): Promise<boolean>;
  findById(userId: string, id: string): Promise<AccountRow | null>;
  /**
   * Row locks for the duration of the unit of work (`for update` in pg). Returns the rows found.
   *
   * Whatever changes more than one account calls this, or `lockAll`, before its first
   * write: both take the rows by id. A statement that changes several rows takes them in
   * an order of its own, and two orders are a deadlock. After the accounts come the
   * income source, the currency, the category and the goal (ADR 0031).
   */
  lock(userId: string, ids: string[]): Promise<AccountRow[]>;
  /** The same for all of the person's accounts, where which of them change is only known inside. */
  lockAll(userId: string): Promise<void>;
  create(userId: string, data: NewAccount, opening?: OpeningBalance): Promise<AccountRow>;
  update(userId: string, id: string, patch: AccountPatch): Promise<AccountRow | null>;
  setArchived(userId: string, id: string, archivedAt: string | null): Promise<AccountRow | null>;
  delete(
    userId: string,
    id: string,
  ): Promise<'deleted' | 'not_found' | 'has_transfers' | 'has_inflows' | 'has_snapshots'>;
  /** The accounts funding one goal. */
  listByGoal(userId: string, goalId: string): Promise<AccountRow[]>;
  /** Sets or clears the goal on one account; returns the row, or null when it is not the user's. */
  setGoal(userId: string, accountId: string, goalId: string | null): Promise<AccountRow | null>;
  /** Clears the goal on every account that funds it; returns how many were released. */
  clearGoal(userId: string, goalId: string): Promise<number>;
  /** Assigns sort_order 0..n-1 in the given order. False if any id is not the user's. */
  reorder(userId: string, ids: string[]): Promise<boolean>;
  countEntries(userId: string, id: string): Promise<number>;
}
