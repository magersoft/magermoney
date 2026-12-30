import type { LegacyIncomeDto } from '@magermoney/contracts';
import type { Sql } from '../../../shared/db/client.js';
import {
  parseInflowCursor,
  type InflowFilter,
  type InflowRepository,
  type InflowRow,
  type NewInflow,
} from '../application/inflow-repository.js';

/** `received_on` is a `date`: read it as text so no timezone can shift the day. */
const COLS = `id, xmin::text as version, user_id, income_source_id, amount::text as amount, currency,
  to_char(received_on, 'YYYY-MM-DD') as received_on, realised_rate_to_usd::text as realised_rate_to_usd,
  account_id, credited_amount::text as credited_amount, note, created_at`;

type Raw = Omit<InflowRow, 'createdAt'> & { createdAt: Date };
const fromRaw = (r: Raw): InflowRow => ({ ...r, createdAt: r.createdAt.toISOString() });

export class PgInflowRepository implements InflowRepository {
  constructor(private readonly sql: Sql) {}
  async legacy(userId: string) {
    return this.sql<LegacyIncomeDto[]>`
      select to_char(month, 'YYYY-MM-DD') as month, usd, eur, rub, usd_rub, eur_usd
      from legacy_income where user_id = ${userId} order by month`;
  }
  async hasCredit(userId: string, sourceId: string) {
    const [row] = await this.sql<
      { found: boolean }[]
    >`select exists(select 1 from inflows where user_id = ${userId} and income_source_id = ${sourceId} and account_id is not null) as found`;
    return row!.found;
  }
  async list(userId: string, f: InflowFilter) {
    const c = f.before ? parseInflowCursor(f.before) : null;
    const rows = await this.sql<Raw[]>`
      select ${this.sql.unsafe(COLS)} from inflows
      where user_id = ${userId}
      ${f.from ? this.sql`and received_on >= ${f.from}::date` : this.sql``}
      ${f.to ? this.sql`and received_on <= ${f.to}::date` : this.sql``}
      ${f.sourceId ? this.sql`and income_source_id = ${f.sourceId}` : this.sql``}
      ${c ? this.sql`and (received_on, id) < (${c.receivedOn}::date, ${c.id}::uuid)` : this.sql``}
      order by received_on desc, id desc
      limit ${f.limit}`;
    return rows.map(fromRaw);
  }
  async findById(userId: string, id: string) {
    const [row] = await this.sql<Raw[]>`
      select ${this.sql.unsafe(COLS)} from inflows where user_id = ${userId} and id = ${id}`;
    return row ? fromRaw(row) : null;
  }
  async insert(userId: string, d: NewInflow & { createdAt?: string }) {
    const [row] = await this.sql<Raw[]>`
      insert into inflows
        (user_id, income_source_id, amount, currency, received_on, realised_rate_to_usd,
         account_id, credited_amount, note, created_at)
      values
        (${userId}, ${d.incomeSourceId}, ${d.amount}, ${d.currency}, ${d.receivedOn}, ${d.realisedRateToUsd},
         ${d.accountId}, ${d.creditedAmount}, ${d.note}, coalesce(${d.createdAt ?? null}::timestamptz, now()))
      returning ${this.sql.unsafe(COLS)}`;
    return fromRaw(row!);
  }
  async update(userId: string, id: string, d: NewInflow) {
    const [row] = await this.sql<Raw[]>`
      update inflows set
        income_source_id = ${d.incomeSourceId}, amount = ${d.amount}, currency = ${d.currency},
        received_on = ${d.receivedOn}, realised_rate_to_usd = ${d.realisedRateToUsd},
        account_id = ${d.accountId}, credited_amount = ${d.creditedAmount}, note = ${d.note}
      where user_id = ${userId} and id = ${id}
      returning ${this.sql.unsafe(COLS)}`;
    return row ? fromRaw(row) : null;
  }
  async delete(userId: string, id: string) {
    return (await this.sql`delete from inflows where user_id = ${userId} and id = ${id}`).count > 0;
  }
}
