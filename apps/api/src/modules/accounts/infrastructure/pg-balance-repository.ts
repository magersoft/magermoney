import { accountInstant } from './account-instant.js';
import type { Sql } from '../../../shared/db/client.js';
import {
  parseCursor,
  type BalanceEntryPatch,
  type BalanceEntryRow,
  type BalanceRepository,
  type NewBalanceEntry,
} from '../application/balance-repository.js';

type Raw = Omit<BalanceEntryRow, 'recordedAt' | 'createdAt'> & {
  recordedAt: Date;
  createdAt: Date;
};
const iso = (d: Date) => d.toISOString();
const fromRaw = (r: Raw): BalanceEntryRow => ({
  ...r,
  recordedAt: iso(r.recordedAt),
  createdAt: iso(r.createdAt),
});
const COLS =
  'id, xmin::text as version, user_id, account_id, amount::text as amount, recorded_at, origin, transfer_id, inflow_id, note, created_at, spend_id, spent';

export class PgBalanceRepository implements BalanceRepository {
  constructor(private readonly sql: Sql) {}
  async listByAccount(userId: string, accountId: string, limit: number, before?: string) {
    const c = before ? parseCursor(before) : null;
    const rows = await this.sql<Raw[]>`
      select ${this.sql.unsafe(COLS)} from balance_entries
      where user_id = ${userId} and account_id = ${accountId}
      ${c ? this.sql`and (recorded_at, created_at, id) < (${c.recordedAt}::timestamptz, coalesce((select created_at from balance_entries where id = ${c.id} and user_id = ${userId}), 'infinity'::timestamptz), ${c.id}::uuid)` : this.sql``}
      order by recorded_at desc, created_at desc, id desc
      limit ${limit}`;
    return rows.map(fromRaw);
  }
  async latest(userId: string, accountId: string) {
    return (await this.listByAccount(userId, accountId, 1))[0] ?? null;
  }
  async findById(userId: string, id: string) {
    const [row] = await this.sql<
      Raw[]
    >`select ${this.sql.unsafe(COLS)} from balance_entries where user_id = ${userId} and id = ${id}`;
    return row ? fromRaw(row) : null;
  }
  async firstSpendEntry(userId: string, spendId: string) {
    const [row] = await this.sql<{ id: string }[]>`select id from balance_entries
      where user_id = ${userId} and spend_id = ${spendId} order by created_at, id limit 1`;
    return row?.id ?? null;
  }
  async findByTransfer(userId: string, transferId: string) {
    const rows = await this.sql<
      Raw[]
    >`select ${this.sql.unsafe(COLS)} from balance_entries where user_id = ${userId} and transfer_id = ${transferId}`;
    return rows.map(fromRaw);
  }
  async findByInflow(userId: string, inflowId: string) {
    const [row] = await this.sql<
      Raw[]
    >`select ${this.sql.unsafe(COLS)} from balance_entries where user_id = ${userId} and inflow_id = ${inflowId}`;
    return row ? fromRaw(row) : null;
  }
  async insert(userId: string, data: NewBalanceEntry) {
    // Not the column's own `now()`: that is when the transaction began, before it waited
    // for the account, and the one that began first may write last.
    const [row] = await this.sql<Raw[]>`
      with stamp as (select ${accountInstant(this.sql, userId, data.accountId)} as at)
      insert into balance_entries (user_id,account_id,amount,recorded_at,origin,transfer_id,inflow_id,note,created_at,spend_id,spent)
      select ${userId},${data.accountId},${data.amount},
        case when ${data.origin === 'spend'} then date_trunc('milliseconds',at) + interval '1 millisecond'
          else ${data.recordedAt}::text::timestamptz end,
        ${data.origin},${data.transferId},${data.inflowId ?? null},${data.note},at,${data.spendId ?? null},${data.spent ?? null} from stamp
      returning ${this.sql.unsafe(COLS)}`;
    return fromRaw(row!);
  }
  async update(userId: string, id: string, patch: BalanceEntryPatch) {
    const data: Record<string, unknown> = {};
    if (patch.amount !== undefined) data.amount = patch.amount;
    if (patch.recordedAt !== undefined)
      data.recorded_at = this.sql`${patch.recordedAt}::text::timestamptz`;
    if (patch.note !== undefined) data.note = patch.note;
    if (Object.keys(data).length === 0) return this.findById(userId, id);
    // Given the moment of another entry, it is the later of the two: only the latest is ever changed.
    const order =
      patch.recordedAt === undefined
        ? this.sql``
        : this.sql`, created_at = greatest(b.created_at, (
            select max(e.created_at) + interval '1 microsecond' from balance_entries e
            where e.account_id = b.account_id and e.user_id = b.user_id and e.id <> b.id
              and e.recorded_at = ${patch.recordedAt}::text::timestamptz))`;
    const [row] = await this.sql<Raw[]>`
      update balance_entries b set ${this.sql(data)}${order}
      where b.user_id = ${userId} and b.id = ${id} returning ${this.sql.unsafe(COLS)}`;
    return row ? fromRaw(row) : null;
  }
  async delete(userId: string, id: string) {
    return (
      (await this.sql`delete from balance_entries where user_id = ${userId} and id = ${id}`).count >
      0
    );
  }
  async deleteByTransfer(userId: string, transferId: string) {
    return (
      await this
        .sql`delete from balance_entries where user_id = ${userId} and transfer_id = ${transferId}`
    ).count;
  }
  async deleteByInflow(userId: string, inflowId: string) {
    return (
      await this
        .sql`delete from balance_entries where user_id = ${userId} and inflow_id = ${inflowId}`
    ).count;
  }
}
