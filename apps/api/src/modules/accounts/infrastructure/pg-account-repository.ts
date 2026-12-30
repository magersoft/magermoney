import { journal } from './statement.js';
import type { Sql } from '../../../shared/db/client.js';
import type {
  AccountPatch,
  AccountRepository,
  AccountRow,
  NewAccount,
  OpeningBalance,
} from '../application/account-repository.js';

type Raw = Omit<
  AccountRow,
  'archivedAt' | 'balanceRecordedAt' | 'balanceDeclaredAt' | 'firstBalance'
> & {
  archivedAt: Date | null;
  balanceRecordedAt: Date | null;
  balanceDeclaredAt: Date | null;
  firstAmount: string | null;
  firstCreatedAt: Date | null;
};
const fromRaw = ({ firstAmount, firstCreatedAt, ...r }: Raw): AccountRow => ({
  ...r,
  archivedAt: r.archivedAt?.toISOString() ?? null,
  balanceRecordedAt: r.balanceRecordedAt?.toISOString() ?? null,
  balanceDeclaredAt: r.balanceDeclaredAt?.toISOString() ?? null,
  firstBalance:
    firstAmount !== null && firstCreatedAt
      ? { amount: firstAmount, createdAt: firstCreatedAt.toISOString() }
      : null,
});

/** `card_expires` is a `date`: read it as text so no timezone can shift the day. */
const SELECT = `
  select a.id, a.xmin::text as version, concat(a.xmin, '.', b.version) as version_with_amount, a.user_id, a.name, a.bank, a.country, a.currency, a.kind, a.card_type, a.is_spending, a.is_pinned,
         a.card_last4, a.card_network, a.card_tier, to_char(a.card_expires, 'YYYY-MM-DD') as card_expires,
         a.colorway, a.note, a.sort_order, a.archived_at, a.goal_id,
         array(select ga.goal_id from goal_accounts ga where ga.user_id=a.user_id and ga.account_id=a.id order by ga.goal_id) as goal_ids,
         exists(select 1 from spends x where x.account_id=a.id and x.user_id=a.user_id) as has_spends,
         case when b.id is not null then json_build_object('id', b.id, 'version', b.version::text) end as current,
         case when s.id is not null then json_build_object('id', s.id, 'version', s.version, 'amount', s.amount::text,
            'at', to_char(s.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) end as stated,
         b.amount::text as balance, b.recorded_at as balance_recorded_at,
         d.recorded_at as balance_declared_at,
         f.amount::text as first_amount, f.created_at as first_created_at
  from accounts a
  left join lateral (
    select id, xmin as version, amount, recorded_at from balance_entries e
    where e.account_id = a.id and e.user_id = a.user_id
    order by e.recorded_at desc, e.created_at desc, e.id desc
    limit 1
  ) b on true
  left join lateral (
    ${journal()}
    select * from trail where is_stated order by position limit 1
  ) s on true
  left join lateral (
    select recorded_at from balance_entries e
    where e.account_id = a.id and e.user_id = a.user_id and e.origin = 'manual'
    order by e.recorded_at desc
    limit 1
  ) d on true
  left join lateral (
    select amount, created_at from balance_entries e
    where e.account_id = a.id and e.user_id = a.user_id and e.origin = 'manual'
    order by e.created_at, e.id
    limit 1
  ) f on true`;

const toColumns = (p: AccountPatch): Record<string, unknown> => {
  const d: Record<string, unknown> = {};
  if (p.name !== undefined) d.name = p.name;
  if (p.bank !== undefined) d.bank = p.bank;
  if (p.country !== undefined) d.country = p.country;
  if (p.currency !== undefined) d.currency = p.currency;
  if (p.kind !== undefined) d.kind = p.kind;
  if (p.cardType !== undefined) d.card_type = p.cardType;
  if (p.isSpending !== undefined) d.is_spending = p.isSpending;
  if (p.isPinned !== undefined) d.is_pinned = p.isPinned;
  if (p.cardLast4 !== undefined) d.card_last4 = p.cardLast4;
  if (p.cardNetwork !== undefined) d.card_network = p.cardNetwork;
  if (p.cardTier !== undefined) d.card_tier = p.cardTier;
  if (p.cardExpires !== undefined) d.card_expires = p.cardExpires;
  if (p.colorway !== undefined) d.colorway = p.colorway;
  if (p.note !== undefined) d.note = p.note;
  if (p.sortOrder !== undefined) d.sort_order = p.sortOrder;
  if (p.goalId !== undefined) d.goal_id = p.goalId;
  return d;
};

export class PgAccountRepository implements AccountRepository {
  constructor(private readonly sql: Sql) {}
  async hasSpendingAccount(userId: string) {
    const [row] = await this.sql<{ marked: boolean }[]>`select exists(
      select 1 from accounts where user_id=${userId} and is_spending and archived_at is null
    ) as marked`;
    return row!.marked;
  }
  async list(userId: string) {
    const rows = await this.sql<
      Raw[]
    >`${this.sql.unsafe(SELECT)} where a.user_id = ${userId} order by a.sort_order, a.name`;
    return rows.map(fromRaw);
  }
  async findById(userId: string, id: string) {
    const [row] = await this.sql<
      Raw[]
    >`${this.sql.unsafe(SELECT)} where a.user_id = ${userId} and a.id = ${id}`;
    return row ? fromRaw(row) : null;
  }
  async lock(userId: string, ids: string[]) {
    // Lock the account rows first (sorted, so two transfers over the same pair never deadlock), then read with balances.
    await this
      .sql`select id from accounts where user_id = ${userId} and id in ${this.sql(ids)} order by id for update`;
    const rows = await this.sql<
      Raw[]
    >`${this.sql.unsafe(SELECT)} where a.user_id = ${userId} and a.id in ${this.sql(ids)}`;
    return rows.map(fromRaw);
  }
  async lockAll(userId: string) {
    await this.sql`select id from accounts where user_id = ${userId} order by id for update`;
  }
  async create(userId: string, data: NewAccount, opening?: OpeningBalance) {
    const [created] = await this.sql<
      { id: string }[]
    >`insert into accounts ${this.sql({ ...toColumns(data), user_id: userId })} returning id`;
    if (opening)
      await this
        .sql`insert into balance_entries (user_id, account_id, amount, recorded_at, origin, note) values (${userId}, ${created!.id}, ${opening.amount}, ${opening.recordedAt}, 'manual', ${opening.note ?? null})`;
    return (await this.findById(userId, created!.id))!;
  }
  async update(userId: string, id: string, patch: AccountPatch) {
    const data = toColumns(patch);
    if (patch.goalIds) {
      // The caller holds the account. Even a change to secondary links advances its xmin.
      const ids = this.sql.array(patch.goalIds);
      await this
        .sql`delete from goal_accounts where user_id=${userId} and account_id=${id} and not (goal_id=any(${ids}::uuid[]))`;
      await this.sql`insert into goal_accounts(user_id,account_id,goal_id)
        select ${userId},${id},unnest(${ids}::uuid[]) on conflict do nothing`;
      await this.sql`update accounts set goal_id = goal_id where user_id=${userId} and id=${id}`;
    }
    if (Object.keys(data).length > 0)
      await this
        .sql`update accounts set ${this.sql(data)} where user_id = ${userId} and id = ${id}`;
    return this.findById(userId, id);
  }
  async listByGoal(userId: string, goalId: string) {
    const rows = await this.sql<
      Raw[]
    >`${this.sql.unsafe(SELECT)} where a.user_id = ${userId} and exists (select 1 from goal_accounts ga where ga.user_id=a.user_id and ga.account_id=a.id and ga.goal_id=${goalId}) order by a.sort_order, a.name`;
    return rows.map(fromRaw);
  }
  async setGoal(userId: string, accountId: string, goalId: string | null) {
    await this
      .sql`update accounts set goal_id = ${goalId} where user_id = ${userId} and id = ${accountId}`;
    return this.findById(userId, accountId);
  }
  async clearGoal(userId: string, goalId: string) {
    const changed = await this.sql<{ accountId: string }[]>`delete from goal_accounts
      where user_id=${userId} and goal_id=${goalId} returning account_id`;
    if (changed.length)
      await this
        .sql`update accounts set goal_id=goal_id where user_id=${userId} and id=any(${this.sql.array(changed.map((r) => r.accountId))}::uuid[])`;
    return changed.count;
  }
  async setArchived(userId: string, id: string, archivedAt: string | null) {
    await this
      .sql`update accounts set archived_at = ${archivedAt} where user_id = ${userId} and id = ${id}`;
    return this.findById(userId, id);
  }
  async delete(userId: string, id: string) {
    const [t] = await this.sql<
      { n: number }[]
    >`select count(*)::int as n from transfers where user_id = ${userId} and (from_account_id = ${id} or to_account_id = ${id})`;
    if (t!.n > 0) return 'has_transfers' as const;
    const [i] = await this.sql<
      { n: number }[]
    >`select count(*)::int as n from inflows where user_id = ${userId} and account_id = ${id}`;
    if (i!.n > 0) return 'has_inflows' as const;
    // A closed month froze its balance; the row the Snapshot points at must stay.
    const [s] = await this.sql<
      { n: number }[]
    >`select count(*)::int as n from snapshot_balances where user_id = ${userId} and account_id = ${id}`;
    if (s!.n > 0) return 'has_snapshots' as const;
    const res = await this.sql`delete from accounts where user_id = ${userId} and id = ${id}`;
    return res.count > 0 ? ('deleted' as const) : ('not_found' as const);
  }
  async reorder(userId: string, ids: string[]) {
    const [owned] = await this.sql<
      { n: number }[]
    >`select count(*)::int as n from accounts where user_id = ${userId} and id in ${this.sql(ids)}`;
    if (owned!.n !== ids.length) return false;
    await this.sql`
      update accounts a set sort_order = v.ord - 1
      from (select * from unnest(${this.sql.array(ids)}::uuid[]) with ordinality as t(id, ord)) v
      where a.id = v.id and a.user_id = ${userId}`;
    return true;
  }
  async countEntries(userId: string, id: string) {
    const [row] = await this.sql<
      { n: number }[]
    >`select count(*)::int as n from balance_entries where user_id = ${userId} and account_id = ${id}`;
    return row!.n;
  }
}
