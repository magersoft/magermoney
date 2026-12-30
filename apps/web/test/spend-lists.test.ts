import { QueryClient } from '@tanstack/vue-query';
import { describe, expect, it } from 'vitest';
import type { SpendDto } from '@magermoney/contracts';
import { ApiError } from '../src/shared/api/client.js';
import { markReplayed } from '../src/shared/api/replayed.js';
import {
  dropSpend,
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
    expect(list).toHaveLength(1);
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
