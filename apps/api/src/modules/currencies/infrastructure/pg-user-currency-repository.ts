import type { CurrencyDto, CurrencyUsage } from '@magermoney/contracts';
import type { Sql } from '../../../shared/db/client.js';
import type { UserCurrencyRepository } from '../application/user-currency-repository.js';

const COLUMNS = 'c.code, c.kind, c.scale, c.symbol, c.name_ru, c.name_en, c.icon, c.rate_source';

export class PgUserCurrencyRepository implements UserCurrencyRepository {
  constructor(private readonly sql: Sql) {}

  async listConnected(userId: string): Promise<CurrencyDto[]> {
    return this.sql<CurrencyDto[]>`
      select ${this.sql.unsafe(COLUMNS)}
      from user_currencies uc join currencies c on c.code = uc.code
      where uc.user_id = ${userId}
      order by c.kind, c.code`;
  }

  async catalogueEntry(code: string): Promise<CurrencyDto | null> {
    const [row] = await this.sql<CurrencyDto[]>`
      select ${this.sql.unsafe(COLUMNS)} from currencies c where c.code = ${code}`;
    return row ?? null;
  }

  async connect(userId: string, code: string): Promise<void> {
    await this.sql`
      insert into user_currencies (user_id, code) values (${userId}, ${code})
      on conflict do nothing`;
  }

  async disconnect(userId: string, code: string): Promise<void> {
    await this.sql`delete from user_currencies where user_id = ${userId} and code = ${code}`;
  }

  async hold(userId: string, code: string): Promise<boolean> {
    const rows = await this.sql`
      select 1 from user_currencies where user_id = ${userId} and code = ${code} for share`;
    return rows.length > 0;
  }

  /* In one order, so that two removals queue up instead of waiting for each other. */
  async lockList(userId: string): Promise<void> {
    await this.sql`
      select 1 from user_currencies where user_id = ${userId} order by code for update`;
  }

  /*
   * One round trip rather than eight: the refusal has to name every place at
   * once, so asking table by table would only pay latency to learn the same
   * thing more slowly.
   *
   * An archived account is one the person still sees, in the archive, and can
   * bring back. An archived goal or asset is what the app calls deleted: no
   * screen shows it and nothing is counted from it, so it holds nothing here.
   */
  async usage(userId: string, code: string): Promise<CurrencyUsage> {
    const [row] = await this.sql<[CurrencyUsage]>`
      select
        (select count(*) from accounts where user_id = ${userId} and currency = ${code} and archived_at is null)::int as accounts,
        (select count(*) from accounts where user_id = ${userId} and currency = ${code} and archived_at is not null)::int as archived_accounts,
        (select count(*) from income_sources where user_id = ${userId} and currency = ${code})::int as income_sources,
        (select count(*) from inflows where user_id = ${userId} and currency = ${code})::int as inflows,
        (select count(*) from expenses where user_id = ${userId} and currency = ${code})::int as expenses,
        (select count(*) from budgets where user_id = ${userId} and currency = ${code})::int as budgets,
        (select count(*) from goals where user_id = ${userId} and currency = ${code} and archived_at is null)::int as goals,
        (select count(*) from assets where user_id = ${userId} and currency = ${code} and archived_at is null)::int as assets`;
    return row;
  }
}
