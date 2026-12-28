import { describe, expect, it } from 'vitest';
import { ApiError, NotSentError } from '../src/shared/api/client.js';
import { errorKeyFor } from '../src/shared/api/error-messages.js';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';

const CODES = [
  'credit_not_latest',
  'inflow_not_latest',
  'credited_amount_required',
  'credited_mismatch',
  'received_in_future',
  'source_has_inflows',
  'default_account_not_found',
  'non_positive_amount',
  'credited_without_account',
  'active_period_invalid',
  'pay_days_invalid',
  'rate_out_of_range',
  'account_has_inflows',
];

describe('errorKeyFor — income codes', () => {
  it('has words of its own for every code the income screens can provoke, in both locales', () => {
    for (const code of CODES) {
      const key = errorKeyFor(new ApiError(400, code, 'x'), 'fallback');
      expect(key, code).not.toBe('fallback');
      const leaf = key.split('.')[1] as string;
      expect((ru.errors as Record<string, string>)[leaf], `ru ${key}`).toBeTruthy();
      expect((en.errors as Record<string, string>)[leaf], `en ${key}`).toBeTruthy();
    }
  });
});

describe('errorKeyFor — a save repeated with other values', () => {
  it('says the first try went through, in both locales', () => {
    const key = errorKeyFor(new ApiError(422, 'idempotency_key_reused', 'x'), 'fallback');
    expect(key).toBe('errors.idempotencyKeyReused');
    expect((ru.errors as Record<string, string>).idempotencyKeyReused).toBeTruthy();
    expect((en.errors as Record<string, string>).idempotencyKeyReused).toBeTruthy();
  });
});

describe('errorKeyFor — a period of rates too long to ask for', () => {
  it('says how long a period may be, in both locales', () => {
    const key = errorKeyFor(new ApiError(400, 'range_too_long', 'x'), 'fallback');
    expect(key).toBe('errors.rangeTooLong');
    expect((ru.errors as Record<string, string>).rangeTooLong).toContain('400');
    expect((en.errors as Record<string, string>).rangeTooLong).toContain('400');
  });
});

describe('errorKeyFor — an account a closed month holds', () => {
  it('says the account can only be archived, in both locales', () => {
    const key = errorKeyFor(new ApiError(409, 'account_in_snapshot', 'x'), 'fallback');
    expect(key).toBe('errors.accountInSnapshot');
    expect((ru.errors as Record<string, string>).accountInSnapshot).toMatch(/архив/);
    expect((en.errors as Record<string, string>).accountInSnapshot).toMatch(/archive/);
  });
});

describe('errorKeyFor — a currency taken off the list elsewhere', () => {
  it('says what to do about it, in both locales', () => {
    const key = errorKeyFor(new ApiError(400, 'CURRENCY_NOT_CONNECTED', 'x'), 'fallback');
    expect(key).toBe('errors.currencyNotConnected');
    expect((ru.errors as Record<string, string>).currencyNotConnected).toMatch(/настройках/);
    expect((en.errors as Record<string, string>).currencyNotConnected).toMatch(/settings/);
  });
});

describe('errorKeyFor — no connection', () => {
  it('says nothing was saved only of a request that never left the device', () => {
    const key = errorKeyFor(new NotSentError(), 'fallback');
    expect(key).toBe('offline.notSaved');
    expect(ru.offline.notSaved).toBeTruthy();
    expect(en.offline.notSaved).toBeTruthy();
  });

  it.each([
    ['the connection broke', new TypeError('Failed to fetch')],
    ['a gateway gave up', new ApiError(504, 'UNKNOWN', 'Gateway Timeout')],
    ['the answer broke off', new ApiError(201, 'MALFORMED_RESPONSE', 'x')],
    ['the first try is still being written', new ApiError(409, 'idempotency_key_in_progress', 'x')],
  ])('says it may have been saved when %s', (_what, error) => {
    expect(errorKeyFor(error, 'fallback')).toBe('offline.unanswered');
    expect(ru.offline.unanswered).toBeTruthy();
    expect(en.offline.unanswered).toBeTruthy();
  });

  it('leaves a failure the server itself told of to the screen', () => {
    expect(errorKeyFor(new ApiError(500, 'internal', 'x'), 'fallback')).toBe('fallback');
  });

  it('leaves any other failure that is not an answer to the screen', () => {
    expect(errorKeyFor(new Error('boom'), 'fallback')).toBe('fallback');
  });
});
