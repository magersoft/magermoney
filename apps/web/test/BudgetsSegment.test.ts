import { leaks } from '@magermoney/ui/test/leaks';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { enableAutoUnmount } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import DashboardPage from '../src/modules/dashboard/ui/DashboardPage.vue';
import BudgetsSegment from '../src/modules/plan/ui/BudgetsSegment.vue';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { amountsSwitch, settled, stillClock, wholePage } from './fixtures/hidden-amounts.js';
import { cur, json, mountAt } from './fixtures/income-mount.js';
import {
  BUDGETS,
  CLOTHES,
  FOOD,
  NOVEMBER,
  OUT,
  SPENDS,
  TAXI,
  budgetDto,
  budgetWorld,
  cardDto,
  spendDto,
} from './fixtures/spends.js';

enableAutoUnmount(afterEach);
beforeEach(() => {
  resetDisplayCurrency();
  stillClock(new Date('2026-12-30T12:00:00.000Z'));
  amountsSwitch(false);
});
afterEach(() => amountsSwitch(false));

/** Amounts group thousands with a no-break space. */
const norm = (text: string) => text.replace(/\s/g, ' ');
const by = (id: string) => `[data-testid="${id}"]`;

/** What a screen reader has of a link: its own words in the order they are seen, and no other name. */
const heard = (link: { element: Element; attributes: (name: string) => string | undefined }) => {
  expect(link.attributes('aria-label')).toBeUndefined();
  const copy = link.element.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((el) => el.remove());
  const words = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  const said: string[] = [];
  while (words.nextNode()) said.push(words.currentNode.textContent!.trim());
  return norm(said.filter(Boolean).join(' '));
};

async function open(over: Parameters<typeof budgetWorld>[0] = {}, client?: QueryClient) {
  const { now, fetch } = budgetWorld(over);
  const { wrapper, router } = await mountAt(
    BudgetsSegment,
    '/plan?tab=budgets',
    fetch,
    {},
    false,
    client,
  );
  await settled();
  await settled();
  const said = (id: string) => norm(wrapper.get(by(id)).text());
  return { now, wrapper, router, said, has: (id: string) => wrapper.find(by(id)).exists() };
}

const refused = () => json({ error: { code: 'INTERNAL', message: 'x' } }, 500);

describe('BudgetsSegment', () => {
  it('says once how much is left, till when, and beside it two sums with a day each', async () => {
    const { wrapper, said } = await open();
    expect(said('budgets-left')).toContain('€465,33');
    expect(said('budgets-until')).toBe('до 12 января');
    expect(said('gone-from-accounts')).toMatch(/^Ушло со счетовк 26 декабря/);
    expect(said('gone-from-accounts')).toContain('−€1 218,97');
    expect(said('budgets-recorded')).toMatch(/^Записано по бюджетамс 13 декабря/);
    expect(said('budgets-recorded')).toContain('−€494,67');
    expect(norm(wrapper.text()).match(/465,33/g)).toHaveLength(2);
    expect(wrapper.text()).not.toMatch(/всего|итого|вместе/i);
  });

  it.each([
    ['EUR', '1218.97', '1 218,97', false],
    ['USD', '1523.71', '1 218,97', false], // €1 218.968
    ['USD', '1523.72', '1 218,98', true], // €1 218.976
  ] as const)(
    'compares the two displayed sums for %s %s only when shown',
    async (currency, budgetAmount, shown, differs) => {
      const hidden = amountsSwitch(true);
      const { has, said } = await open({
        budgets: [budgetDto(FOOD, 'Продукты', '2000', { currency })],
        spends: [spendDto(1, { way: 'balance', budgetId: FOOD, amount: '1218.97', budgetAmount })],
      });
      expect(has('budgets-why')).toBe(true);
      hidden.value = false;
      await settled();
      expect(said('gone-from-accounts')).toContain('−€1 218,97');
      expect(said('budgets-recorded')).toContain('−€' + shown);
      expect(has('budgets-why')).toBe(differs);
      hidden.value = true;
      await settled();
      expect(has('budgets-why')).toBe(true);
    },
  );

  it.each([FOOD, null])(
    'includes the closing day only in the sum with a purchase after the close under %s',
    async (budgetId) => {
      stillClock(new Date('2027-01-01T18:00:00Z'));
      const spentOn = '2027-01-01';
      const before = { spentOn, createdAt: '2027-01-01T11:00:00Z' };
      const { said } = await open({
        snapshots: [
          { ...NOVEMBER, month: '2026-12', takenOn: spentOn, takenAt: '2027-01-01T12:00:00Z' },
        ],
        spends: [
          spendDto(1, { ...before, budgetId: FOOD }),
          spendDto(2, before),
          spendDto(3, { budgetId, spentOn, amount: '11', createdAt: '2027-01-01T13:00:00Z' }),
        ],
      });
      const recorded = said('budgets-recorded');
      const loose = said('spends-loose');
      expect(budgetId ? recorded : loose).toContain('11,00');
      expect(budgetId ? recorded : loose).toContain('с 1 января');
      expect(budgetId ? loose : recorded).toContain('с 2 января');
    },
  );

  it('explains on a press why the two sums differ', async () => {
    const { wrapper } = await open();
    const why = wrapper.get(by('budgets-why'));
    const said = wrapper.get(`[id="${why.attributes('aria-controls')}"]`);
    expect([why.attributes('aria-expanded'), said.isVisible()]).toEqual(['false', false]);
    await why.trigger('click');
    expect([why.attributes('aria-expanded'), said.isVisible()]).toEqual(['true', true]);
    expect(said.text()).toContain('платежи вне бюджетов');
  });

  it('tells the same «Ушло» as Home', async () => {
    const { said } = await open();
    const home = await mountAt(DashboardPage, '/', budgetWorld().fetch);
    await settled();
    await settled();
    /* There in whole units, here to the cent, beside the other sum. */
    expect(norm(home.wrapper.get(by('vessel-gone')).text())).toMatch(/€1 219(?!\d)/);
    expect(said('gone-from-accounts')).toContain('−€1 218,97');
  });

  it('has a row a Budget, the largest limit first: what is left, the limit, the bar', async () => {
    const { wrapper } = await open();
    const rows = wrapper.findAll('[data-testid^="budget-row-"]');
    expect(rows.map((r) => r.attributes('data-testid'))).toEqual(
      [FOOD, OUT, CLOTHES, TAXI].map((id) => `budget-row-${id}`),
    );
    const out = rows[1]!;
    expect(out.attributes('href')).toBe(`/plan/budgets/${OUT}`);
    expect(norm(out.text())).toContain('из € 300,00');
    expect(norm(out.text())).toContain('€136,23');
    expect(heard(out)).toBe('Рестораны из € 300,00 осталось 136,23 €');
    expect(out.get(`${by('budget-bar')} > span`).attributes('style')).toMatch(/scaleX\(0\.5459/);
    /* With nothing recorded what is left is the limit: once is enough, and there is nothing to draw. */
    expect(heard(rows[2]!)).toBe('Одежда осталось 100,00 €');
    expect(rows[2]!.text()).not.toContain('из');
    expect(rows[2]!.find(by('budget-bar')).exists()).toBe(false);
    /* One without an icon has its first letter there, so the names and the bars are one column. */
    const discs = rows.map((r) => r.get(by('budget-icon')));
    expect(discs.slice(1).map((d) => d.text())).toEqual(['Р', 'О', 'Т']);
    expect(discs[0]!.text()).not.toBe('П');
    expect(discs.every((d) => d.attributes('aria-hidden') === 'true')).toBe(true);
    expect([...wrapper.get('[data-slot="row-group-list"]').element.children].length).toBe(4);
  });

  it('says in a word that more than the limit is recorded', async () => {
    const { wrapper, said } = await open({
      spends: [...SPENDS, spendDto(6, { budgetId: FOOD, amount: '257.60' })],
    });
    const row = wrapper.get(by(`budget-row-${FOOD}`));
    expect(norm(row.text())).toContain('−€40,00');
    expect(row.text()).toContain('перерасход');
    expect(heard(row)).toBe('Продукты из € 500,00 −40,00 € перерасход');
    expect(row.get(`${by('budget-bar')} > span`).classes()).toContain('bg-negative');
    expect(said('budgets-left')).toContain('€207,73');
    expect(wrapper.get(by(`budget-row-${OUT}`)).text()).not.toContain('перерасход');
  });

  it('has a zero recorded and whole limits while there are no Spends', async () => {
    const asked: string[] = [];
    const { said, has } = await open({
      accounts: [cardDto({ hasSpends: false })],
      spends: [],
      own: (path) => void asked.push(path),
    });
    expect(said('budgets-left')).toContain('€960,00');
    expect(said('budgets-recorded')).toContain('€0,00');
    expect(has('spends-loose')).toBe(false);
    expect(asked).not.toContain('/spends');
  });

  it('puts the reason and its button in the place of «Ушло», and the rest stands', async () => {
    const old = '2026-11-20T18:00:00.000Z';
    const { said, has, wrapper } = await open({
      accounts: [cardDto({ balanceRecordedAt: old, balanceDeclaredAt: old })],
    });
    expect(wrapper.get(by('gone-unknown')).attributes('data-reason')).toBe('old-balances');
    expect(said('gone-unknown')).toContain('Ушло со счетов');
    expect(said('gone-action')).toContain('Обновить остатки');
    expect([has('gone-from-accounts'), has('budgets-why')]).toEqual([false, false]);
    expect(said('budgets-left')).toContain('€465,33');
    expect(said('budgets-recorded')).toContain('€494,67');
  });

  it('keeps the limits when the Spends do not come, and asks for them again', async () => {
    const { now, wrapper, said, has } = await open({
      own: (path) => (path === '/spends' ? refused() : undefined),
    });
    expect(said('spends-error')).toContain('Траты не загрузились');
    /* «Ушло» waits for the same list: one reason and one button for both. */
    expect(wrapper.findAll('button').filter((b) => b.text() === 'Повторить')).toHaveLength(1);
    expect(['budgets-left', 'budgets-recorded', 'budget-bar', 'budgets-sums'].map(has)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(heard(wrapper.get(by(`budget-row-${OUT}`)))).toBe('Рестораны 300,00 €');
    now.own = () => undefined;
    await wrapper.get(`${by('spends-error')} button`).trigger('click');
    await settled();
    await settled();
    expect(has('spends-error')).toBe(false);
    expect(said('budgets-left')).toContain('€465,33');
  });

  it('is a skeleton, and no zero, while the Spends are on their way', async () => {
    const { has } = await open({
      own: (path) => (path === '/spends' ? new Promise<Response>(() => {}) : undefined),
    });
    expect([has('budgets-loading'), has('budgets-left')]).toEqual([true, false]);
  });

  it('calls to close the month where the limits have run past their day', async () => {
    stillClock(new Date('2027-01-29T12:00:00.000Z'));
    const { wrapper, said, has } = await open({
      spends: [...SPENDS, spendDto(6, { budgetId: FOOD, amount: '257.60', spentOn: '2027-01-20' })],
    });
    expect(said('budgets-late')).toContain(
      'Декабрь не закрыт, и траты здесь уже за 48 дней. Закройте его, и лимиты начнутся заново.',
    );
    expect(wrapper.get(by('budgets-close')).text()).toBe('Закрыть декабрь');
    expect(wrapper.get(by('budgets-close')).attributes('href')).toBe('/close');
    expect(said('budgets-until')).toBe('Срок вышел 12 января');
    /* The same limit of 500, and not two of them. */
    expect(norm(wrapper.get(by(`budget-row-${FOOD}`)).text())).toContain('−€40,00');
    expect([has('gone-from-accounts'), has('gone-unknown')]).toEqual([false, false]);
  });

  it('goes by the calendar month until the first close, and offers it', async () => {
    const { said, has } = await open({ snapshots: [] });
    expect(said('budgets-until')).toBe('до 31 декабря');
    expect(has('budgets-late')).toBe(false);
    expect(said('gone-unknown')).toMatch(/закр/i);
    expect(said('budgets-recorded')).toContain('с 1 декабря');
  });

  it('names what has no rate and leaves it out of the sums', async () => {
    const lari = '00000000-0000-4000-8000-000000000074';
    const { wrapper, said } = await open({
      budgets: [...BUDGETS, budgetDto(lari, 'Отпуск', '900', { currency: 'GEL' })],
      own: (path) =>
        path === '/me/currencies' ? json(['USD', 'EUR', 'GEL'].map((c) => cur(c))) : undefined,
    });
    expect(said('budgets-left')).toContain('€465,33');
    expect(wrapper.text()).toContain('Нет курса для: Отпуск. Они не вошли в итог.');
    expect(norm(wrapper.get(by(`budget-row-${lari}`)).text())).toMatch(/900,00.*GEL|GEL.*900,00/);
  });

  it('counts a Budget of another currency by the rate, and says at which', async () => {
    const dollars = '00000000-0000-4000-8000-000000000074';
    const { wrapper, said } = await open({
      budgets: [...BUDGETS, budgetDto(dollars, 'Подписки', '125', { currency: 'USD' })],
    });
    expect(said('budgets-left')).toContain('€565,33');
    expect(wrapper.get(by(`budget-row-${dollars}`)).text()).toContain('USD');
    expect(said('budgets-rate-note')).toContain('30 декабря');
  });

  describe('the Spends without a Budget', () => {
    const past = spendDto(7, { spentOn: '2026-10-02', amount: '9' });

    it('lead to their list with what was recorded in the period', async () => {
      const { wrapper, said } = await open({
        spends: [...SPENDS, past, spendDto(8, { amount: '12' })],
      });
      expect(said('spends-loose')).toContain('Траты без бюджета');
      expect(said('spends-loose')).toContain('−€12,00');
      expect(wrapper.get(by('spends-loose')).attributes('href')).toBe('/plan/budgets/none');
      /* They are no part of what was recorded under the Budgets. */
      expect(said('budgets-recorded')).toContain('€494,67');
    });

    it('stay in sight for a past one, and where there is no Budget at all', async () => {
      expect((await open({ spends: [...SPENDS, past] })).said('spends-loose')).toContain('€0,00');
      const { has, said } = await open({ budgets: [], spends: [past] });
      expect([has('budgets-empty'), has('spends-loose'), has('budgets-sums')]).toEqual([
        true,
        true,
        false,
      ]);
      expect(said('budgets-empty')).toContain('Пока ни одного бюджета');
    });

    it('are not spoken of while there is none', async () => {
      const { has, wrapper } = await open({ budgets: [], spends: [] });
      expect(has('spends-loose')).toBe(false);
      expect(wrapper.get(by('budgets-add')).attributes('href')).toBe('/plan/budgets/new');
    });

    /** The list of the ones without a Budget, whatever their day is, and that one alone. */
    const noHistory: NonNullable<Parameters<typeof budgetWorld>[0]>['own'] = (path, _, q) =>
      path === '/spends' && q.get('budgetId') ? refused() : undefined;
    const buttons = (wrapper: Awaited<ReturnType<typeof open>>['wrapper']) =>
      wrapper.findAll('button').filter((b) => b.text() === 'Повторить');

    it('do not hold the sums while their history is on the way', async () => {
      const history = Promise.withResolvers<Response>();
      const { has, said } = await open({
        own: (path, _, q) =>
          path === '/spends' && q.get('budgetId') ? history.promise : undefined,
      });
      expect(has('budgets-loading')).toBe(false);
      expect(said('budgets-left')).toContain('€465,33');
      expect(has('spends-loose')).toBe(false);
      expect(has('spends-error')).toBe(false);
      history.resolve(json({ items: [past], next: null }));
      await settled();
      await settled();
      expect(said('spends-loose')).toContain('€0,00');
      expect(said('budgets-left')).toContain('€465,33');
    });

    it('are counted from the Spends of the period, however old the list of their history is', async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const ten = [...SPENDS, spendDto(8, { amount: '10' })];
      const before = await open({ spends: ten }, client);
      expect(before.said('spends-loose')).toContain('−€10,00');
      before.wrapper.unmount();
      const more = [...ten, spendDto(9, { amount: '44', way: 'counted' })];
      const { said, has } = await open({ spends: more, own: noHistory }, client);
      expect(said('spends-loose')).toContain('−€54,00');
      expect(has('spends-error')).toBe(false);
    });

    it('have neither a day nor a sum while nobody knows since when they are counted', async () => {
      const { wrapper, said, has } = await open({
        spends: [
          spendDto(8, { amount: '80', spentOn: '2026-12-21' }),
          spendDto(9, { amount: '10', spentOn: '2026-12-30' }),
        ],
        own: (path) => (path === '/snapshots' ? refused() : undefined),
      });
      expect(said('spends-loose')).toBe('Траты без бюджета');
      expect(wrapper.get(by('spends-loose')).attributes('href')).toBe('/plan/budgets/none');
      expect(has('spends-error')).toBe(true);
    });

    it.each([
      ['without a Budget', []],
      ['with one that is over', [budgetDto(TAXI, 'Такси', '60', { activeTo: '2026-01-31' })]],
    ])('name the currency that has no rate and is not in the sum, %s', async (_, budgets) => {
      const { wrapper, said } = await open({
        budgets,
        spends: [
          spendDto(8, { amount: '50' }),
          spendDto(9, { amount: '17', currency: 'USD', accountAmount: '14' }),
        ],
        rates: [],
      });
      expect(said('spends-loose')).toContain('−€50,00');
      expect(wrapper.text()).toContain('Нет курса для: USD. Они не вошли в итог.');
    });

    it('keep the way to them and a repeat without a Budget, when their list is refused', async () => {
      const own = await open({ budgets: [], spends: [past], own: noHistory });
      expect(own.has('budgets-empty')).toBe(true);
      expect(own.said('spends-loose')).toBe('Траты без бюджета');
      expect(own.said('spends-error')).toContain('Траты без бюджета не загрузились');
      own.now.own = () => undefined;
      await buttons(own.wrapper)[0]!.trigger('click');
      await settled();
      await settled();
      expect(own.has('spends-error')).toBe(false);
      expect(own.said('spends-loose')).toContain('€0,00');
    });

    it('stay in sight without a Budget, when no list of Spends comes', async () => {
      const { wrapper, said } = await open({
        budgets: [],
        spends: [past],
        own: (path) => (path === '/spends' ? refused() : undefined),
      });
      expect(said('spends-loose')).toBe('Траты без бюджета');
      expect(said('spends-error')).toContain('Траты не загрузились');
      expect(buttons(wrapper)).toHaveLength(1);
    });

    it('are told to be old when the closes could not be read again', async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      (await open({}, client)).wrapper.unmount();
      const own = (path: string) => (path === '/snapshots' ? refused() : undefined);
      const { wrapper, said } = await open({ own }, client);
      expect(said('budgets-left')).toContain('€465,33');
      expect(wrapper.text()).toContain('Не удалось обновить данные');
    });

    it('are not asked for past the period while it has one', async () => {
      const asked: string[] = [];
      const own = (path: string, _: unknown, q: URLSearchParams) =>
        void (path === '/spends' && asked.push(q.get('budgetId') ?? 'period'));
      await open({ spends: [...SPENDS, spendDto(8, { amount: '12' })], own });
      expect(asked).not.toContain('none');
      await open({ own });
      expect(asked).toContain('none');
    });

    it('are not spoken of to a person without a Spend, whatever else is refused', async () => {
      const { has } = await open({
        budgets: [],
        spends: [],
        accounts: [cardDto({ hasSpends: false })],
        own: (path) => (path === '/snapshots' ? refused() : undefined),
      });
      expect(['spends-loose', 'spends-error'].map(has)).toEqual([false, false]);
    });
  });

  it('keeps the ones to come and the ones that are over apart, with their limit and their day', async () => {
    const { wrapper, said, has } = await open({
      budgets: [
        ...BUDGETS.filter((b) => b.id !== TAXI && b.id !== CLOTHES),
        budgetDto(CLOTHES, 'Одежда', '100', { activeFrom: '2099-01-01' }),
        budgetDto(TAXI, 'Такси', '60', { activeTo: '2026-12-25' }),
      ],
    });
    expect(said('budgets-left')).toContain('€353,83');
    /* What was recorded under the one that ended in the period was recorded all the same. */
    expect(said('budgets-recorded')).toContain('€494,67');
    expect(said('budgets-later')).toContain('Начнётся 1 января 2099');
    expect(wrapper.get(by('budgets-later')).get('a').attributes('href')).toBe(
      `/plan/budgets/${CLOTHES}`,
    );
    expect(has(`budget-row-${TAXI}`)).toBe(false);
    await wrapper.get(by('budgets-ended-toggle')).trigger('click');
    expect(said(`budget-row-${TAXI}`)).toContain('Закончился 25 декабря');
  });

  it('says there are no limits now when all of them have ended', async () => {
    const { said, has } = await open({
      budgets: [budgetDto(TAXI, 'Такси', '60', { activeTo: '2026-01-31' })],
      spends: [],
    });
    expect(said('budgets-none-now')).toBe('Лимитов пока нет');
    expect(has('budgets-left')).toBe(false);
  });

  it('says the list did not load instead of showing an empty plan', async () => {
    const { said, has } = await open({
      own: (path) => (path === '/budgets' ? refused() : undefined),
    });
    expect(has('budgets-empty')).toBe(false);
    expect(said('budgets-error')).toContain('бюджеты');
  });

  it('is the same page hidden, whatever was recorded', async () => {
    amountsSwitch(true);
    const pages: string[] = [];
    for (const amount of ['1001.25', '4717.60', '9017.60']) {
      const { wrapper } = await open({
        budgets: BUDGETS.map((b) => (b.id === FOOD ? { ...b, monthlyLimit: '5000' } : b)),
        spends: [...SPENDS, spendDto(6, { budgetId: FOOD, amount })],
      });
      expect(wrapper.find(by('budget-bar')).exists()).toBe(false);
      expect(wrapper.text()).not.toContain('перерасход');
      /* The one without a Spend looks like the rest. */
      expect(wrapper.get(by(`budget-row-${CLOTHES}`)).text()).toContain('из');
      /* By name: the order would tell which limit is the larger. */
      expect(
        wrapper
          .findAll('[data-testid^="budget-row-"]')
          .map((r) => r.attributes('data-testid')!.slice(11)),
      ).toEqual([CLOTHES, FOOD, OUT, TAXI]);
      expect(leaks(document, [amount.replace('.', ''), '500000', '121897'])).toEqual([]);
      pages.push(wholePage());
      wrapper.unmount();
    }
    expect(new Set(pages).size).toBe(1);
  });

  it('would have told them apart shown, so the page above proves something', async () => {
    const pages: string[] = [];
    for (const amount of ['1', '900']) {
      const { wrapper } = await open({
        spends: [...SPENDS, spendDto(6, { budgetId: FOOD, amount })],
      });
      pages.push(wholePage());
      wrapper.unmount();
    }
    expect(new Set(pages).size).toBe(2);
  });
});

/** Nothing under `budgets` may promise a figure that arrives later. */
describe('budgets copy', () => {
  const leaves = (node: unknown): string[] =>
    typeof node === 'string' ? [node] : Object.values(node as object).flatMap(leaves);
  it.each([ru, en])('promises nothing', ({ budgets }) => {
    const promises = leaves(budgets).filter((v) =>
      /закроете месяц|появится|пока везде ноль|close the month|arrives|until then/i.test(v),
    );
    expect(promises).toEqual([]);
  });
});
