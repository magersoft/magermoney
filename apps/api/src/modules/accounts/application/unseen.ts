import {
  BALANCE_WRITTEN_SINCE,
  InflowDtoSchema,
  MOVED_BY_SHOWN,
  TransferDtoSchema,
  type MovedBalance,
  type MovedBy,
} from '@magermoney/contracts';
import { Decimal, Money } from '@magermoney/domain';
import type { Repos } from '../../../app.js';
import { ConflictError } from '../../../shared/errors/http.js';
import type { WrittenAt } from '../../../shared/written-at.js';
import type { InflowRow } from '../../inflows/application/inflow-repository.js';
import type { TransferRow } from '../../transfers/application/transfer-repository.js';
import type { AccountRow } from './account-repository.js';
import type { BalanceEntryRow } from './balance-repository.js';

const PAGE = 50;

type Journal = Pick<Repos, 'balances' | 'transfers' | 'inflows' | 'idempotency'>;
type Names = Pick<Repos, 'accounts' | 'incomeSources'>;

/** A Balance entry with the record behind it, and what of it is news to the person. */
interface Known {
  entry: BalanceEntryRow;
  transfer: TransferRow | null;
  inflow: InflowRow | null;
  /** What it puts on the Account, with a sign; null of a balance written anew. */
  moves: string | null;
}
export interface Unseen extends Known {
  /** They knew of the record, and it was changed since. What it was before is not kept. */
  edited: boolean;
}

async function* newestFirst(
  repos: Pick<Repos, 'balances'>,
  userId: string,
  accountId: string,
): AsyncGenerator<BalanceEntryRow> {
  for (let before: string | undefined; ;) {
    const page = await repos.balances.listByAccount(userId, accountId, PAGE, before);
    yield* page;
    const last = page.at(-1);
    if (page.length < PAGE || !last) return;
    before = `${last.recordedAt}|${last.id}`;
  }
}

/** What a Transfer puts on one of its Accounts, with a sign. */
const movedBy = (
  t: Pick<TransferRow, 'fromAccountId' | 'amountSent' | 'amountReceived'>,
  accountId: string,
): string => (t.fromAccountId === accountId ? `-${t.amountSent}` : t.amountReceived);

async function recordOf(
  repos: Pick<Repos, 'transfers' | 'inflows'>,
  userId: string,
  entry: BalanceEntryRow,
): Promise<Known> {
  const { transferId, inflowId, accountId } = entry;
  const transfer = transferId ? await repos.transfers.findById(userId, transferId) : null;
  const inflow = inflowId ? await repos.inflows.findById(userId, inflowId) : null;
  const moves = entry.spent
    ? new Decimal(entry.spent).negated().toFixed()
    : transfer
      ? movedBy(transfer, accountId)
      : (inflow?.creditedAmount ?? null);
  return { entry, transfer, inflow, moves };
}

/**
 * Whether the record was there at that moment and was changed later. An edit writes the
 * entry of an Inflow anew, and that of a Transfer where it stands.
 */
const changedSince = ({ entry, transfer, inflow }: Known, moment: string): boolean =>
  transfer
    ? entry.createdAt <= moment && transfer.updatedAt > moment
    : inflow !== null && inflow.createdAt <= moment && entry.createdAt > moment;

/** What of an answer tells the money it has moved: all of it is in what any release has stored. */
const MovedTransfer = TransferDtoSchema.pick({
  fromAccountId: true,
  toAccountId: true,
  amountSent: true,
  amountReceived: true,
});
const Credited = InflowDtoSchema.pick({ accountId: true, creditedAmount: true });

/**
 * What an answer to a create put on the Account; null where it put nothing there, and of a
 * balance, which is a number and not a movement.
 */
function putOn(accountId: string, answer: unknown): string | null {
  if (
    typeof answer === 'object' &&
    answer &&
    'way' in answer &&
    answer.way === 'debit' &&
    'accountId' in answer &&
    answer.accountId === accountId &&
    'accountAmount' in answer &&
    typeof answer.accountAmount === 'string'
  )
    return new Decimal(answer.accountAmount).negated().toFixed();
  const transfer = MovedTransfer.safeParse(answer).data;
  if (transfer)
    return [transfer.fromAccountId, transfer.toAccountId].includes(accountId)
      ? movedBy(transfer, accountId)
      : null;
  const inflow = Credited.safeParse(answer).data;
  return inflow?.accountId === accountId ? inflow.creditedAmount : null;
}

/** What the device's own writes have made, as they were answered: the person knew of it, whenever it arrived. */
async function madeBy(repos: Pick<Repos, 'idempotency'>, userId: string, keys: readonly string[]) {
  const made = new Map<unknown, object>();
  for (const key of new Set(keys)) {
    const found = await repos.idempotency.find(userId, key);
    const body = found?.response?.body;
    if (typeof body === 'object' && body !== null && 'id' in body) made.set(body.id, body);
  }
  return made;
}

/**
 * Leaves out what the device has made or changed to just this. One of its records that
 * holds another amount by now was changed elsewhere: they knew of it, and it is not what
 * they knew.
 */
async function notTheirOwn(
  repos: Pick<Repos, 'idempotency' | 'balances'>,
  userId: string,
  since: Unseen[],
  { after, edits }: WrittenAt,
): Promise<Unseen[]> {
  if (!since.length) return since;
  const made = await madeBy(repos, userId, after);
  // A spend appends corrections. Even an identical delta is a separate movement.
  const first = new Map<string, string | null>();
  for (const {
    entry: { spendId },
  } of since) {
    if (spendId && made.has(spendId) && !first.has(spendId))
      first.set(spendId, await repos.balances.firstSpendEntry(userId, spendId));
  }
  return since.flatMap((unseen) => {
    const { entry, moves } = unseen;
    if (made.has(entry.id)) return [];
    const id = entry.transferId ?? entry.inflowId ?? entry.spendId;
    const answer = made.get(id);
    /* Any of its changes: the later one may have been refused, and what is there is the earlier. */
    const changes = edits.filter((edit) => edit.id === id);
    if (!answer && !changes.length) return [unseen];
    const left = [
      answer && (!entry.spendId || first.get(entry.spendId) === entry.id)
        ? putOn(entry.accountId, answer)
        : null,
      ...changes.map((edit) => edit.moves?.[entry.accountId]),
    ];
    const same = left.some((l) => l != null && moves !== null && new Decimal(l).eq(moves));
    return same || changes.some((edit) => !edit.moves) ? [] : [{ ...unseen, edited: true }];
  });
}

/**
 * The entries of the Account the person did not know of when they wrote this: they came
 * since, whatever day they are dated by, and not from the same device. In an answer,
 * everything that lies over what they were shown; `'other'` when that is not there any
 * more. Newest first, and only behind the Account's lock.
 *
 * What came is always over what they knew: a Transfer or an Inflow is taken on top only,
 * and a balance dated under a known entry changes nothing of what is on the Account.
 */
export async function unseenEntries(
  repos: Journal,
  userId: string,
  accountId: string,
  written: WrittenAt,
): Promise<Unseen[] | 'other'> {
  const { asOf, over } = written;
  if (asOf === null) return [];
  const shown = over.get(accountId);
  const since: Unseen[] = [];
  let reached = false;
  for await (const entry of newestFirst(repos, userId, accountId)) {
    const known = await recordOf(repos, userId, entry);
    const edited = changedSince(known, asOf);
    reached = shown === undefined ? entry.createdAt <= asOf : entry.id === shown;
    if (!reached || edited) since.push({ ...known, edited });
    /* Only the newest of an Account can be changed, so there is no news below. */
    if (reached) break;
  }
  if (shown !== undefined && !reached) return 'other';
  return notTheirOwn(repos, userId, since, written);
}

/** `amount` and all these entries on top of it, or null where that is not to be worked out. */
export function withAll(amount: Money, entries: readonly Unseen[]): Money | null {
  let sum = amount;
  for (const { moves, edited } of entries) {
    if (moves === null || edited) return null;
    sum = sum.add(Money.of(moves, amount.currency))._unsafeUnwrap();
  }
  return sum;
}

/** The operations of a question as the person knows them by: what, when and how much. */
export async function toldOf(
  repos: Names,
  userId: string,
  unseen: readonly Unseen[] | 'other',
): Promise<Pick<MovedBalance, 'since' | 'more'>> {
  const all = unseen === 'other' ? [] : unseen;
  const since: MovedBy[] = [];
  for (const { entry, transfer, inflow, moves, edited } of all.slice(0, MOVED_BY_SHOWN)) {
    const other =
      transfer &&
      (transfer.fromAccountId === entry.accountId ? transfer.toAccountId : transfer.fromAccountId);
    const named = other
      ? await repos.accounts.findById(userId, other)
      : inflow && (await repos.incomeSources.findById(userId, inflow.incomeSourceId));
    since.push({
      kind: transfer ? 'transfer' : inflow ? 'inflow' : 'balance',
      ...(entry.spent
        ? { bySpend: true as const, spendId: entry.spendId ?? null, spent: entry.spent }
        : {}),
      edited,
      // Earlier clients read every 'balance' as the resulting balance. The delta is in spent.
      amount: entry.spent ? entry.amount : (moves ?? entry.amount),
      name: named?.name ?? null,
      cameAt: transfer && edited ? transfer.updatedAt : entry.createdAt,
      recordedAt: entry.recordedAt,
      receivedOn: inflow?.receivedOn ?? null,
    });
  }
  return { since, more: all.length - since.length };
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
  repos: Journal & Names,
  userId: string,
  landings: readonly Landing[],
  written: WrittenAt,
): Promise<ConflictError | null> {
  const moved: MovedBalance[] = [];
  for (const { account, now, then } of landings) {
    const unseen = await unseenEntries(repos, userId, account.id, written);
    const anew = unseen === 'other' ? unseen : unseen.filter((u) => u.entry.origin === 'manual');
    if (!anew.length) continue;
    const newest = await repos.balances.latest(userId, account.id);
    if (newest)
      moved.push({
        accountId: account.id,
        balance: now.toString(),
        together: then.toString(),
        entryId: newest.id,
        ...(await toldOf(repos, userId, anew)),
      });
  }
  return moved.length
    ? new ConflictError(
        BALANCE_WRITTEN_SINCE,
        'A balance was written after this and may count it',
        { moved },
      )
    : null;
}
