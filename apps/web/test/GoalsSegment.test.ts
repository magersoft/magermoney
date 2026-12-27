import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import SavingsPage from '../src/modules/savings/ui/SavingsPage.vue';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';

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
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TODAY);
});
afterEach(() => vi.useRealTimers());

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
    ).toEqual([
      'Успеваете к сроку',
      'Достаточно откладывать $ 291,67 в месяц. Сейчас выходит $ 666,67.',
    ]);
    expect(wrapper.get(`[data-testid="goal-of-${GOAL_ID}"]`).text().replace(/\s/g, ' ')).toBe(
      'Собрано $ 3 000,00 из $ 10 000,00',
    );
    expect(card.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('30');
    expect(wrapper.get(`[data-testid="goal-left-${GOAL_ID}"]`).text().replace(/\s/g, ' ')).toBe(
      'Осталось $ 7 000,00',
    );
    // The deadline to the day, the forecast to the month.
    expect(wrapper.get(`[data-testid="goal-deadline-${GOAL_ID}"]`).text()).toBe(
      'Срок 15 декабря 2028. С таким темпом соберёте около октября 2027.',
    );
    const text = card.text();
    const order = ['Успеваете', 'Собрано', 'Осталось', 'Срок'].map((w) => text.indexOf(w));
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
      'Сейчас выходит $\u00a0666,67',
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
    expect(wrapper.find(`[data-testid="goal-left-${GOAL_ID}"]`).exists()).toBe(false);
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
    expect(wrapper.find(`[data-testid="goal-left-${GOAL_ID}"]`).exists()).toBe(false);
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
