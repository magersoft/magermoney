import type { CurrencyDto } from '@magermoney/contracts';
import type { QuotableCurrency, RateSource } from './rate-provider.js';
export interface RateRow {
  /** Which state of the row this is; the repository says it (ADR 0031). */
  version?: string | undefined;
  base: string;
  quote: 'USD';
  value: string;
  date: string;
  source: 'api' | 'manual';
  userId: string | null;
}
export interface RateRepository {
  latestOnOrBefore(date: string, userId: string): Promise<RateRow[]>; // all candidate rows visible to userId with date <= date
  /** The person's own rate for that very day. */
  manualOn(userId: string, base: string, date: string): Promise<RateRow | null>;
  /**
   * Every row visible to `userId` dated within `[from, to]`, plus, per
   * `(base, source)`, the newest visible row dated before `from`. Visible
   * means shared (api) or the person's own manual rate. Any order.
   */
  history(from: string, to: string, userId: string): Promise<RateRow[]>;
  upsertMany(rows: Omit<RateRow, 'quote' | 'version'>[]): Promise<number>;
  /** When a provider last wrote a rate, for anyone. `null` when none ever has. */
  lastApiRefreshAt(): Promise<Date | null>;
  listCurrencies(): Promise<CurrencyDto[]>;
  /**
   * The currencies this provider can be asked about, with the id it knows them
   * by. The catalogue decides, not a list compiled into the job (ADR 0006), so
   * a currency with no source is never asked for and never comes back a zero.
   */
  quotable(source: RateSource): Promise<QuotableCurrency[]>;
  deleteManual(userId: string, base: string, date: string): Promise<boolean>;
}
