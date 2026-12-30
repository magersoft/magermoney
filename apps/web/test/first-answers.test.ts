import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, type VueWrapper } from '@vue/test-utils';
import { onlineManager, QueryClient, QueryObserver, type QueryKey } from '@tanstack/vue-query';
import { defineComponent, h } from 'vue';
import { ACCOUNTS_KEY, useCreateAccount } from '../src/modules/accounts/index.js';
import { ASSETS_KEY, useCreateAsset } from '../src/modules/assets/index.js';
import { BUDGETS_KEY, useCreateBudget } from '../src/modules/budgets/index.js';
import BudgetsSegment from '../src/modules/budgets/ui/BudgetsSegment.vue';
import { EXPENSES_KEY, useCreateExpense } from '../src/modules/expenses/index.js';
import { useCategoryMutations } from '../src/modules/expenses/application/use-category-mutations.js';
import { EXPENSE_CATEGORIES_KEY } from '../src/modules/expenses/application/use-expense-categories.js';
import { GOALS_KEY, useCreateGoal } from '../src/modules/goals/index.js';
import {
  INCOME_SOURCES_KEY,
  INFLOWS_KEY,
  useCreateIncomeSource,
  useCreateInflow,
} from '../src/modules/income/index.js';
import { SNAPSHOTS_KEY, useCloseMonth } from '../src/modules/snapshots/index.js';
import { TRANSFERS_KEY, useCreateTransfer } from '../src/modules/transfers/index.js';
import { lateAnswers, type WriteKind } from '../src/shared/api/late-answers.js';
import { LET_GO_AFTER } from '../src/shared/api/write-time.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';
import { inflowDto, sourceDto } from './fixtures/income.js';

/*
 * What a create may put on the screen. The server answers a repeated one with what it
 * answered first (ADR 0007), and the record may have been changed since; and a list that
 * was asked for before the record was there does not have it.
 */
const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '44444444-4444-4444-8444-444444444444';
const dated = { activeFrom: '2026-01-01', activeTo: null };
const amount = { amount: '500', currency: 'EUR' };

const KINDS: {
  kind: string;
  /** As the app names it to the person. */
  late?: WriteKind;
  path: string;
  key: QueryKey;
  use: () => () => unknown;
  dto: object;
}[] = [
  {
    kind: 'budget',
    late: 'budget',
    path: '/budgets',
    key: BUDGETS_KEY,
    use: () => {
      const { create } = useCreateBudget();
      return () => create({ name: 'Before', monthlyLimit: '500', currency: 'EUR' });
    },
    dto: { icon: null, monthlyLimit: '500', currency: 'EUR', ...dated },
  },
  {
    kind: 'goal',
    late: 'goal',
    path: '/goals',
    key: GOALS_KEY,
    use: () => {
      const { create } = useCreateGoal();
      return () => create({ name: 'Before', targetAmount: '500', currency: 'EUR' } as never);
    },
    dto: {
      icon: null,
      targetAmount: '500',
      currency: 'EUR',
      targetDate: null,
      achievedAt: null,
      archivedAt: null,
      sortOrder: 0,
    },
  },
  {
    kind: 'expense',
    late: 'expense',
    path: '/expenses',
    key: EXPENSES_KEY,
    use: () => {
      const { create } = useCreateExpense();
      return () =>
        create({ name: 'Before', categoryId: OTHER, period: 'monthly', ...amount } as never);
    },
    dto: {
      categoryId: OTHER,
      period: 'monthly',
      billingDay: null,
      billingMonth: null,
      isEssential: false,
      ...amount,
      ...dated,
    },
  },
  {
    kind: 'income source',
    late: 'source',
    path: '/income-sources',
    key: INCOME_SOURCES_KEY,
    use: () => {
      const { create } = useCreateIncomeSource();
      return () => create({ name: 'Before', grossAmount: '500', currency: 'USD' } as never);
    },
    dto: sourceDto,
  },
  {
    kind: 'asset',
    late: 'asset',
    path: '/assets',
    key: ASSETS_KEY,
    use: () => {
      const { create } = useCreateAsset();
      return () => create({ name: 'Before', currency: 'EUR' } as never);
    },
    dto: {
      icon: null,
      currency: 'EUR',
      countsInTotal: true,
      acquiredOn: null,
      purchasePrice: null,
      archivedAt: null,
      value: '500',
      valuedOn: null,
    },
  },
  {
    kind: 'account',
    late: 'account',
    path: '/accounts',
    key: ACCOUNTS_KEY,
    use: () => {
      const { create } = useCreateAccount();
      return () => create({ name: 'Before', currency: 'EUR' } as never);
    },
    dto: acc(ID, 'EUR'),
  },
  {
    kind: 'closed month',
    late: 'month',
    path: '/snapshots',
    key: SNAPSHOTS_KEY,
    use: () => {
      const { close } = useCloseMonth();
      return () => close({ month: { year: 2026, month: 8 }, comment: null });
    },
    dto: {
      month: '2026-08',
      kind: 'closed',
      takenOn: '2026-09-01',
      plannedOutgoUsd: null,
      comment: 'Before',
      balances: [],
      rates: [],
      totals: [],
    },
  },
];
/** These have waited for their lists all along (TASK-209). */
const WAITING: typeof KINDS = [
  {
    kind: 'category',
    late: 'record',
    path: '/expense-categories',
    key: EXPENSE_CATEGORIES_KEY,
    use: () => {
      const { create } = useCategoryMutations();
      return () => create({ name: 'Before' });
    },
    dto: { icon: null, sortOrder: 0 },
  },
  {
    kind: 'inflow',
    path: '/inflows',
    key: [...INFLOWS_KEY, {}],
    use: () => {
      const { create } = useCreateInflow();
      return () => create({ incomeSourceId: ID, amount: '500' } as never);
    },
    dto: inflowDto,
  },
  {
    kind: 'transfer',
    path: '/transfers',
    key: TRANSFERS_KEY,
    use: () => {
      const { create } = useCreateTransfer();
      return () => create({ fromAccountId: ID, toAccountId: OTHER, amountSent: '5' } as never);
    },
    dto: {
      fromAccountId: ID,
      toAccountId: OTHER,
      amountSent: '5',
      amountReceived: '5',
      occurredAt: '2026-09-01T00:00:00.000Z',
      realisedRate: null,
      fee: null,
      note: null,
    },
  },
];

let wrapper: VueWrapper;
let stop: () => void;
afterEach(() => {
  stop();
  wrapper.unmount();
  vi.useRealTimers();
  onlineManager.setOnline(true);
  lateAnswers.value = [];
});

/** A create of this kind over a list on the screen, whose every reading is answered by hand. */
async function over(
  { path, key, use, dto }: (typeof KINDS)[number],
  { replayed = false, list }: { replayed?: boolean; list?: object[] } = {},
) {
  const before = { id: ID, ...dto, name: 'Before' };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const reads: { answer: (list: object[]) => void; fail: () => void }[] = [];
  const observer = new QueryObserver(client, {
    queryKey: key,
    queryFn: () =>
      list && !reads.length
        ? (reads.push({ answer: () => {}, fail: () => {} }), Promise.resolve(list))
        : new Promise<object[]>((answer, fail) =>
            reads.push({ answer, fail: () => fail(new Error()) }),
          ),
  });
  stop = observer.subscribe(() => undefined);
  await flushPromises();
  const fetch = apiOf((to, init) => {
    if (to !== path || init?.method !== 'POST') return undefined;
    const answer = json(before, 201);
    if (replayed) answer.headers.set('Idempotent-Replayed', 'true');
    return answer;
  });
  let create!: () => unknown;
  const Host = defineComponent({
    setup() {
      create = use();
      return () => h('i');
    },
  });
  ({ wrapper } = (await mountAt(Host, '/', fetch, {}, false, client)) as never);
  const done = vi.fn();
  void Promise.resolve(create()).then(done);
  await vi.waitFor(() => expect(reads.length).toBeGreaterThan(list ? 1 : 0));
  await flushPromises();
  return {
    before,
    client,
    key,
    reads,
    done,
    state: () => observer.getCurrentResult(),
    list: () => client.getQueryData(key),
    names: () => client.getQueryData<{ id: string }[]>(key)?.map((one) => JSON.stringify(one)),
  };
}

describe('the answer to a repeated create', () => {
  it.each(KINDS)('of $kind is not shown: its list is read first', async (kind) => {
    const { before, reads, done, names } = await over(kind, { replayed: true, list: [] });
    expect(done).not.toHaveBeenCalled();
    expect(names()).toEqual([]);

    const after = { ...before, name: 'After', comment: 'After' };
    reads.at(-1)!.answer([after]);
    await flushPromises();
    expect(done).toHaveBeenCalledOnce();
    expect(names()).toEqual([JSON.stringify(after)]);
  });

  const UNREAD: Record<string, (reads: { fail: () => void }[]) => void> = {
    fails: (reads) => reads.at(-1)!.fail(),
    'breaks off with the connection': () => onlineManager.setOnline(false),
  };
  it.each(
    [...KINDS, ...WAITING.slice(0, 1)].flatMap((kind) =>
      Object.keys(UNREAD).map((how) => ({ ...kind, how })),
    ),
  )(
    'of $kind is not shown either when the reading $how, and the person is told that it is saved',
    async ({ how, ...kind }) => {
      const other = { id: OTHER, ...kind.dto, name: 'Other' };
      const { reads, done, list, state } = await over(kind, { replayed: true, list: [other] });
      expect(lateAnswers.value).toEqual([]);
      UNREAD[how]!(reads);
      await flushPromises();
      expect(done).toHaveBeenCalledOnce();
      expect(list()).toEqual([other]);
      expect(state().isStale).toBe(true);
      expect(lateAnswers.value).toEqual([
        {
          kind: kind.late,
          unlisted: expect.anything(),
          answer: expect.objectContaining({ id: ID }),
        },
      ]);
      expect(lateAnswers.value[0]!.unlisted!.value).toBe(true);
    },
  );

  it('is not shown when the reading takes too long, and what comes after all is', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const { reads, done, list } = await over(KINDS[0]!, { replayed: true, list: [] });
    await vi.advanceTimersByTimeAsync(LET_GO_AFTER - 1000);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    await flushPromises();
    expect(done).toHaveBeenCalledOnce();
    expect(list()).toEqual([]);
    expect(lateAnswers.value).toHaveLength(1);
    const { unlisted } = lateAnswers.value[0]!;
    expect(unlisted!.value).toBe(true);
    const after = { id: ID, name: 'After' };
    reads.at(-1)!.answer([after]);
    await flushPromises();
    expect(list()).toEqual([after]);
    expect(unlisted!.value).toBe(false);
  });

  it('is unlisted until the list itself is read, and not when something is put into it', async () => {
    const { reads, client, key } = await over(KINDS[0]!, { replayed: true, list: [] });
    reads.at(-1)!.fail();
    await flushPromises();
    const { unlisted } = lateAnswers.value[0]!;
    /* Another record is written, and its answer goes into the list. */
    client.setQueryData(key, [{ id: OTHER }]);
    expect(unlisted!.value).toBe(true);
    /* Nor is a list of something else under the same name. */
    await client.fetchQuery({ queryKey: [...key, OTHER], queryFn: () => [] });
    expect(unlisted!.value).toBe(true);
    void client.invalidateQueries({ queryKey: key });
    await flushPromises();
    reads.at(-1)!.fail();
    await flushPromises();
    expect(unlisted!.value).toBe(true);
    void client.refetchQueries({ queryKey: key });
    await flushPromises();
    reads.at(-1)!.answer([{ id: OTHER }, { id: ID }]);
    await flushPromises();
    expect(unlisted!.value).toBe(false);
  });

  it('says nothing more once the list has been read, without the record as well', async () => {
    /* Another device has deleted it by then. */
    const { reads, done, list } = await over(KINDS[0]!, { replayed: true, list: [] });
    reads.at(-1)!.answer([]);
    await flushPromises();
    expect(done).toHaveBeenCalledOnce();
    expect(list()).toEqual([]);
    expect(lateAnswers.value).toEqual([]);
  });

  it('is not counted in the total of a list that could not be read again', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { dto } = KINDS[0]!;
    let written = false;
    const api = apiOf((path, init) => {
      if (path !== '/budgets') return undefined;
      if (init?.method !== 'POST')
        return written
          ? json({ code: 'internal', message: 'no' }, 500)
          : json([{ id: OTHER, ...dto, name: 'Other', monthlyLimit: '100' }]);
      /* Deleted by another device between the two tries: the answer is what it was. */
      written = true;
      const answer = json({ id: ID, ...dto, name: 'Before' }, 201);
      answer.headers.set('Idempotent-Replayed', 'true');
      return answer;
    });
    let create!: () => unknown;
    const Both = defineComponent({
      setup() {
        create = KINDS[0]!.use();
        return () => h(BudgetsSegment);
      },
    });
    ({ wrapper } = (await mountAt(Both, '/plan', api, {}, false, qc)) as never);
    stop = () => undefined;
    await flushPromises();
    const total = () => wrapper.get('[data-testid="budgets-total"]').text();
    expect(total()).toContain('100');
    const before = total();
    await create();
    await flushPromises();
    expect(total()).toBe(before);
    expect(wrapper.text()).not.toContain('Before');
    expect(lateAnswers.value).toHaveLength(1);
  });

  it.each(KINDS)('of $kind, given for the first time, is shown at once', async (kind) => {
    const { done, names } = await over(kind, { list: [] });
    expect(done).toHaveBeenCalledOnce();
    expect(names()).toEqual([expect.stringContaining('Before')]);
  });
});

describe('a list asked for before the record was there', () => {
  it.each([...KINDS, ...WAITING])(
    'does not hide a new $kind: it is asked for again',
    async (kind) => {
      const { before, reads, names } = await over(kind);
      expect(reads).toHaveLength(2);
      reads[0]!.answer([]);
      await flushPromises();
      if (kind.kind !== 'closed month') expect(names()).toBeUndefined();
      reads[1]!.answer([before]);
      await flushPromises();
      expect(names()).toEqual([JSON.stringify(before)]);
    },
  );

  it('nor when nobody looks at that list any more', async () => {
    const kind = KINDS[0]!;
    const open = over(kind);
    /* The screen that asked is gone by the time the record is written. */
    await vi.waitFor(() => expect(stop).toBeDefined());
    stop();
    const { reads, names, before } = await open;
    await vi.waitFor(() => expect(reads).toHaveLength(2));
    reads[0]!.answer([]);
    await flushPromises();
    expect(names()).toBeUndefined();
    reads[1]!.answer([before]);
    await flushPromises();
    expect(names()).toHaveLength(1);
  });
});
