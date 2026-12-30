import { leaks } from '@magermoney/ui/test/leaks';
import type { SpendDto } from '@magermoney/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, enableAutoUnmount } from '@vue/test-utils';
import { QueryClient, dehydrate, hydrate } from '@tanstack/vue-query';
import { CREATE_SPEND_KEY } from '../src/modules/spends/offline';
import { putSpend } from '../src/modules/spends/application/spend-lists';
import { pendingId, rememberSentId } from '../src/shared/api/pending-ids';
import BudgetPage from '../src/modules/plan/ui/BudgetPage.vue';
import BudgetsSegment from '../src/modules/plan/ui/BudgetsSegment.vue';
import LooseSpendsPage from '../src/modules/plan/ui/LooseSpendsPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { amountsSwitch, settled, stillClock, wholePage } from './fixtures/hidden-amounts.js';
import { json, mountAt } from './fixtures/income-mount.js';
import {
  BUDGETS,
  CLOTHES,
  FOOD,
  OUT,
  SPENDS,
  budgetDto,
  budgetWorld,
  cardDto,
  spendDto,
  spendId,
} from './fixtures/spends.js';

enableAutoUnmount(afterEach);
beforeEach(() => {
  resetDisplayCurrency();
  stillClock(new Date('2026-12-30T12:00:00.000Z'));
  amountsSwitch(false);
});
afterEach(() => amountsSwitch(false));

const norm = (text: string) => text.replace(/\s/g, ' ').trim();
const page = () => new DOMWrapper(document.body);
const at = (id: string) => page().get(`[data-testid="${id}"]`);
const has = (id: string) => page().find(`[data-testid="${id}"]`).exists();
const said = (id: string) => norm(at(id).text());
const rows = (id: string) =>
  at(id)
    .findAll('[data-testid^="spend-row-"]')
    .map((r) => r.attributes('data-testid')!.slice('spend-row-'.length));

async function open(
  id: string,
  over: Parameters<typeof budgetWorld>[0] = {},
  client?: QueryClient,
) {
  const { now, fetch } = budgetWorld(over);
  const loose = id === 'none';
  const { wrapper, router } = await mountAt(
    loose ? LooseSpendsPage : BudgetPage,
    `/plan/budgets/${id}`,
    fetch,
    {},
    true,
    client,
  );
  await settled();
  await settled();
  return { now, wrapper, router };
}
const broken = () => json({ code: 'INTERNAL', message: 'x' }, 500);

describe('BudgetPage', () => {
  it('says what is left, of what limit, till when, and every Spend it was made of', async () => {
    const { router } = await open(OUT);
    expect(page().get('h1').text()).toBe('Рестораны');
    expect(said('budget-page')).toContain('Осталось');
    expect(said('budget-left')).toContain('€136,23');
    expect(said('budget-recorded')).toBe('записано € 163,77 из € 300,00до 12 января');
    expect(has('budget-bar')).toBe(true);
    expect(rows('spends-now')).toEqual([spendId(1), spendId(4)]);
    expect(has('spends-past')).toBe(false);
    /* A meal paid in dollars says both what was paid and what it took from the Budget. */
    const dollars = norm(at(`spend-row-${spendId(1)}`).text());
    expect(dollars).toContain('−$45,00');
    expect(dollars).toContain('€ 39,27 из бюджета');
    expect(at(`spend-row-${spendId(1)}`).attributes('href')).toBe(
      `/plan/spends/${spendId(1)}/edit`,
    );
    await at('budget-edit').trigger('click');
    await settled();
    expect(router.currentRoute.value.path).toBe(`/plan/budgets/${OUT}/edit`);
  });

  it('says in a word that more than the limit is recorded', async () => {
    await open(FOOD, { spends: [...SPENDS, spendDto(6, { budgetId: FOOD, amount: '257.60' })] });
    expect(said('budget-page')).toContain('Перерасход');
    expect(said('budget-left')).toContain('−€40,00');
    expect(said('budget-page')).not.toContain('Осталось');
  });

  it('tells the Spends of the months before from the ones of this', async () => {
    const past = spendDto(7, { budgetId: OUT, spentOn: '2026-12-12', note: 'обед' });
    await open(OUT, { spends: [...SPENDS, past] });
    expect(rows('spends-now')).toEqual([spendId(1), spendId(4)]);
    expect(rows('spends-past')).toEqual([past.id]);
    expect(said(`spend-row-${past.id}`)).toContain('обед');
    expect(said('budget-left')).toContain('€136,23');
  });

  it('shows the older ones fifty at a time', async () => {
    const past = Array.from({ length: 60 }, (_, i) =>
      spendDto(200 + i, { budgetId: OUT, spentOn: '2026-11-10' }),
    );
    await open(OUT, { spends: past });
    expect(rows('spends-past')).toHaveLength(50);
    expect(said('spends-more')).toBe('Показать ещё 10');
    await at('spends-more').trigger('click');
    expect(rows('spends-past')).toHaveLength(60);
    expect(has('spends-more')).toBe(false);
  });

  it('is empty without a Spend, and asks for none where no account has any', async () => {
    const asked: string[] = [];
    await open(CLOTHES, {
      accounts: [cardDto({ hasSpends: false })],
      own: (path) => {
        asked.push(path);
        return undefined;
      },
    });
    expect(said('budget-left')).toContain('€100,00');
    expect(said('spends-none')).toBe('Пока ни одной траты');
    expect(asked).not.toContain('/spends');
  });

  it.each([
    ['2027-01-01', null, 'Начнётся 1 января'],
    ['2026-01-01', '2026-12-20', 'Закончился 20 декабря'],
  ])('has no «left» out of its days: %s to %s', async (activeFrom, activeTo, words) => {
    await open(OUT, { budgets: [budgetDto(OUT, 'Рестораны', '300', { activeFrom, activeTo })] });
    expect(has('budget-left')).toBe(false);
    expect(said('budget-limit')).toContain('€300,00');
    expect(said('budget-outside')).toMatch(new RegExp(words.split(' ').slice(-2).join(' ')));
    /* What was recorded under it is there still. */
    expect(page().findAll('[data-testid^="spend-row-"]')).toHaveLength(2);
  });

  it('keeps the limit on the screen while the Spends did not come, and asks again', async () => {
    let fails = true;
    await open(OUT, { own: (path) => (path === '/spends' && fails ? broken() : undefined) });
    expect(said('budget-limit')).toContain('€300,00');
    expect(has('budget-left')).toBe(false);
    expect(said('spends-error')).toContain('Траты не загрузились');
    fails = false;
    await at('spends-error').get('button').trigger('click');
    await settled();
    await settled();
    expect(said('budget-left')).toContain('€136,23');
  });

  it('goes by the fresher Spends of the tab when its own list was not read again', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const old = spendDto(7, { budgetId: OUT, spentOn: '2026-10-05', amount: '9' });
    const first = await open(OUT, { spends: [...SPENDS, old] }, client);
    expect(said('budget-left')).toContain('€136,23');
    first.wrapper.unmount();
    /* Another phone: one Spend more, and one of the two of before is gone. */
    const spends = [
      ...SPENDS.filter((s) => s.id !== spendId(4)),
      spendDto(8, { budgetId: OUT, amount: '44', spentOn: '2026-12-30' }),
      old,
    ];
    stillClock(new Date('2026-12-30T12:01:00.000Z'));
    const { fetch } = budgetWorld({ spends });
    const tab = await mountAt(BudgetsSegment, '/plan?tab=budgets', fetch, {}, false, client);
    await settled();
    await settled();
    expect(said(`budget-row-${OUT}`)).toContain('€216,73');
    tab.wrapper.unmount();
    await open(
      OUT,
      {
        spends,
        own: (path, _, q) => (path === '/spends' && q.get('budgetId') ? broken() : undefined),
      },
      client,
    );
    expect(said('budget-left')).toContain('€216,73');
    expect(rows('spends-now')).toEqual([spendId(8), spendId(1)]);
    expect(rows('spends-past')).toEqual([old.id]);
    expect(said('budget-page')).toContain('Не удалось обновить');
  });

  it('counts the day price once through the handoff from the journal, with no edit before it', async () => {
    const client = new QueryClient();
    const key = spendId(975);
    const input = spendDto(8, {
      budgetId: OUT,
      currency: 'USD',
      amount: '2345.67',
      note: 'tea 234567',
      spentOn: '2026-12-30',
    });
    const saved = { ...input, budgetAmount: '1765.89' };
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => (finish = resolve));
    const variables = { idempotencyKey: key, input, budgetAmount: '1765.89' };
    const write = client
      .getMutationCache()
      .build<void, Error, typeof variables, unknown>(client, {
        mutationKey: CREATE_SPEND_KEY,
        mutationFn: () => wait,
      })
      .execute(variables);
    try {
      await open(OUT, {}, client);
      expect(said('budget-left')).toContain('1 629,66');
      expect(said('spend-waiting')).toContain('Ждёт отправки');
      expect(at('spend-waiting').attributes('href')).toBeUndefined();
      amountsSwitch(true);
      await settled();
      expect(leaks(document, ['234567', '176589', '162966'])).toEqual([]);
      expect(said('spend-waiting')).not.toContain('tea');
      amountsSwitch(false);
      rememberSentId(client, pendingId(key), saved.id);
      putSpend(client, saved);
      await settled();
      expect(has('spend-waiting')).toBe(false);
      expect(said('budget-left')).toContain('1 629,66');
      expect(rows('spends-now')).toContain(saved.id);
    } finally {
      finish();
      await write;
    }
  });

  it('says that there is no such Budget', async () => {
    await open(spendId(999));
    expect(said('budget-missing')).toContain('Бюджет не найден');
  });

  it('looks the same with amounts hidden, below the limit and above it', async () => {
    amountsSwitch(true);
    const pages: string[] = [];
    for (const amount of ['1001.25', '9017.60']) {
      const { wrapper } = await open(OUT, {
        budgets: [budgetDto(OUT, 'Рестораны', '5000')],
        spends: [spendDto(9, { budgetId: OUT, amount, note: amount })],
      });
      expect(leaks(document, [amount.replace('.', ''), '500000'])).toEqual([]);
      expect(said('budget-page')).not.toContain('Перерасход');
      expect(has('budget-bar')).toBe(false);
      pages.push(wholePage());
      wrapper.unmount();
    }
    expect(pages[0]).toBe(pages[1]);
  });
});

describe('LooseSpendsPage', () => {
  const loose = [
    spendDto(30, { spentOn: '2026-12-28', amount: '12' }),
    spendDto(31, { spentOn: '2026-11-02', amount: '7', way: 'balance' }),
  ];

  it('has every Spend under no Budget, of any month', async () => {
    await open('none', { spends: [...SPENDS, ...loose], budgets: [] });
    expect(page().get('h1').text()).toBe('Траты без бюджета');
    expect(rows('spends-now')).toEqual([spendId(30)]);
    expect(rows('spends-past')).toEqual([spendId(31)]);
    expect(said(`spend-row-${spendId(31)}`)).toContain('из остатка');
    expect(said(`spend-row-${spendId(30)}`)).toMatch(/Карта.*−€12,00/);
    expect(page().text()).not.toContain('из бюджета');
  });

  it('says so when there is none, and when they did not come', async () => {
    const { wrapper } = await open('none', { budgets: BUDGETS });
    expect(said('spends-none')).toBe('Пока ни одной траты');
    wrapper.unmount();
    await open('none', { own: (path) => (path === '/spends' ? broken() : undefined) });
    expect(said('loose-spends')).toContain('Траты не загрузились');
  });
});

describe('the tab and the page behind its row', () => {
  /** As in the app: what was read less than a minute ago is not asked for again. */
  const appClient = () =>
    new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  const pair = (n: number, amount: string, over = {}) => [
    spendDto(n, { budgetId: OUT, amount, ...over }),
    spendDto(n + 1, { amount, ...over }),
  ];
  /** Under the Budget and under none: 30 of the period and 9 of October. Another phone adds 44 to each. */
  const before = [...pair(1, '30'), ...pair(3, '9', { spentOn: '2026-10-05' })];
  const after = [...pair(5, '44'), ...before];
  const PAGES = [
    { id: OUT, row: `budget-row-${OUT}`, was: '€270,00', is: '€226,00', first: 1 },
    { id: 'none', row: 'spends-loose', was: '−€30,00', is: '−€74,00', first: 2 },
  ];

  /** Opens one of them, reads it with `look`, leaves it, and gives the lists it has asked for. */
  async function visit(
    screen: string,
    time: string,
    spends: SpendDto[],
    client: QueryClient,
    look: () => void,
  ) {
    vi.setSystemTime(new Date(`2026-12-30T${time}.000Z`));
    const asked: string[] = [];
    const own = (path: string, _: unknown, q: URLSearchParams) =>
      void (path === '/spends' && asked.push(q.get('budgetId') ?? 'period'));
    const { wrapper } =
      screen === 'tab'
        ? await mountAt(
            BudgetsSegment,
            '/plan?tab=budgets',
            budgetWorld({ spends, own }).fetch,
            {},
            false,
            client,
          )
        : await open(screen, { spends, own }, client);
    await settled();
    await settled();
    look();
    wrapper.unmount();
    return asked;
  }

  for (const tabFirst of [true, false]) {
    it.each(PAGES)(
      'prefers the new ' +
        (tabFirst ? 'page' : 'tab') +
        ' after a restart with the clock set back: $id',
      async ({ id, row, was, is, first }) => {
        const previous = appClient();
        await visit(tabFirst ? 'tab' : id, '12:00:00', before, previous, () => {
          if (tabFirst) expect(said(row)).toContain(was);
          else expect(rows('spends-now')).toEqual([spendId(first)]);
        });

        // Simulate the other launch's clock without advancing this launch's sequence.
        const stored = dehydrate(previous);
        for (const { state } of stored.queries) {
          const data = state.data;
          if (
            data &&
            typeof data === 'object' &&
            'startedAt' in data &&
            typeof data.startedAt === 'number'
          )
            state.data = { ...data, startedAt: data.startedAt + 3_600_000 };
        }
        const client = appClient();
        hydrate(client, JSON.parse(JSON.stringify(stored)));
        const checkTab = () => expect(said(row)).toContain(is);
        const checkPage = () =>
          expect(rows('spends-now')).toEqual([spendId(first + 4), spendId(first)]);
        const read = await visit(
          tabFirst ? id : 'tab',
          '11:00:00',
          after,
          client,
          tabFirst ? checkPage : checkTab,
        );
        expect(read).toEqual([tabFirst ? id : 'period']);
        const cached = await visit(
          tabFirst ? 'tab' : id,
          '11:00:05',
          after,
          client,
          tabFirst ? checkTab : checkPage,
        );
        expect(cached).toEqual([]);
      },
    );
  }

  it.each(PAGES)('are the same where the tab has read later: $id', async (page) => {
    const { id, row, was, is, first } = page;
    const client = appClient();
    await visit('tab', '12:00:00', before, client, () => expect(said(row)).toContain(was));
    await visit(id, '12:01:05', before, client, () =>
      expect(rows('spends-now')).toEqual([spendId(first)]),
    );
    const tab = await visit('tab', '12:01:10', after, client, () =>
      expect(said(row)).toContain(is),
    );
    expect(tab).toEqual(['period']);
    const asked = await visit(id, '12:01:12', after, client, () => {
      expect(rows('spends-now')).toEqual([spendId(first + 4), spendId(first)]);
      if (id === OUT) expect(said('budget-left')).toContain(is);
      /* What is older than the list of the period only the page's own list has. */
      expect(rows('spends-past')).toEqual([spendId(first + 2)]);
    });
    expect(asked).toEqual([]);
  });

  it.each(PAGES)('are the same where the page has read later: $id', async (page) => {
    const { id, row, was, is, first } = page;
    const client = appClient();
    await visit('tab', '12:00:00', before, client, () => expect(said(row)).toContain(was));
    await visit(id, '12:00:10', after, client, () =>
      expect(rows('spends-now')).toEqual([spendId(first + 4), spendId(first)]),
    );
    const asked = await visit('tab', '12:00:20', after, client, () =>
      expect(said(row)).toContain(is),
    );
    expect(asked).toEqual([]);
  });
});
