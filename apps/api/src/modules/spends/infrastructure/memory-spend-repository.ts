import { Addend } from '../../../shared/addend.js';
import type { SpendDto } from '@magermoney/contracts';
import { type Decimal } from '@magermoney/domain';
import { nextInstant, nextVersion } from '../../../shared/edits/memory-version.js';
import type { AccountRow } from '../../accounts/application/account-repository.js';
import type { MemoryBalanceRepository } from '../../accounts/infrastructure/memory-balance-repository.js';
import type { Spend, SpendRepository, Charge, SpendList } from '../application/spend-repository.js';

export class MemorySpendRepository implements SpendRepository {
  private rows = new Map<string, SpendDto[]>();
  constructor(private balances: MemoryBalanceRepository) {}
  private mine(user: string) {
    if (!this.rows.has(user)) this.rows.set(user, []);
    return this.rows.get(user)!;
  }
  async list(user: string, q: SpendList) {
    const { before } = q;
    const rows = this.mine(user)
      .filter(
        (s) =>
          !before ||
          s.spentOn < before.spentOn ||
          (s.spentOn === before.spentOn &&
            (s.createdAt < before.createdAt ||
              (s.createdAt === before.createdAt && s.id < before.id))),
      )
      .filter((s) => !q.budgetId || (s.budgetId ?? 'none') === q.budgetId)
      .filter(
        (s) =>
          (!q.from && !q.knownAfter) ||
          (q.from && s.spentOn >= q.from) ||
          (q.knownAfter && s.knownAt > q.knownAfter),
      )
      .sort(
        (a, b) =>
          b.spentOn.localeCompare(a.spentOn) ||
          b.createdAt.localeCompare(a.createdAt) ||
          b.id.localeCompare(a.id),
      );
    return rows.slice(0, q.limit);
  }
  async find(user: string, id: string) {
    return this.mine(user).find((s) => s.id === id) ?? null;
  }
  budgetTotal(user: string, id: string) {
    const rows = this.mine(user).filter((s) => s.budgetId === id);
    return {
      count: rows.length,
      total: rows.reduce((sum, s) => sum.plus(s.budgetAmount!), new Addend(0)).toFixed(),
    };
  }
  async has(user: string, account: string) {
    return this.mine(user).some((s) => s.accountId === account);
  }
  async currencyCount(user: string, code: string) {
    return this.mine(user).filter((s) => s.currency === code).length;
  }
  async insert(user: string, data: Spend) {
    const at = nextInstant();
    const row = { ...data, version: nextVersion(), createdAt: at, knownAt: at, updatedAt: at };
    this.mine(user).push(row);
    return row;
  }
  async update(user: string, data: Spend, knownChanged: boolean) {
    const old = (await this.find(user, data.id))!;
    const at = nextInstant();
    const row = {
      ...data,
      version: nextVersion(),
      createdAt: old.createdAt,
      knownAt: knownChanged ? at : old.knownAt,
      updatedAt: at,
    };
    const rows = this.mine(user);
    rows[rows.indexOf(old)] = row;
    return row;
  }
  async delete(user: string, id: string) {
    this.rows.set(
      user,
      this.mine(user).filter((s) => s.id !== id),
    );
    for (const e of this.balances.rows)
      if (e.userId === user && e.spendId === id)
        Object.assign(e, { spendId: null, version: nextVersion() });
  }
  async detach(user: string, budget: string) {
    for (const s of this.mine(user))
      if (s.budgetId === budget)
        await this.update(user, { ...s, budgetId: null, budgetAmount: null }, false);
  }
  private async trail(user: string, account: string) {
    return this.balances.listByAccount(user, account, Number.MAX_SAFE_INTEGER);
  }
  async charges(user: string, account: AccountRow) {
    const entries = await this.trail(user, account.id);
    const from = account.stated;
    const sums = new Map<string | null, Decimal>();
    for (const e of entries) {
      if (e.id === from?.id) break;
      if (e.spent)
        sums.set(e.spendId ?? null, (sums.get(e.spendId ?? null) ?? new Addend(0)).plus(e.spent));
    }
    const charges: Charge[] = this.mine(user)
      .filter(
        (s) =>
          s.accountId === account.id && s.way !== 'balance' && (!from || s.createdAt > from.at),
      )
      .map((s) => ({
        id: s.id,
        due: s.way === 'debit' ? s.accountAmount : '0',
        taken: sums.get(s.id)?.toFixed() ?? '0',
      }));
    if (sums.has(null)) charges.push({ id: null, due: '0', taken: sums.get(null)!.toFixed() });
    return charges;
  }
  async protected(user: string, account: string, entry: string, proposed?: string) {
    const rows = await this.trail(user, account);
    const target = rows.find((e) => e.id === entry)!;
    if (proposed === target.recordedAt) return false;
    if (this.mine(user).some((s) => s.accountId === account && s.updatedAt > target.createdAt))
      return true;
    const below = rows.filter((e) => e !== target);
    const stop = this.balances.stated(below);
    let sum = new Addend(0);
    for (const e of below) {
      if (e.id === stop?.id) break;
      if (!e.spendId && e.spent) sum = sum.plus(e.spent);
    }
    return !sum.isZero();
  }
}
