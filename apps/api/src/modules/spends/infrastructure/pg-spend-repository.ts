import type { SpendDto } from '@magermoney/contracts';
import type { Sql } from '../../../shared/db/client.js';
import type { AccountRow } from '../../accounts/application/account-repository.js';
import { accountInstant } from '../../accounts/infrastructure/account-instant.js';
import { journal } from '../../accounts/infrastructure/statement.js';
import type { Spend, SpendRepository, Charge, SpendList } from '../application/spend-repository.js';

const instant = (name: string) =>
  `to_char(${name} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${name}`;
const cols = `id,xmin::text as version,account_id,way,amount,currency,account_amount,budget_id,budget_amount,
 spent_on::text as spent_on,note,${instant('created_at')},${instant('known_at')},${instant('updated_at')}`;
const fields = (s: Spend) => ({
  way: s.way,
  amount: s.amount,
  currency: s.currency,
  account_amount: s.accountAmount,
  budget_id: s.budgetId,
  budget_amount: s.budgetAmount,
  spent_on: s.spentOn,
  note: s.note,
});

export class PgSpendRepository implements SpendRepository {
  constructor(private readonly sql: Sql) {}
  async list(user: string, q: SpendList) {
    const sql = this.sql;
    const budget =
      q.budgetId === 'none'
        ? sql`and budget_id is null`
        : q.budgetId
          ? sql`and budget_id=${q.budgetId}`
          : sql``;
    const period =
      q.from || q.knownAfter
        ? sql`and (spent_on>=${q.from ?? null}::date or known_at>${q.knownAfter ?? null}::text::timestamptz)`
        : sql``;
    const cursor = q.before
      ? sql`and (spent_on,created_at,id)<(${q.before.spentOn}::date,${q.before.createdAt}::text::timestamptz,${q.before.id}::uuid)`
      : sql``;
    return sql<
      SpendDto[]
    >`select ${sql.unsafe(cols)} from spends where user_id=${user} ${budget} ${period} ${cursor}
     order by spent_on desc,created_at desc,id desc limit ${q.limit}`;
  }
  async find(user: string, id: string) {
    const [s] = await this.sql<
      SpendDto[]
    >`select ${this.sql.unsafe(cols)} from spends where user_id=${user} and id=${id}`;
    return s ?? null;
  }
  async has(user: string, account: string) {
    return (
      (await this.sql`select 1 from spends where user_id=${user} and account_id=${account} limit 1`)
        .length > 0
    );
  }
  async currencyCount(user: string, code: string) {
    const [r] = await this.sql<
      { n: number }[]
    >`select count(*)::int as n from spends where user_id=${user} and currency=${code}`;
    return r!.n;
  }
  async insert(user: string, s: Spend) {
    const sql = this.sql;
    const [row] = await sql<
      SpendDto[]
    >`with stamp as (select ${accountInstant(sql, user, s.accountId)} as at)
     insert into spends(id,user_id,account_id,way,amount,currency,account_amount,budget_id,budget_amount,spent_on,note,created_at,updated_at,known_at)
     select ${s.id},${user},${s.accountId},${s.way},${s.amount},${s.currency},${s.accountAmount},${s.budgetId},${s.budgetAmount},${s.spentOn},${s.note},at,at,at from stamp
     returning ${sql.unsafe(cols)}`;
    return row!;
  }
  async update(user: string, s: Spend, knownChanged: boolean) {
    const sql = this.sql;
    const [row] = await sql<
      SpendDto[]
    >`with stamp as (select ${accountInstant(sql, user, s.accountId)} as at)
     update spends set ${sql(fields(s))},updated_at=stamp.at,known_at=case when ${knownChanged} then stamp.at else known_at end
     from stamp where user_id=${user} and id=${s.id} returning ${sql.unsafe(cols)}`;
    return row!;
  }
  async delete(user: string, id: string) {
    await this.sql`delete from spends where user_id=${user} and id=${id}`;
  }
  async detach(user: string, budget: string) {
    // The caller holds all accounts. Choose one instant beyond all of their writes.
    await this.sql`update spends set budget_id=null,budget_amount=null,
    updated_at=greatest(clock_timestamp(),
      (select max(greatest(created_at,recorded_at))+interval '1 microsecond' from balance_entries where user_id=${user}),
      (select max(updated_at)+interval '1 microsecond' from spends where user_id=${user}))
    where user_id=${user} and budget_id=${budget}`;
  }
  async charges(user: string, account: AccountRow) {
    const sql = this.sql;
    return sql<Charge[]>`with anchor as (
      select recorded_at, created_at, id from balance_entries
       where user_id=${user} and account_id=${account.id} and id=${account.stated?.id ?? null}
    )
    select s.id,case when s.way='debit' then s.account_amount else 0 end as due,
           coalesce(sum(e.spent),0) as taken
    from spends s left join balance_entries e on e.user_id=s.user_id and e.account_id=s.account_id and e.spend_id=s.id
    where s.user_id=${user} and s.account_id=${account.id} and s.way<>'balance'
      and s.created_at>coalesce((select recorded_at from anchor),'-infinity')
    group by s.id
    union all
    select null::uuid,0::numeric,sum(e.spent) from balance_entries e
    where e.user_id=${user} and e.account_id=${account.id} and e.origin='spend' and e.spend_id is null
      and (not exists(select from anchor) or (e.recorded_at,e.created_at,e.id)>(select * from anchor))
    having sum(e.spent)<>0`;
  }
  async protected(user: string, account: string, entry: string, proposed?: string) {
    const sql = this.sql;
    // Rewind the journal without the statement being removed. Orphan
    // movements below that earlier statement have already been absorbed.
    const [row] = await sql<{ blocked: boolean }[]>`select
     (${proposed ?? null}::text::timestamptz is distinct from b.recorded_at) and (
     exists(select from spends s where s.user_id=a.user_id and s.account_id=a.id
        and greatest(s.created_at,s.updated_at)>b.created_at)
     or (${sql.unsafe(journal(true))}
       select coalesce(sum(spent),0)<>0 from trail where spend_id is null
         and position < coalesce((select min(position) from trail where is_stated),9223372036854775807))) as blocked
    from accounts a join balance_entries b on b.user_id=a.user_id and b.account_id=a.id
    where a.user_id=${user} and a.id=${account} and b.id=${entry}`;
    return row!.blocked;
  }
}
