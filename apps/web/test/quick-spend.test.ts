import { describe, it, expect, vi, afterEach } from 'vitest';
import { QueryObserver, QueryClient, dehydrate, hydrate, onlineManager } from '@tanstack/vue-query';
import type { AccountDto, SpendDto } from '@magermoney/contracts';
import { registerOfflineWrites } from '@/app/offline-writes';
import { defaultQueryOptions } from '@/app/query';
import { ACCOUNTS_KEY, RECORD_BALANCE_KEY, JOURNAL_SCOPE } from '@/modules/accounts/offline';
import { CREATE_SPEND_KEY, SPENDS_KEY } from '@/modules/spends/offline';
import { pendingId, UnsentRowError } from '@/shared/api/pending-ids';
import { unsavedWrites, saveBeforeRefetch } from '@/shared/api/unsaved-writes';
import type { ApiClient } from '@/shared/api/client';
import { typedBody } from './fixtures/typed-body';
const ownerId = crypto.randomUUID(),
  id = crypto.randomUUID(),
  balanceKey = crypto.randomUUID(),
  key = crypto.randomUUID();
const current = { id: crypto.randomUUID(), version: '41' };
const seen = { current, stated: current };
const account = {
  id,
  hasSpends: false,
  balance: '100',
  currency: 'EUR',
  current,
  stated: { ...current, amount: '100', at: '2026-01-02T00:00:00.000Z' },
  balanceRecordedAt: '2026-01-02T00:00:00.000Z',
};
const input = {
  accountId: id,
  amount: '18',
  currency: 'EUR',
  way: 'debit',
  spentOn: '2026-01-05',
  budgetId: null,
  seen,
  queued: true,
};
const vars = { ownerId, idempotencyKey: key, input };
const at = '2026-01-05T05:30:00.000Z';
const spend = {
  ...input,
  accountAmount: '18',
  budgetAmount: null,
  note: null,
  version: '56',
  createdAt: at,
  knownAt: at,
  updatedAt: at,
  id: crypto.randomUUID(),
};
const manual = {
  id: crypto.randomUUID(),
  version: '49',
  accountId: id,
  amount: '90',
  origin: 'manual',
  recordedAt: at,
  transferId: null,
  note: null,
};
const pending = { id: pendingId(balanceKey), version: '' };
const afterBalance = { ...vars, input: { ...input, seen: { current: pending, stated: pending } } };
const listKey = [...SPENDS_KEY, { from: '2026-01-01', knownAfter: at }, 'before'];
function client(fetch: ApiClient['fetch']) {
  const qc = new QueryClient({
    defaultOptions: {
      ...defaultQueryOptions,
      mutations: { ...defaultQueryOptions.mutations, retryDelay: 0 },
    },
  });
  registerOfflineWrites(qc, { fetch }, () => ownerId);
  return qc;
}
const response = (body: unknown, status = 201) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const run = (qc: QueryClient, mutationKey: readonly string[], v: unknown) =>
  qc.getMutationCache().build(qc, { mutationKey }).execute(v);
afterEach(() => onlineManager.setOnline(true));
describe('a spend in the journal queue', () => {
  it('substitutes both stamps after restart, before releasing the journal', async () => {
    const qc = client(async () => {
      throw new TypeError('offline');
    });
    qc.setQueryData(ACCOUNTS_KEY, [account]);
    onlineManager.setOnline(false);
    void run(qc, RECORD_BALANCE_KEY, {
      id,
      ownerId,
      idempotencyKey: balanceKey,
      input: { amount: '90' },
    });
    void run(qc, CREATE_SPEND_KEY, afterBalance);
    await vi.waitFor(() => expect(dehydrate(qc).mutations).toHaveLength(2));
    expect(qc.getQueryData<AccountDto[]>(ACCOUNTS_KEY)?.[0]?.balance).toBe('72');
    const request = vi.fn<ApiClient['fetch']>(async (path) =>
      response(path === '/spends' ? spend : manual),
    );
    const restored = client(request);
    hydrate(restored, dehydrate(qc));
    onlineManager.setOnline(true);
    await restored.resumePausedMutations();
    expect(request.mock.calls.map(([p]) => p)).toEqual([
      '/accounts/' + id + '/balances',
      '/spends',
    ]);
    const stamp = { id: manual.id, version: manual.version };
    expect(typedBody(request.mock.calls[1]![1]?.body)).toEqual({
      ...input,
      seen: { current: stamp, stated: stamp },
    });
  });
  it('retries a lost reply and an expired session with the original stamps and key', async () => {
    const request = vi
      .fn<ApiClient['fetch']>()
      .mockRejectedValueOnce(new TypeError('Load failed'))
      .mockResolvedValueOnce(response({ code: 'UNAUTHORIZED', message: 'Expired' }, 401))
      .mockResolvedValueOnce(response(spend));
    const qc = client(request);
    qc.setQueryData(ACCOUNTS_KEY, [account]);
    qc.setQueryData(listKey, []);
    await run(qc, CREATE_SPEND_KEY, vars);
    expect(request).toHaveBeenCalledTimes(3);
    for (const [path, init] of request.mock.calls) {
      expect(path).toBe('/spends');
      expect(new Headers(init?.headers).get('idempotency-key')).toBe(key);
      expect(typedBody(init?.body)).toEqual(input);
    }
    expect(qc.getQueryData<SpendDto[]>(listKey)?.map((s) => s.id)).toEqual([spend.id]);
    expect(qc.getQueryData<AccountDto[]>(ACCOUNTS_KEY)?.[0]?.balance).toBe('82');
  });
  it('does not silently apply a debit after a refused statement', async () => {
    const fetch = vi.fn(async () => response(spend));
    const qc = client(fetch);
    await expect(run(qc, CREATE_SPEND_KEY, afterBalance)).rejects.toBeInstanceOf(UnsentRowError);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('takes the settled price for an offline purchase that had no rate', async () => {
    const inputFx = { ...input, currency: 'USD' };
    const qc = client(async () => {
      if (!onlineManager.isOnline()) throw new TypeError('offline');
      return response({ ...spend, ...inputFx, accountAmount: '16' });
    });
    qc.setQueryData(ACCOUNTS_KEY, [account]);
    onlineManager.setOnline(false);
    const sent = run(qc, CREATE_SPEND_KEY, { ...vars, input: inputFx, accountAmount: null });
    await vi.waitFor(() => expect(dehydrate(qc).mutations).toHaveLength(1));
    expect(qc.getQueryData<AccountDto[]>(ACCOUNTS_KEY)?.[0]?.balance).toBe('100');
    onlineManager.setOnline(true);
    await qc.resumePausedMutations();
    await sent;
    expect(qc.getQueryData<AccountDto[]>(ACCOUNTS_KEY)?.[0]?.balance).toBe('84');
  });
  it('keeps the first answer over an older read before the rest of the journal drains', async () => {
    const posted = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<Response>();
    const old = Promise.withResolvers<SpendDto[]>();
    const last = Promise.withResolvers<void>();
    const qc = client(async () => {
      posted.resolve();
      return answer.promise;
    });
    const under = [...SPENDS_KEY, { budgetId: 'none' }];
    qc.setQueryData(listKey, [], { updatedAt: 1000 });
    qc.setQueryData(under, [], { updatedAt: 2000 });
    const first = run(qc, CREATE_SPEND_KEY, vars);
    await posted.promise;
    const second = qc
      .getMutationCache()
      .build(qc, {
        scope: JOURNAL_SCOPE,
        mutationFn: () => last.promise,
      })
      .execute(undefined);
    const reads = [listKey, under].map((queryKey) =>
      qc.fetchQuery({ queryKey, queryFn: () => old.promise, staleTime: 0 }),
    );
    const settled = Promise.allSettled(reads);
    answer.resolve(response(spend));
    await first;
    old.resolve([]);
    await settled;
    last.resolve();
    await second;
    expect(qc.getQueryData(listKey)).toMatchObject([{ id: spend.id }]);
    expect(qc.getQueryData(under)).toMatchObject([{ id: spend.id }]);
    expect(qc.getQueryState(listKey)?.dataUpdatedAt).toBe(1000);
    expect(qc.getQueryState(under)?.dataUpdatedAt).toBe(2000);
  });

  it('remembers the answer before the queued purchase disappears, even when both reads fail', async () => {
    const qc = client(async () => {
      throw new TypeError('offline');
    });
    qc.setQueryData(ACCOUNTS_KEY, [account]);
    qc.setQueryData(listKey, []);
    onlineManager.setOnline(false);
    void run(qc, CREATE_SPEND_KEY, vars);
    await vi.waitFor(() => expect(dehydrate(qc).mutations).toHaveLength(1));
    const restored = client(async (p) =>
      p === '/spends' ? response(spend) : response({ code: 'NO', message: 'no' }, 503),
    );
    hydrate(restored, dehydrate(qc));
    onlineManager.setOnline(true);
    const fail = vi.fn(async () => {
      throw new TypeError('no read');
    });
    const stops = [ACCOUNTS_KEY, listKey].map((queryKey) =>
      new QueryObserver(restored, {
        queryKey,
        queryFn: fail,
        retry: false,
        refetchOnMount: false,
      }).subscribe(() => {}),
    );
    let saved: ReturnType<typeof dehydrate> | undefined;
    saveBeforeRefetch(restored, async () => {
      saved = dehydrate(restored);
    });
    await restored.resumePausedMutations();
    expect(unsavedWrites(restored)).toEqual([]);
    expect(fail).toHaveBeenCalledTimes(2);
    stops.forEach((stop) => stop());
    expect(restored.getQueryState(listKey)?.status).toBe('error');
    expect(restored.getQueryState(ACCOUNTS_KEY)?.status).toBe('error');
    expect(saved).toBeDefined();
    const restarted = new QueryClient();
    hydrate(restarted, saved!);
    expect(restarted.getQueryData<AccountDto[]>(ACCOUNTS_KEY)?.[0]).toMatchObject({
      balance: '82',
      hasSpends: true,
    });
    expect(restarted.getQueryData<SpendDto[]>(listKey)?.map((s) => s.id)).toEqual([spend.id]);
  });
});
