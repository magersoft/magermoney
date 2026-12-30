import { QueryClient, dehydrate, hydrate } from '@tanstack/vue-query';
import { describe, expect, it, vi } from 'vitest';
import type { SpendDto } from '@magermoney/contracts';
import { ApiError } from '../src/shared/api/client.js';
import { markReplayed } from '../src/shared/api/replayed.js';
import {
  dropSpend,
  latestSpends,
  listedSpend,
  putSpend,
  spendKey,
  spendsSinceKey,
  spendsUnderKey,
} from '../src/modules/spends/application/spend-lists.js';
import { spendsApi } from '../src/modules/spends/infrastructure/spends-api.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const spend = (n: number, over: Partial<SpendDto> = {}): SpendDto => ({
  id: id(n),
  version: '1',
  accountId: id(90),
  way: 'debit',
  amount: '10',
  currency: 'EUR',
  accountAmount: '10',
  budgetId: null,
  budgetAmount: null,
  spentOn: '2026-12-20',
  note: null,
  createdAt: `2026-12-20T10:00:00.${String(n).padStart(6, '0')}Z`,
  knownAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
  ...over,
});
const [FOOD, TAXI] = [id(70), id(71)];
const since = { from: '2026-12-01', knownAfter: '2026-11-30T00:00:00.000Z' };

describe('a Spend the server has answered with', () => {
  const lists = () => {
    const qc = new QueryClient();
    const mine = spend(1, { budgetId: FOOD, budgetAmount: '10' });
    qc.setQueryData(spendsSinceKey(since), [spend(3), mine]);
    qc.setQueryData(spendsUnderKey(FOOD), [mine]);
    qc.setQueryData(spendsUnderKey('none'), [spend(3)]);
    const of = (key: readonly unknown[]) => qc.getQueryData<SpendDto[]>(key)?.map((s) => s.id);
    return { qc, of };
  };

  it('moves to the list of its new Budget, in its place by day and moment', () => {
    const { qc, of } = lists();
    putSpend(qc, spend(1, { spentOn: '2026-12-21' }));
    expect(of(spendsUnderKey(FOOD))).toEqual([]);
    expect(of(spendsUnderKey('none'))).toEqual([id(1), id(3)]);
    expect(of(spendsSinceKey(since))).toEqual([id(1), id(3)]);
    expect(qc.getQueryData(spendKey(id(1)))).toMatchObject({ spentOn: '2026-12-21' });
    putSpend(qc, spend(1));
    expect(of(spendsUnderKey('none'))).toEqual([id(3), id(1)]);
  });

  it('stays where the plan counts it after its day has gone to an earlier month', () => {
    const { qc, of } = lists();
    putSpend(qc, spend(1, { spentOn: '2026-10-01' }));
    expect(of(spendsSinceKey(since))).toEqual([id(3), id(1)]);
    putSpend(qc, spend(1, { spentOn: '2026-10-01', knownAt: '2026-10-01T10:00:00.000Z' }));
    expect(of(spendsSinceKey(since))).toEqual([id(3)]);
  });

  it('makes no list out of one, and an answer of an earlier try is no news', () => {
    const { qc, of } = lists();
    putSpend(qc, spend(5, { budgetId: TAXI }));
    expect(of(spendsUnderKey(TAXI))).toBeUndefined();
    const old = spend(6);
    markReplayed(old);
    putSpend(qc, old);
    expect(of(spendsUnderKey('none'))).toEqual([id(3)]);
  });

  it('is in none of them once it is deleted, and is found in any until then', () => {
    const { qc, of } = lists();
    expect(listedSpend(qc, id(1))?.found.id).toBe(id(1));
    dropSpend(qc, id(1));
    expect(of(spendsUnderKey(FOOD))).toEqual([]);
    expect(of(spendsSinceKey(since))).toEqual([id(3)]);
    expect(listedSpend(qc, id(1))).toBeUndefined();
  });
});

describe('lists read at different times', () => {
  const under = (n: number, budgetId: string, over: Partial<SpendDto> = {}) =>
    spend(n, { budgetId, budgetAmount: over.amount ?? '10', ...over });
  const october = { spentOn: '2026-10-05', knownAt: '2026-10-05T10:00:00.000Z' };
  const reads = (...all: [key: readonly unknown[], list: SpendDto[]][]) => {
    const qc = new QueryClient();
    /* Put in from the last one, so that it is their age that counts. */
    all
      .map(
        ([key, list], at) =>
          () =>
            qc.setQueryData(key, list, { updatedAt: at + 1 }),
      )
      .reverse()
      .forEach((put) => put());
    return qc;
  };
  const seen = (qc: QueryClient, asked: Parameters<typeof latestSpends>[1]) =>
    latestSpends(qc, asked).map((s) => [s.id, s.amount]);

  for (const budgetId of [FOOD, 'none']) {
    const own = { budgetId };
    const made = budgetId === 'none' ? spend(1) : under(1, budgetId);
    it.each(['period', 'history'])(
      'keeps the later read when the %s started first and its second page finished last under ' +
        budgetId,
      async (first) => {
        using clock = vi.spyOn(Date, 'now').mockReturnValue(10_000);
        const qc = new QueryClient();
        const held = Promise.withResolvers<Response>();
        const page = (items: SpendDto[], next: string | null = null) =>
          Response.json({ items, next });
        const calls: string[] = [];
        const api = spendsApi({
          fetch: async (path) => {
            calls.push(path);
            return calls.length === 1 ? held.promise : page(calls.length === 2 ? [made] : []);
          },
        });
        const read = (period: boolean) =>
          qc.fetchQuery({
            queryKey: period ? spendsSinceKey(since) : spendsUnderKey(budgetId),
            queryFn: () => api.all(period ? since : own, true),
          });
        const slow = read(first === 'period');
        expect(calls).toHaveLength(1);
        clock.mockReturnValue(11_000);
        await read(first !== 'period');
        clock.mockReturnValue(12_600);
        held.resolve(page([], 'older'));
        await slow;
        expect(calls[2]).toContain('before=older');
        const restored = new QueryClient();
        hydrate(restored, JSON.parse(JSON.stringify(dehydrate(qc))));
        for (const client of [qc, restored]) {
          expect(seen(client, since)).toEqual([[made.id, '10']]);
          expect(seen(client, own)).toEqual([[made.id, '10']]);
        }
      },
    );
  }

  it('prefers a new read to an unstamped list from the previous release, even after a write', async () => {
    const qc = new QueryClient();
    const api = spendsApi({
      fetch: async () => Response.json({ items: [under(1, FOOD)], next: null }),
    });
    await qc.fetchQuery({ queryKey: spendsSinceKey(since), queryFn: () => api.all(since, true) });
    qc.setQueryData(spendsUnderKey(FOOD), [], { updatedAt: Date.now() + 2000 });
    putSpend(qc, under(2, FOOD));
    expect(seen(qc, { budgetId: FOOD })).toEqual([
      [id(2), '10'],
      [id(1), '10'],
    ]);
    dropSpend(qc, id(2));
    expect(seen(qc, since)).toEqual([[id(1), '10']]);
  });

  it('say the same of the period, and the older ones come from the list of their Budget', () => {
    const own = [under(2, FOOD), under(1, FOOD), under(9, FOOD, october)];
    const period = [spend(4), under(3, FOOD), under(1, FOOD, { amount: '12' })];
    const later = reads([spendsUnderKey(FOOD), own], [spendsSinceKey(since), period]);
    expect(seen(later, { budgetId: FOOD })).toEqual([
      [id(3), '10'],
      [id(1), '12'],
      [id(9), '10'],
    ]);
    const earlier = reads([spendsSinceKey(since), period], [spendsUnderKey(FOOD), own]);
    expect(seen(earlier, since)).toEqual([
      [id(4), '10'],
      [id(2), '10'],
      [id(1), '10'],
    ]);
  });

  it('have one that has gone to another Budget in the new one alone', () => {
    const qc = reads(
      [spendsUnderKey(FOOD), [under(1, FOOD)]],
      [spendsSinceKey(since), [under(1, FOOD)]],
      [spendsUnderKey(TAXI), [under(1, TAXI)]],
    );
    expect(seen(qc, { budgetId: FOOD })).toEqual([]);
    expect(seen(qc, { budgetId: TAXI })).toEqual([[id(1), '10']]);
    expect(latestSpends(qc, since).map((s) => s.budgetId)).toEqual([TAXI]);
    expect(listedSpend(qc, id(1))).toMatchObject({ found: { budgetId: TAXI }, at: 3 });
  });

  it('are no newer for what is written into them', () => {
    const qc = reads(
      [spendsUnderKey(FOOD), [under(1, FOOD)]],
      [spendsSinceKey(since), [under(2, FOOD), under(1, FOOD)]],
    );
    putSpend(qc, under(1, FOOD, { amount: '15' }));
    expect(seen(qc, { budgetId: FOOD })).toEqual([
      [id(2), '10'],
      [id(1), '15'],
    ]);
    dropSpend(qc, id(1));
    expect(seen(qc, { budgetId: FOOD })).toEqual([[id(2), '10']]);
  });
});

describe('the requests', () => {
  const api = (answers: Record<string, unknown>, asked: unknown[] = []) =>
    spendsApi({
      fetch: async (path, init) => {
        const body = init?.body as string | undefined;
        asked.push([init?.method, path, body && JSON.parse(body)]);
        const found = Object.entries(answers).find(([key]) => path.includes(key));
        const { status = 200, ...json } = (found?.[1] ?? {}) as { status?: number };
        return new Response(status === 204 ? null : JSON.stringify(json), { status });
      },
    });

  it('reads the list only until the one it looks for is there', async () => {
    const pages = {
      'before=b': { items: [spend(3)], next: 'c' },
      'before=c': { items: [spend(4)], next: null },
      limit: { items: [spend(1)], next: 'b' },
    };
    const asked: unknown[] = [];
    expect((await api(pages, asked).one(id(3)))?.id).toBe(id(3));
    expect(asked).toHaveLength(2);
    expect(await api(pages).one(id(9))).toBeNull();
  });

  it('asks for the ones of a Budget, all of them', async () => {
    const asked: [string, string][] = [];
    const list = await api({ limit: { items: [spend(1)], next: null } }, asked).all(
      { budgetId: 'none' },
      true,
    );
    expect(list.items).toHaveLength(1);
    expect(asked[0]![1]).toBe('/spends?budgetId=none&limit=200');
  });

  it('says which balances the deletion was promised over, and brings back the present ones', async () => {
    const seen = { current: { id: id(1), version: '1' }, stated: null };
    const asked: unknown[] = [];
    await api({ spends: { status: 204 } }, asked).remove(id(2), seen, '7');
    await api({ spends: { status: 204 } }, asked).remove(id(2), undefined, '7');
    expect(asked).toEqual([
      ['DELETE', `/spends/${id(2)}`, { seen }],
      ['DELETE', `/spends/${id(2)}`, {}],
    ]);
    const now = {
      id: id(90),
      name: 'Карта',
      bank: '',
      country: 'DE',
      currency: 'EUR',
      kind: 'bank_account',
      cardType: null,
      isSpending: true,
      isPinned: false,
      cardLast4: null,
      cardNetwork: null,
      cardTier: null,
      cardExpires: null,
      colorway: null,
      note: null,
      sortOrder: 0,
      archivedAt: null,
      balance: '50',
      balanceRecordedAt: null,
      goalId: null,
    };
    const refusal = { status: 409, code: 'spend_balance_changed', message: 'No', current: now };
    const failure = (await api({ spends: refusal })
      .update(id(2), { amount: '5' }, '7')
      .catch((e: unknown) => e)) as ApiError;
    expect(failure.current).toMatchObject({ id: id(90), balance: '50' });
  });
});
