import { dehydrate, hydrate, QueryClient } from '@tanstack/vue-query';
import { afterEach, expect, it, vi } from 'vitest';
import { mergeAnswers } from '../src/shared/api/answer-cache.js';
import { connectionOf, receivedAt } from '../src/shared/api/connection.js';

afterEach(() => void vi.useRealTimers());

const window_ = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Number.POSITIVE_INFINITY } } });
  connectionOf(qc);
  return qc;
};
const saved = (qc: QueryClient) => ({
  timestamp: Date.now(),
  buster: 'release',
  clientState: dehydrate(qc),
});
const read = (qc: QueryClient, key: string) =>
  qc.fetchQuery({ queryKey: [key], queryFn: async () => [key] });

it('keeps when each answer came, whichever window was given it', async () => {
  const [one, two] = [window_(), window_()];
  await read(one, 'balances');
  await read(two, 'accounts');
  const queries = mergeAnswers(saved(two), saved(one), true, new Set());
  const next = window_();
  hydrate(next, { queries, mutations: [] });
  for (const [from, key] of [
    [one, 'balances'],
    [two, 'accounts'],
  ] as const) {
    const at = (qc: QueryClient) => receivedAt(qc, qc.getQueryCache().find({ queryKey: [key] })!);
    expect(at(next)).not.toBeNull();
    expect(at(next)).toBe(at(from));
  }
  /* Of another person nothing is kept, their times included. */
  const alone = mergeAnswers(saved(two), saved(one), false, new Set());
  expect(JSON.stringify(alone)).not.toContain('balances');
});

it('keeps the latest time of an answer both windows have, whichever of them saves', async () => {
  vi.useFakeTimers({ now: new Date('2026-12-20T12:40:00') });
  const [early, late] = [window_(), window_()];
  await read(early, 'accounts');
  vi.setSystemTime(new Date('2026-12-20T13:10:00'));
  await read(late, 'accounts');
  for (const [main, stored] of [
    [early, late],
    [late, early],
  ] as const) {
    const next = window_();
    hydrate(next, {
      queries: mergeAnswers(saved(main), saved(stored), true, new Set()),
      mutations: [],
    });
    const query = next.getQueryCache().find({ queryKey: ['accounts'] })!;
    expect(new Date(receivedAt(next, query)!).toTimeString()).toContain('13:10');
  }
});
