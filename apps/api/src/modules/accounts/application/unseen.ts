import { BALANCE_WRITTEN_SINCE, type MovedBalance } from '@magermoney/contracts';
import { Money } from '@magermoney/domain';
import type { Repos } from '../../../app.js';
import { ConflictError } from '../../../shared/errors/http.js';
import type { WrittenAt } from '../../../shared/written-at.js';
import type { AccountRow } from './account-repository.js';
import type { BalanceEntryRow } from './balance-repository.js';

const PAGE = 50;

/** The entries of the Account down to the one `until` names, newest first; `reached` when there is one. */
async function entriesDownTo(
  repos: Pick<Repos, 'balances'>,
  userId: string,
  accountId: string,
  until: (entry: BalanceEntryRow) => boolean,
) {
  const since: BalanceEntryRow[] = [];
  for (let before: string | undefined; ;) {
    const page = await repos.balances.listByAccount(userId, accountId, PAGE, before);
    for (const entry of page) {
      if (until(entry)) return { since, reached: true };
      since.push(entry);
    }
    const last = page.at(-1);
    if (page.length < PAGE || !last) return { since, reached: false };
    before = `${last.recordedAt}|${last.id}`;
  }
}

/** What the device's own writes have made: the person knew of them, whenever they arrived. */
async function madeBy(repos: Pick<Repos, 'idempotency'>, userId: string, keys: readonly string[]) {
  const ids = new Set<unknown>();
  for (const key of new Set(keys)) {
    const found = await repos.idempotency.find(userId, key);
    const body = found?.response?.body;
    if (typeof body === 'object' && body !== null && 'id' in body) ids.add(body.id);
  }
  return ids;
}

/**
 * The entries of the Account the person did not know of when they wrote this: they came
 * since, and not from the same device. In an answer, everything that lies over what they
 * were shown; `'other'` when that is not there any more. Newest first, and only behind
 * the Account's lock.
 */
export async function unseenEntries(
  repos: Pick<Repos, 'balances' | 'idempotency'>,
  userId: string,
  accountId: string,
  { asOf, after, over }: WrittenAt,
): Promise<BalanceEntryRow[] | 'other'> {
  const shown = over.get(accountId);
  if (shown !== undefined) {
    const { since, reached } = await entriesDownTo(repos, userId, accountId, (e) => e.id === shown);
    return reached ? since : 'other';
  }
  if (asOf === null) return [];
  const { since } = await entriesDownTo(repos, userId, accountId, (e) => e.recordedAt <= asOf);
  if (!since.length || !after.length) return since;
  const own = await madeBy(repos, userId, after);
  return since.filter((e) => ![e.id, e.transferId, e.inflowId].some((id) => own.has(id)));
}

/** What a Transfer or a credited Inflow put on the Account; a balance written anew puts nothing. */
async function movedBy(
  repos: Pick<Repos, 'transfers' | 'inflows'>,
  userId: string,
  entry: BalanceEntryRow,
): Promise<string | null> {
  if (entry.transferId !== null) {
    const transfer = await repos.transfers.findById(userId, entry.transferId);
    if (!transfer) return null;
    return transfer.fromAccountId === entry.accountId
      ? `-${transfer.amountSent}`
      : transfer.amountReceived;
  }
  if (entry.inflowId === null) return null;
  return (await repos.inflows.findById(userId, entry.inflowId))?.creditedAmount ?? null;
}

/** `amount` and all these entries on top of it, or null where one of them is a balance written anew. */
export async function withAll(
  repos: Pick<Repos, 'transfers' | 'inflows'>,
  userId: string,
  amount: Money,
  entries: readonly BalanceEntryRow[],
): Promise<Money | null> {
  let sum = amount;
  for (const entry of entries) {
    const moved = await movedBy(repos, userId, entry);
    if (moved === null) return null;
    sum = sum.add(Money.of(moved, amount.currency))._unsafeUnwrap();
  }
  return sum;
}

export interface Landing {
  account: AccountRow;
  /** What is on the Account now, and what it would be with what is being written. */
  now: Money;
  then: Money;
}

/**
 * Before a Transfer or a credited Inflow is put on a balance: the Accounts whose balance
 * was written anew since the person wrote this, somewhere else. It may count this money
 * already, and only the person can tell. Nothing to ask is `null`.
 */
export async function countedSince(
  repos: Pick<Repos, 'balances' | 'idempotency'>,
  userId: string,
  landings: readonly Landing[],
  written: WrittenAt,
): Promise<ConflictError | null> {
  const moved: MovedBalance[] = [];
  for (const { account, now, then } of landings) {
    const unseen = await unseenEntries(repos, userId, account.id, written);
    if (unseen !== 'other' && !unseen.some((e) => e.origin === 'manual')) continue;
    const newest = await repos.balances.latest(userId, account.id);
    if (newest)
      moved.push({
        accountId: account.id,
        balance: now.toString(),
        together: then.toString(),
        entryId: newest.id,
      });
  }
  return moved.length
    ? new ConflictError(
        BALANCE_WRITTEN_SINCE,
        'A balance was written after this and may count it',
        {
          moved,
        },
      )
    : null;
}
