import type { CurrencyDto } from '@magermoney/contracts';
import type { Sql } from '../../../shared/db/client.js';
import type { RateRepository, RateRow } from '../application/rate-repository.js';
import type { QuotableCurrency, RateSource } from '../application/rate-provider.js';

/** `date` is read as text so no timezone can shift the day. */
const COLS = `base, quote, xmin::text as version, value::text as value,
  to_char(date, 'YYYY-MM-DD') as date, source, user_id`;

export class PgRateRepository implements RateRepository {
  constructor(private readonly sql: Sql) {}
  async latestOnOrBefore(date: string, userId: string): Promise<RateRow[]> {
    return this.sql<RateRow[]>`
      select distinct on (base, source) ${this.sql.unsafe(COLS)}
      from rates where date <= ${date} and (user_id is null or user_id = ${userId})
      order by base, source, date desc`;
  }
  async manualOn(userId: string, base: string, date: string): Promise<RateRow | null> {
    const [row] = await this.sql<RateRow[]>`
      select ${this.sql.unsafe(COLS)} from rates
      where source = 'manual' and user_id = ${userId} and base = ${base} and date = ${date}`;
    return row ?? null;
  }
  async history(from: string, to: string, userId: string): Promise<RateRow[]> {
    return this.sql<RateRow[]>`
      select ${this.sql.unsafe(COLS)}
      from rates where date between ${from} and ${to} and (user_id is null or user_id = ${userId})
      union all
      (select distinct on (base, source) ${this.sql.unsafe(COLS)}
       from rates where date < ${from} and (user_id is null or user_id = ${userId})
       order by base, source, date desc)`;
  }
  async upsertMany(rows: Omit<RateRow, 'quote' | 'version'>[]): Promise<number> {
    if (rows.length === 0) return 0;
    const res = await this.sql`
      insert into rates ${this.sql(rows.map((r) => ({ base: r.base, value: r.value, date: r.date, source: r.source, user_id: r.userId })))}
      on conflict (base, quote, date, source, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set value = excluded.value, refreshed_at = now()`;
    return res.count;
  }
  async lastApiRefreshAt(): Promise<Date | null> {
    const [row] = await this.sql<{ at: Date | null }[]>`
      select max(refreshed_at) as at from rates where source = 'api'`;
    return row?.at ?? null;
  }
  async listCurrencies(): Promise<CurrencyDto[]> {
    return this.sql<CurrencyDto[]>`
      select code, kind, scale, symbol, name_ru, name_en, icon, rate_source
      from currencies order by kind, code`;
  }
  /*
   * Only what somebody has actually connected. The catalogue has two hundred
   * more currencies than anyone uses, and both providers are free tiers — asking
   * for the whole of it every night spends that budget on codes no screen will
   * ever show.
   */
  async quotable(source: RateSource): Promise<QuotableCurrency[]> {
    return this.sql<QuotableCurrency[]>`
      select c.code, c.coingecko_id as provider_id from currencies c
      where c.rate_source = ${source}
        and exists (select 1 from user_currencies uc where uc.code = c.code)
      order by c.code`;
  }
  async deleteManual(userId: string, base: string, date: string) {
    const res = await this
      .sql`delete from rates where source = 'manual' and user_id = ${userId} and base = ${base} and date = ${date}`;
    return res.count > 0;
  }
}
