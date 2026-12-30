import { firstDayOf, parseMonthKey } from '@magermoney/domain';
import type { Sql } from '../../../shared/db/client.js';
import type {
  FrozenMonth,
  NewClosedSnapshot,
  NewLegacySnapshot,
  SnapshotRepository,
  SnapshotRow,
} from '../application/snapshot-repository.js';

/**
 * A Snapshot with its rows in one statement. `month` and `taken_on` are
 * `date`s and amounts are `numeric`: both are read as text, so no time zone
 * shifts a day and no digit is lost. The rows come back as JSON arrays, each
 * in a fixed order, so the memory repository can mirror it. A close and a
 * retake both write the balances anew, so these know the moment of either.
 */
const SELECT = `
  select s.id, s.xmin::text as version, s.user_id, to_char(s.month, 'YYYY-MM') as month, s.kind,
         to_char(s.taken_on, 'YYYY-MM-DD') as taken_on,
         (select to_char(max(b.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') from snapshot_balances b
          where b.snapshot_id = s.id and b.user_id = s.user_id) as taken_at,
         s.planned_outgo_usd::text as planned_outgo_usd, s.comment,
         coalesce((select json_agg(json_build_object(
                     'accountId', b.account_id, 'amount', b.amount::text, 'currency', b.currency)
                     order by b.account_id)
                   from snapshot_balances b
                   where b.snapshot_id = s.id and b.user_id = s.user_id), '[]') as balances,
         coalesce((select json_agg(json_build_object('base', r.base, 'valueInUsd', r.value_in_usd::text)
                     order by r.base)
                   from snapshot_rates r
                   where r.snapshot_id = s.id and r.user_id = s.user_id), '[]') as rates,
         coalesce((select json_agg(json_build_object('currency', t.currency, 'amount', t.amount::text)
                     order by t.currency)
                   from snapshot_totals t
                   where t.snapshot_id = s.id and t.user_id = s.user_id), '[]') as totals
  from snapshots s`;

/** `YYYY-MM` → the first day of that month, the way `snapshots.month` keeps it. */
const firstDay = (month: string) => firstDayOf(parseMonthKey(month)!);

export class PgSnapshotRepository implements SnapshotRepository {
  constructor(private readonly sql: Sql) {}

  async list(userId: string) {
    const rows = await this.sql<
      SnapshotRow[]
    >`${this.sql.unsafe(SELECT)} where s.user_id = ${userId} order by s.month`;
    return rows;
  }

  async closes(userId: string) {
    const rows = await this.sql<Pick<SnapshotRow, 'month' | 'kind' | 'takenOn' | 'takenAt'>[]>`
      select to_char(s.month, 'YYYY-MM') as month, s.kind, to_char(s.taken_on, 'YYYY-MM-DD') as taken_on,
             (select to_char(max(b.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') from snapshot_balances b
              where b.snapshot_id = s.id and b.user_id = s.user_id) as taken_at
      from snapshots s where s.user_id = ${userId} order by s.month`;
    return rows;
  }

  async findById(userId: string, id: string) {
    const [row] = await this.sql<
      SnapshotRow[]
    >`${this.sql.unsafe(SELECT)} where s.user_id = ${userId} and s.id = ${id}`;
    return row ?? null;
  }

  async insertClosed(userId: string, data: NewClosedSnapshot) {
    // A conflict on (user_id, month) is answered by an empty result, not caught:
    // a caught error would abort the surrounding transaction.
    const [created] = await this.sql<{ id: string }[]>`
      insert into snapshots (user_id, month, kind, taken_on, planned_outgo_usd, comment)
      values (${userId}, ${firstDay(data.month)}, 'closed', ${data.takenOn},
              ${data.plannedOutgoUsd}, ${data.comment})
      on conflict (user_id, month) do nothing
      returning id`;
    if (!created) return null;
    await this.writeFrozen(userId, created.id, data);
    return this.findById(userId, created.id);
  }

  async replaceClosed(userId: string, id: string, data: FrozenMonth) {
    const [updated] = await this.sql<{ id: string }[]>`
      update snapshots
      set taken_on = ${data.takenOn}, planned_outgo_usd = ${data.plannedOutgoUsd},
          comment = ${data.comment}
      where user_id = ${userId} and id = ${id} and kind = 'closed'
      returning id`;
    if (!updated) return null;
    await this.sql`delete from snapshot_balances where user_id = ${userId} and snapshot_id = ${id}`;
    await this.sql`delete from snapshot_rates where user_id = ${userId} and snapshot_id = ${id}`;
    await this.writeFrozen(userId, id, data);
    return this.findById(userId, id);
  }

  async insertLegacy(userId: string, rows: NewLegacySnapshot[]) {
    for (const r of rows) {
      const [created] = await this.sql<{ id: string }[]>`
        insert into snapshots (user_id, month, kind, taken_on, comment)
        values (${userId}, ${firstDay(r.month)}, 'legacy', ${r.takenOn}, ${r.comment})
        returning id`;
      if (r.totals.length > 0)
        await this.sql`insert into snapshot_totals ${this.sql(
          r.totals.map((t) => ({
            snapshot_id: created!.id,
            user_id: userId,
            currency: t.currency,
            amount: t.amount,
          })),
        )}`;
    }
    return rows.length;
  }

  async deleteLegacy(userId: string, months: string[]) {
    if (months.length === 0) return 0;
    return (
      await this.sql`
        delete from snapshots
        where user_id = ${userId} and kind = 'legacy' and month in ${this.sql(months.map(firstDay))}`
    ).count;
  }

  private async writeFrozen(userId: string, snapshotId: string, data: FrozenMonth) {
    if (data.balances.length > 0) {
      // now() predates the account locks. Use one boundary for the whole
      // close, retaining microseconds when it goes out to the client too.
      const [stamp] = await this.sql<{ at: string }[]>`select greatest(clock_timestamp(),
        (select max(updated_at)+interval '1 microsecond' from spends where user_id=${userId}),
        (select max(created_at)+interval '1 microsecond' from balance_entries where user_id=${userId}))::text as at`;
      await this.sql`insert into snapshot_balances ${this.sql(
        data.balances.map((b) => ({
          snapshot_id: snapshotId,
          user_id: userId,
          account_id: b.accountId,
          created_at: stamp!.at,
          amount: b.amount,
          currency: b.currency,
        })),
      )}`;
    }
    if (data.rates.length > 0)
      await this.sql`insert into snapshot_rates ${this.sql(
        data.rates.map((r) => ({
          snapshot_id: snapshotId,
          user_id: userId,
          base: r.base,
          value_in_usd: r.valueInUsd,
        })),
      )}`;
  }
}
