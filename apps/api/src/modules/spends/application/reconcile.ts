import { Addend } from '../../../shared/addend.js';
import { type Decimal, InsufficientFundsError, mayGoNegative } from '@magermoney/domain';
import { ok, err } from 'neverthrow';
import type { Repos } from '../../../app.js';
import type { AccountRow } from '../../accounts/application/account-repository.js';
import type { Spend, Charge } from './spend-repository.js';

type Change = { before?: Spend | undefined; after?: Spend | undefined };
const due = (s: Spend) => (s.way === 'debit' ? s.accountAmount : '0');

/** Plan before writing. A refusal returned from a unit of work does not roll it back.
 * The account lock covers both the plan and the returned writer. */
export async function reconcile(
  repos: Repos,
  user: string,
  account: AccountRow,
  { before, after }: Change = {},
) {
  const charges = await repos.spends.charges(user, account);
  if (!before && after && after.way !== 'balance')
    charges.push({ id: after.id, due: due(after), taken: '0' });
  if (before) {
    const held = charges.find((c) => c.id === before.id);
    // A later manual balance has absorbed this spend.
    if (held && after) held.due = due(after);
    if (held && !after) {
      held.id = null;
      held.due = '0';
    }
  }
  const changes = corrections(charges);
  let balance = new Addend(account.balance ?? '0');
  const moves: { spendId: string | null; amount: string; spent: string }[] = [];
  for (const { id, spent } of changes) {
    balance = balance.minus(spent);
    if (spent.gt(0) && balance.lt(0) && !mayGoNegative(account))
      return err(new InsufficientFundsError(account.currency, balance.abs().toFixed()));
    moves.push({ spendId: id, spent: spent.toFixed(), amount: balance.toFixed() });
  }
  return ok(async () => {
    for (const move of moves)
      await repos.balances.insert(user, {
        accountId: account.id,
        origin: 'spend',
        transferId: null,
        note: null,
        ...move,
        // The repository stamps spend movements at insertion under this lock.
        recordedAt: account.balanceRecordedAt!,
      });
  });
}

function corrections(charges: Charge[]) {
  const differences = new Map<string | null, Decimal>();
  for (const { id, due, taken } of charges) {
    const diff = new Addend(due).minus(taken);
    differences.set(id, diff.plus(differences.get(id) ?? '0'));
  }
  return Array.from(differences, ([id, spent]) => ({ id, spent }))
    .filter((m) => !m.spent.isZero())
    .sort((a, b) => a.spent.cmp(b.spent));
}
