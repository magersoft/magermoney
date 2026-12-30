import { beforeEach, describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import SavingsPage from '../src/modules/savings/ui/SavingsPage.vue';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';
import { amountsSwitch, screen, stillClock } from './fixtures/hidden-amounts.js';

const GOAL_ID = '11111111-1111-4111-8111-111111111111';
/* Account ids are uuids in the contract, so a short stub fails the client parse. */
const ACC_A = '22222222-2222-4222-8222-222222222222';
const ACC_B = '33333333-3333-4333-8333-333333333333';
const ACC_C = '44444444-4444-4444-8444-444444444444';

const goalDto = (over: object = {}) => ({
  id: GOAL_ID,
  name: 'Машина',
  icon: null,
  color: null,
  targetAmount: '10000',
  currency: 'USD',
  targetDate: null,
  achievedAt: null,
  archivedAt: null,
  sortOrder: 0,
  ...over,
});

const TODAY = new Date('2026-12-15T09:00:00.000Z');
beforeEach(() => {
  amountsSwitch(false);
  stillClock(TODAY);
});

/** 1 000 at the end of August and 3 000 from September on: 2 000 over the three months to November. */
const journal = [
  {
    id: '55555555-5555-4555-8555-555555555552',
    accountId: ACC_A,
    amount: '3000',
    recordedAt: '2026-09-10T09:00:00.000Z',
  },
  {
    id: '55555555-5555-4555-8555-555555555551',
    accountId: ACC_A,
    amount: '1000',
    recordedAt: '2026-08-10T09:00:00.000Z',
  },
].map((e) => ({ ...e, origin: 'manual', transferId: null, inflowId: null, note: null }));

const mountWith = (goals: object[], accounts: object[], balances = journal) =>
  mountAt(
    SavingsPage,
    '/goals',
    apiOf((p) => {
      if (p === '/goals') return json(goals);
      if (p === '/assets') return json([]);
      if (p === '/accounts') return json(accounts);
      if (p.startsWith('/accounts/') && p.includes('/balances')) return json(balances);
      return undefined;
    }),
    {},
    true,
  );

const settle = async () => {
  for (let i = 0; i < 4; i++) await flushPromises();
};

describe('GoalsSegment', () => {
  it('converts both amounts at the older rate, never duplicating the goal currency', async () => {
    const { wrapper } = await mountWith(
      [goalDto({ targetAmount: '11600' })],
      [acc(ACC_A, 'USD', { goalId: GOAL_ID, balance: '2900' })],
    );
    await settle();
    const converted = () => wrapper.find('[data-testid="goal-equivalent"]');
    expect(converted().text().replace(/\s/g, '')).toMatch(/≈.*2.*500,00.*из.*10.*000,00.*17.*сент/);
    expect(converted().text()).not.toContain('EUR');
    amountsSwitch(true);
    await settle();
    expect(converted().exists()).toBe(false);
    amountsSwitch(false);
    const { useDisplayCurrency } =
      await import('../src/modules/rates/application/use-display-currency');
    useDisplayCurrency().set('USD');
    await settle();
    expect(converted().exists()).toBe(false);
    useDisplayCurrency().set('EUR');
    wrapper.unmount();
  });

  it('answers first whether the goal is on time, then with how much of how much', async () => {
    const { wrapper } = await mountWith(
      [goalDto({ targetDate: '2028-12-15' })],
      [acc(ACC_A, 'USD', { goalId: GOAL_ID, balance: '3000' })],
    );
    await settle();

    const card = wrapper.get(`[data-testid="goal-card-${GOAL_ID}"]`);
    // 7 000 left at 2 000 over three months: 10.5 months, and 24 to go.
    expect(
      card.findAll('[data-testid="goal-verdict"] p').map((p) => p.text().replace(/\s/g, ' ')),
    ).toEqual(['Успеваете к сроку', 'Достаточно откладывать $ 292 в месяц. Сейчас выходит $ 667.']);
    expect(wrapper.get(`[data-testid="goal-of-${GOAL_ID}"]`).text().replace(/\s/g, ' ')).toBe(
      'Собрано $ 3 000,00 из $ 10 000,00',
    );
    expect(card.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('30');
    // The deadline to the day, the forecast to the month.
    expect(wrapper.get(`[data-testid="goal-deadline-${GOAL_ID}"]`).text()).toBe(
      'Срок 15 декабря 2028. С таким темпом соберёте около октября 2027.',
    );
    const text = card.text();
    const order = ['Успеваете', 'Собрано', 'Срок'].map((w) => text.indexOf(w));
    expect(order).toEqual([...order].sort((x, y) => x - y));
    wrapper.unmount();
  });

  it('puts the nearest deadline first and goals without one last', async () => {
    const ids = [1, 2, 3, 4].map((n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
    const { wrapper } = await mountWith(
      [
        goalDto({ id: ids[0], name: 'Без срока', sortOrder: 0 }),
        goalDto({ id: ids[1], name: 'Потом', targetDate: '2029-01-01', sortOrder: 1 }),
        goalDto({ id: ids[2], name: 'Скоро', targetDate: '2027-02-01', sortOrder: 3 }),
        goalDto({ id: ids[3], name: 'Тоже скоро', targetDate: '2027-02-01', sortOrder: 2 }),
      ],
      [],
    );
    await settle();
    expect(wrapper.findAll('h3').map((h) => h.text())).toEqual([
      'Тоже скоро',
      'Скоро',
      'Потом',
      'Без срока',
    ]);
    wrapper.unmount();
  });

  it('renders each goal as an item of the list, so a screen reader counts them', async () => {
    const { wrapper } = await mountWith(
      [goalDto()],
      [acc(ACC_A, 'USD', { goalId: GOAL_ID, balance: '3000' })],
    );
    await flushPromises();
    await flushPromises();

    const list = wrapper.get(`[data-testid="goal-card-${GOAL_ID}"]`).element.closest('ul');
    expect([...(list?.children ?? [])].map((el) => el.tagName)).toEqual(['LI']);
    wrapper.unmount();
  });

  it('says there is no pace yet instead of making one up', async () => {
    // Nobody wrote a balance down before today: an empty month is not a month of nothing saved.
    const { wrapper } = await mountWith(
      [goalDto({ targetDate: '2027-12-15' })],
      [acc(ACC_A, 'USD', { goalId: GOAL_ID, balance: '3000' })],
      [{ ...journal[0]!, recordedAt: '2026-12-10T09:00:00.000Z' }],
    );
    await settle();

    const text = wrapper.get('[data-testid="goal-verdict"]').text();
    expect(text).toContain('Пока рано судить');
    expect(text).toContain('два полных месяца');
    expect(text).not.toContain('Сейчас выходит');
    expect(wrapper.get(`[data-testid="goal-deadline-${GOAL_ID}"]`).text()).toBe(
      'Срок 15 декабря 2027',
    );
    wrapper.unmount();
  });

  it('does not count the month going on, which has not been paid into yet', async () => {
    const { wrapper } = await mountWith(
      [goalDto()],
      [acc(ACC_A, 'USD', { goalId: GOAL_ID, balance: '9000' })],
      [
        {
          ...journal[0]!,
          id: '55555555-5555-4555-8555-555555555553',
          amount: '9000',
          recordedAt: '2026-12-10T09:00:00.000Z',
        },
        ...journal,
      ],
    );
    await settle();
    expect(wrapper.get('[data-testid="goal-verdict"]').text()).toContain(
      'Сейчас выходит $\u00a0667 ',
    );
    wrapper.unmount();
  });

  it('says a reached goal is reached, with what is over it, and forecasts nothing', async () => {
    const { wrapper } = await mountWith(
      [goalDto({ achievedAt: '2026-09-01T00:00:00.000Z' })],
      [acc(ACC_A, 'USD', { goalId: GOAL_ID, balance: '12000' })],
    );
    await settle();

    const verdict = wrapper.get('[data-testid="goal-verdict"]');
    expect(verdict.text().replace(/\s/g, ' ')).toBe('Цель достигнута, сверху $ 2 000,00');
    expect(verdict.attributes('data-tone')).toBe('good');
    wrapper.unmount();
  });

  it('names an account it cannot price or that has no balance, and judges nothing', async () => {
    const { wrapper } = await mountWith(
      [goalDto({ targetDate: '2028-12-15' })],
      [
        acc(ACC_A, 'USD', { goalId: GOAL_ID, balance: '1000' }),
        acc(ACC_B, 'BTC', { goalId: GOAL_ID, balance: '1' }),
        acc(ACC_C, 'EUR', { goalId: GOAL_ID, balance: null, balanceRecordedAt: null }),
      ],
    );
    await settle();

    expect(wrapper.get('[data-testid="goal-left-out-noRate"]').text()).toBe(
      'Без счёта «Acc BTC»: для BTC нет курса',
    );
    expect(wrapper.get('[data-testid="goal-left-out-unwritten"]').text()).toBe(
      'Без счёта «Acc EUR»: остаток не указан',
    );
    expect(wrapper.get('[data-testid="goal-verdict"]').text()).toBe(
      'Не можем посчитать, успеваете ли',
    );
    expect(wrapper.get(`[data-testid="goal-of-${GOAL_ID}"]`).text().replace(/\s/g, ' ')).toBe(
      'Собрано $ 1 000,00 из $ 10 000,00',
    );
    wrapper.unmount();
  });

  it('shows no amount and no bar when none of the accounts can be counted', async () => {
    const { wrapper } = await mountWith(
      [goalDto()],
      [acc(ACC_B, 'BTC', { goalId: GOAL_ID, balance: '1' })],
    );
    await settle();
    expect(wrapper.find(`[data-testid="goal-of-${GOAL_ID}"]`).exists()).toBe(false);
    expect(wrapper.find('[role="progressbar"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says a late goal is late once, and not the month beside it', async () => {
    const { wrapper } = await mountWith(
      [goalDto({ targetDate: '2027-06-15' })],
      [acc(ACC_A, 'USD', { goalId: GOAL_ID, balance: '3000' })],
    );
    await settle();
    const card = wrapper.get(`[data-testid="goal-card-${GOAL_ID}"]`);
    expect(card.text().replace(/\s/g, ' ')).toContain('Опоздаете примерно на 5 месяцев');
    expect(card.text()).not.toContain('соберёте');
    expect(card.get(`[data-testid="goal-deadline-${GOAL_ID}"]`).text()).toBe('Срок 15 июня 2027');
    expect(card.text()).not.toContain('Осталось');
    wrapper.unmount();
  });

  describe('with a goal that is reached', () => {
    const DONE = '66666666-6666-4666-8666-666666666666';
    const LATER = '77777777-7777-4777-8777-777777777777';
    const three = (done: string) =>
      mountWith(
        [
          goalDto({ id: DONE, name: 'Ноутбук', targetAmount: '1800', targetDate: '2027-01-15' }),
          goalDto({ id: LATER, name: 'Без срока' }),
          goalDto({ targetDate: '2028-12-15' }),
        ],
        [
          acc(ACC_B, 'USD', { goalId: DONE, balance: done }),
          acc(ACC_A, 'USD', { goalId: GOAL_ID, balance: '3000' }),
        ],
      );
    const names = (w: { findAll: (s: string) => { text: () => string }[] }) =>
      w.findAll('h3').map((h) => h.text());

    it('keeps it under the ones still to save for, and in one line', async () => {
      const { wrapper } = await three('2100');
      await settle();
      expect(names(wrapper)).toEqual(['Машина', 'Без срока', 'Ноутбук']);
      const card = wrapper.get(`[data-testid="goal-card-${DONE}"]`);
      expect(card.findAll('p').map((p) => p.text().replace(/\s/g, ' '))).toEqual([
        'Цель достигнута, сверху $ 300,00',
      ]);
      expect(card.find('[role="progressbar"]').exists()).toBe(false);
      wrapper.unmount();
    });

    it('keeps the order of the dates and one kind of card while amounts are hidden', async () => {
      amountsSwitch(true);
      const seen: string[] = [];
      for (const balance of ['2100', '100']) {
        const { wrapper } = await three(balance);
        await settle();
        expect(names(wrapper)).toEqual(['Ноутбук', 'Машина', 'Без срока']);
        seen.push(screen());
        wrapper.unmount();
        document.body.innerHTML = '';
      }
      expect(seen[1]).toBe(seen[0]);
    });
  });

  it('counts no money in the archive, and says which account that is', async () => {
    const { wrapper } = await mountWith(
      [goalDto({ targetAmount: '3000' })],
      [
        acc(ACC_A, 'USD', { goalId: GOAL_ID, balance: '2600' }),
        acc(ACC_B, 'USD', {
          goalId: GOAL_ID,
          name: 'Старый',
          balance: '500',
          archivedAt: '2026-11-01T00:00:00.000Z',
        }),
      ],
    );
    await settle();
    expect(wrapper.get(`[data-testid="goal-of-${GOAL_ID}"]`).text().replace(/\s/g, ' ')).toBe(
      'Собрано $ 2 600,00 из $ 3 000,00',
    );
    expect(wrapper.get('[data-testid="goal-left-out-archived"]').text()).toBe(
      'Счёт «Старый» в архиве и в цель не входит',
    );
    wrapper.unmount();
  });

  it('leaves a deleted goal out of the list', async () => {
    const { wrapper } = await mountWith(
      [goalDto({ archivedAt: '2026-09-24T10:00:00.000Z' })],
      [acc(ACC_A, 'USD')],
    );
    await flushPromises();
    await flushPromises();

    expect(wrapper.find(`[data-testid="goal-card-${GOAL_ID}"]`).exists()).toBe(false);
    expect(wrapper.find('[data-testid="goals-empty"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('marks a goal with its emoji and colour, and an unmarked one with its first letter', async () => {
    const OTHER = '44444444-4444-4444-8444-444444444444';
    const { wrapper } = await mountWith(
      [goalDto({ icon: '🚗', color: 'teal' }), goalDto({ id: OTHER, name: 'отпуск' })],
      [],
    );
    await flushPromises();
    await flushPromises();

    const marked = wrapper.get(`[data-testid="goal-card-${GOAL_ID}"] [data-slot="mark-disc"]`);
    expect(marked.text()).toBe('🚗');
    expect(marked.attributes('data-color')).toBe('teal');
    const plain = wrapper.get(`[data-testid="goal-card-${OTHER}"] [data-slot="mark-disc"]`);
    expect(plain.text()).toBe('О');
    expect(plain.attributes('data-color')).toBeUndefined();
    wrapper.unmount();
  });
});

it('uses earlier journals for pace, ignores a younger lower claim and ignores a stale stamp', async () => {
  const goals = [
    goalDto({ id: ACC_B, name: 'First', targetAmount: '2000' }),
    goalDto({ sortOrder: 1, targetDate: '2028-12-15', achievedAt: '2026-03-01T00:00:00Z' }),
    goalDto({ id: ACC_C, name: 'Last', sortOrder: 2 }),
  ];
  const accounts = [
    acc(ACC_A, 'USD', { goalIds: [ACC_B, GOAL_ID], balance: '3000' }),
    acc(ACC_B, 'USD', { goalIds: [ACC_B], balance: '3000' }),
    acc(ACC_C, 'USD', { goalIds: [GOAL_ID, ACC_C], balance: '0' }),
  ];
  const { wrapper } = await mountAt(
    SavingsPage,
    '/goals',
    apiOf((path) => {
      if (path === '/goals') return json(goals);
      if (path === '/accounts') return json(accounts);
      if (path.includes('/balances'))
        return json(
          path.includes(ACC_C)
            ? journal.map((e) => ({ ...e, amount: '0', accountId: ACC_C }))
            : journal.map((e) => ({ ...e, accountId: path.includes(ACC_B) ? ACC_B : ACC_A })),
        );
      return undefined;
    }),
    {},
    true,
  );
  await settle();
  const card = wrapper.get('[data-testid="goal-card-' + GOAL_ID + '"]');
  expect(card.text()).not.toContain('была достигнута');
  expect(card.text().replace(/\s/g, ' ')).toContain('Сейчас выходит $ 1 000');
  wrapper.unmount();
});
it('promotes to the front, not the end', async () => {
  const goals = [goalDto(), goalDto({ id: ACC_B, name: 'Trip', sortOrder: 1 })];
  const { wrapper } = await mountAt(
    SavingsPage,
    '/goals',
    apiOf((path, init) => {
      if (path === '/goals') return json(goals);
      if (path === '/goals/' + ACC_B && init?.method === 'PATCH') {
        Object.assign(goals[1]!, JSON.parse(String(init.body)));
        return json(goals[1]);
      }
      return undefined;
    }),
    {},
    true,
  );
  await settle();
  const order = wrapper.get('[data-testid="goal-priority"]');
  await order.get('button').trigger('click');
  await settle();
  expect(goals[1]!.sortOrder).toBe(-1);
  expect(order.get('li').text()).toContain('Trip');
  wrapper.unmount();
});
