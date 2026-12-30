import type { QueryClient } from '@tanstack/vue-query';
import type { RateDto } from '@magermoney/contracts';
import { RateHistory, type CurrencyRegistry, type IsoDate } from '@magermoney/domain';
import { toRate } from '@/modules/currencies';
import { receivedAt } from '@/shared/api/connection';
import { RATES_KEY } from './use-rates';

/** An offline receipt can extend a period beyond its cached answer. Use the
 * newest answer covering each day. Combining ranges would silently carry a
 * rate across a gap. Even an empty history can price a same-currency receipt. */
export function savedRateHistory(client: QueryClient, registry: CurrencyRegistry) {
  const empty = new RateHistory([], registry);
  const periods = client
    .getQueryCache()
    .findAll({ queryKey: RATES_KEY })
    .flatMap((query) => {
      const [, kind, from, to] = query.queryKey;
      const rows = query.state.data as RateDto[] | undefined;
      if (!rows) return [];
      const history = () => new RateHistory(rows.map(toRate), registry);
      const time = receivedAt(client, query) ?? 0;
      if (kind === 'history' && typeof from === 'string' && typeof to === 'string')
        return [{ from, to, time, history: history() }];
      if (query.queryKey.length !== 2) return [];
      // An undated /rates answer has no common day. Each row proves its own date.
      if (kind === null)
        return [...new Set(rows.map((r) => r.date))].map((day) => ({
          from: day,
          to: day,
          time: -1,
          history: new RateHistory(rows.filter((r) => r.date === day).map(toRate), registry),
        }));
      return typeof kind === 'string' ? [{ from: kind, to: kind, time, history: history() }] : [];
    })
    .sort((a, b) => b.time - a.time);
  return (day: IsoDate) => periods.find((p) => p.from <= day && day <= p.to)?.history ?? empty;
}
