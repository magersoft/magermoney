import { RATE_HISTORY_MAX_DAYS, type RateDto } from '@magermoney/contracts';
import { daysBetween } from '@magermoney/domain';
import { err, ok, type Result } from 'neverthrow';
import { ValidationError } from '../../../shared/errors/http.js';
import { toRateDto } from './get-rates.js';
import type { RateRepository, RateRow } from './rate-repository.js';

/** The longest period one request may ask for, both ends counted. */
export const MAX_HISTORY_DAYS = RATE_HISTORY_MAX_DAYS;

const byDateBaseSource = (a: RateRow, b: RateRow) =>
  a.date.localeCompare(b.date) || a.base.localeCompare(b.base) || a.source.localeCompare(b.source);

/**
 * Every rate of `[from, to]` the person can see, plus the newest one before
 * `from` for each currency and source, oldest first. The client picks a day's
 * rate from these with the same rule `/rates` uses (`pickRatesOn`), so the
 * first day of the period has a rate too.
 */
export const getRateHistory =
  (repo: RateRepository) =>
  async (userId: string, from: string, to: string): Promise<Result<RateDto[], ValidationError>> => {
    if (from > to) return err(new ValidationError('to: must not be before from'));
    if (daysBetween(from, to) + 1 > MAX_HISTORY_DAYS)
      return err(
        new ValidationError(`A period is at most ${MAX_HISTORY_DAYS} days`, 'range_too_long'),
      );
    const rows = await repo.history(from, to, userId);
    return ok([...rows].sort(byDateBaseSource).map(toRateDto));
  };
