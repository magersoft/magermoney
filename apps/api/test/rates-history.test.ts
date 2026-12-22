import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { RateRow } from '../src/modules/rates/application/rate-repository.js';
import { MemoryRateRepository } from '../src/modules/rates/infrastructure/memory-rate-repository.js';
import { testDeps } from './helpers/deps.js';
import { OTHER, SECRET, UID, authed } from './helpers/http.js';

const api = (base: string, date: string, value = '1'): RateRow => ({
  base,
  quote: 'USD',
  value,
  date,
  source: 'api',
  userId: null,
});
const manual = (base: string, date: string, userId: string, value = '1'): RateRow => ({
  ...api(base, date, value),
  source: 'manual',
  userId,
});
const appWith = (rows: RateRow[]) =>
  createApp(testDeps({ jwtSecret: SECRET, rates: new MemoryRateRepository(rows) }));
const dates = (body: { base: string; date: string; source: string }[]) =>
  body.map((r) => `${r.base} ${r.source} ${r.date}`);

describe('GET /rates/history', () => {
  it('returns every row in the span plus the newest row before it per base and source', async () => {
    const app = appWith([
      api('EUR', '2026-10-29'),
      api('EUR', '2026-10-30'),
      api('EUR', '2026-11-01'),
      api('EUR', '2026-11-02'),
      api('EUR', '2026-11-03'),
      manual('RUB', '2026-10-15', UID),
      api('RUB', '2026-10-31'),
    ]);
    const res = await authed(app, 'GET', '/rates/history?from=2026-11-01&to=2026-11-02');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(dates(body)).toEqual([
      'RUB manual 2026-10-15',
      'EUR api 2026-10-30',
      'RUB api 2026-10-31',
      'EUR api 2026-11-01',
      'EUR api 2026-11-02',
    ]);
    expect(body[1]).toEqual({
      base: 'EUR',
      quote: 'USD',
      value: '1',
      date: '2026-10-30',
      source: 'api',
    });
  });

  it("includes the caller's manual rows and never another person's", async () => {
    const app = appWith([
      manual('KZT', '2026-10-20', OTHER),
      manual('KZT', '2026-11-01', OTHER),
      manual('KZT', '2026-11-02', UID, '0.002'),
      manual('GEL', '2026-10-25', UID),
    ]);
    const body = await (
      await authed(app, 'GET', '/rates/history?from=2026-11-01&to=2026-11-30')
    ).json();
    expect(dates(body)).toEqual(['GEL manual 2026-10-25', 'KZT manual 2026-11-02']);
    expect(body[1].value).toBe('0.002');
  });

  it('answers a span of 400 days and refuses one of 401', async () => {
    const app = appWith([api('EUR', '2026-01-01')]);
    // 2026-01-01 to 2027-02-04 is 400 days counting both ends.
    expect((await authed(app, 'GET', '/rates/history?from=2026-01-01&to=2027-02-04')).status).toBe(
      200,
    );
    const res = await authed(app, 'GET', '/rates/history?from=2026-01-01&to=2027-02-05');
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('range_too_long');
  });

  it('refuses a span that starts after it ends', async () => {
    const res = await authed(appWith([]), 'GET', '/rates/history?from=2026-11-02&to=2026-11-01');
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('VALIDATION');
  });

  it('needs both ends of the span', async () => {
    const res = await authed(appWith([]), 'GET', '/rates/history?from=2026-11-01');
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('VALIDATION');
  });

  it('needs a signed-in person', async () => {
    const res = await appWith([api('EUR', '2026-11-01')]).request(
      '/rates/history?from=2026-11-01&to=2026-11-02',
    );
    expect(res.status).toBe(401);
  });
});
