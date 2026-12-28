import type { RateDto } from '@magermoney/contracts';
import { pickRatesOn } from '@magermoney/domain';
import type { RateRepository, RateRow } from './rate-repository.js';

/** A stored row as the API answers with it: whose manual rate it is stays on the server. */
export const toRateDto = ({ base, quote, value, date, source, version }: RateRow): RateDto => ({
  base,
  quote,
  value,
  date,
  source,
  // A shared rate is nobody's to change, so its state is nobody's business either.
  ...(source === 'manual' && version !== undefined ? { version } : {}),
});

/** The rates in force on `date`, one per base, by the domain's rule (`pickRatesOn`). */
export const getRates =
  (repo: RateRepository) =>
  async (userId: string, date: string): Promise<RateDto[]> =>
    pickRatesOn(await repo.latestOnOrBefore(date, userId), date).map(toRateDto);
