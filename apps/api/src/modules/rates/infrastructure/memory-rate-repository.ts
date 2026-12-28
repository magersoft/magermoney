import { nextVersion } from '../../../shared/edits/memory-version.js';
import type { CurrencyDto } from '@magermoney/contracts';
import { SAMPLE_CURRENCIES, SystemClock, type Clock } from '@magermoney/domain';
import type { RateRepository, RateRow } from '../application/rate-repository.js';
import type { QuotableCurrency, RateSource } from '../application/rate-provider.js';
export class MemoryRateRepository implements RateRepository {
  /** Mirrors the `refreshed_at` column: when a provider last wrote here. */
  public lastApiRefresh: Date | null = null;
  constructor(
    public rows: RateRow[] = [],
    private readonly clock: Clock = new SystemClock(),
  ) {}
  async lastApiRefreshAt() {
    return this.lastApiRefresh;
  }
  async latestOnOrBefore(date: string, userId: string) {
    return this.rows.filter((r) => r.date <= date && (r.userId === null || r.userId === userId));
  }
  async manualOn(userId: string, base: string, date: string) {
    return (
      this.rows.find(
        (r) => r.source === 'manual' && r.userId === userId && r.base === base && r.date === date,
      ) ?? null
    );
  }
  async history(from: string, to: string, userId: string) {
    const visible = this.rows.filter((r) => r.userId === null || r.userId === userId);
    const before = new Map<string, RateRow>();
    for (const r of visible) {
      if (r.date >= from) continue;
      const key = `${r.base}|${r.source}`;
      const cur = before.get(key);
      if (!cur || r.date > cur.date) before.set(key, r);
    }
    return [...before.values(), ...visible.filter((r) => r.date >= from && r.date <= to)];
  }
  async upsertMany(rows: Omit<RateRow, 'quote' | 'version'>[]) {
    if (rows.some((r) => r.source === 'api')) this.lastApiRefresh = this.clock.now();
    let n = 0;
    for (const r of rows) {
      const i = this.rows.findIndex(
        (x) =>
          x.base === r.base && x.date === r.date && x.source === r.source && x.userId === r.userId,
      );
      const row: RateRow = { ...r, quote: 'USD' };
      if (r.source === 'manual') row.version = nextVersion();
      if (i >= 0) this.rows[i] = row;
      else {
        this.rows.push(row);
        n++;
      }
    }
    return n;
  }
  /**
   * Stands in for `public.currencies`. Every sample currency is quotable, which
   * is the interesting default for a rates test; a test about a currency with
   * no source assigns its own list.
   */
  public currencies: CurrencyDto[] = SAMPLE_CURRENCIES.map((c) => ({
    code: c.code,
    kind: c.kind,
    scale: c.scale,
    symbol: c.symbol ?? null,
    nameRu: null,
    nameEn: null,
    icon: null,
    rateSource: c.kind === 'crypto' ? 'coingecko' : 'open-er-api',
  }));
  async listCurrencies(): Promise<CurrencyDto[]> {
    return this.currencies;
  }
  /**
   * Mirrors `user_currencies`: the codes somebody has connected. `null` means
   * "everything in the catalogue", which is what a rates test that has nothing
   * to say about connections wants.
   */
  public connectedCodes: Set<string> | null = null;
  async quotable(source: RateSource): Promise<QuotableCurrency[]> {
    return this.currencies
      .filter((c) => c.rateSource === source)
      .filter((c) => this.connectedCodes === null || this.connectedCodes.has(c.code))
      .map((c) => ({
        code: c.code,
        providerId: source === 'coingecko' ? c.code.toLowerCase() : null,
      }));
  }
  async deleteManual(userId: string, base: string, date: string) {
    const before = this.rows.length;
    this.rows = this.rows.filter(
      (r) => !(r.source === 'manual' && r.userId === userId && r.base === base && r.date === date),
    );
    return this.rows.length < before;
  }
}
