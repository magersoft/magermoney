import { describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import GoalPage from '../src/modules/goals/ui/GoalPage.vue';
import ru from '../src/locales/ru.json';
import { acc, apiOf, cur, json, mountAt } from './fixtures/income-mount.js';

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const GOAL_ID = '11111111-1111-4111-8111-111111111111';
const ACC_A = '22222222-2222-4222-8222-222222222222';
const ACC_B = '33333333-3333-4333-8333-333333333333';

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

const body = () => new DOMWrapper(document.body);

/**
 * `refuse` answers the goal's PATCH with a server error. Every write is
 * recorded, so a test can say both what was sent and what never was.
 */
const mountGoal = (accounts: object[], refuse = false) => {
  const writes: { method: string; path: string; body: unknown }[] = [];
  let goals = [goalDto()];
  const fetch = apiOf((p, init) => {
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      writes.push({ method, path: p, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (refuse) return json({ error: { code: 'internal', message: 'boom' } }, 500);
      goals = [goalDto({ archivedAt: '2026-09-24T10:00:00.000Z' })];
      return json(goals[0]);
    }
    if (p === '/me/currencies')
      return json([
        cur('USD'),
        cur('EUR'),
        { ...cur('BTC'), kind: 'crypto', scale: 8, rateSource: 'coingecko' },
      ]);
    if (p === '/goals') return json(goals);
    if (p === '/accounts') return json(accounts);
    return undefined;
  });
  return mountAt(GoalPage, `/goals/${GOAL_ID}`, fetch, {}, true).then((m) => ({ ...m, writes }));
};

const settle = async () => {
  for (let i = 0; i < 4; i++) await flushPromises();
};

it('shows linked wallet balances at their own scale', async () => {
  const { wrapper } = await mountGoal([
    acc(ACC_A, 'BTC', { goalId: GOAL_ID, balance: '0.00000001' }),
  ]);
  await settle();
  expect(wrapper.get('li [data-slot="amount-fraction"]').text()).toBe(',00000001');
  wrapper.unmount();
});

it('comes with its accounts, not a moment before them', async () => {
  let answer: () => void = () => undefined;
  const { wrapper } = await mountAt(
    GoalPage,
    `/goals/${GOAL_ID}`,
    apiOf((p) => {
      if (p === '/me/currencies') return json([cur('USD')]);
      if (p === '/goals') return json([goalDto({ version: '1' })]);
      if (p === '/accounts')
        return new Promise((resolve) => {
          answer = () => resolve(json([acc(ACC_A, 'USD', { goalId: GOAL_ID })]));
        });
      return undefined;
    }),
  );
  await settle();
  expect(wrapper.find('[data-slot="skeleton"]').exists()).toBe(true);
  expect(wrapper.find('[data-testid="goal-summary"]').exists()).toBe(false);
  expect(wrapper.find('[data-testid="goal-delete"]').exists()).toBe(false);
  answer();
  await settle();
  expect(wrapper.find('[data-testid="goal-funded"]').exists()).toBe(true);
  expect(wrapper.find('[data-testid="goal-delete"]').exists()).toBe(true);
  wrapper.unmount();
});

describe('deleting a goal', () => {
  it('is a button, and asks first, naming how many accounts it lets go', async () => {
    const { wrapper, writes } = await mountGoal([
      acc(ACC_A, 'USD', { goalId: GOAL_ID }),
      acc(ACC_B, 'EUR', { goalId: GOAL_ID }),
    ]);
    await settle();

    const open = wrapper.get('[data-testid="goal-delete"]');
    expect(open.element.tagName).toBe('BUTTON');
    expect(open.text()).toBe('Удалить цель');
    await open.trigger('click');
    await flushPromises();

    const dialog = body().get('[role="alertdialog"]');
    expect(dialog.text()).toContain('Удалить «Машина»?');
    expect(dialog.text()).toContain('2 счёта');
    expect(writes).toEqual([]);
    wrapper.unmount();
  });

  it('says the goal holds no accounts when it holds none', async () => {
    const { wrapper } = await mountGoal([acc(ACC_A, 'USD')]);
    await settle();
    await wrapper.get('[data-testid="goal-delete"]').trigger('click');
    await flushPromises();
    expect(body().get('[role="alertdialog"]').text()).toContain('Счетов у цели нет');
    wrapper.unmount();
  });

  it('sends nothing when the confirmation is cancelled', async () => {
    const { wrapper, writes, router } = await mountGoal([acc(ACC_A, 'USD', { goalId: GOAL_ID })]);
    await settle();
    await wrapper.get('[data-testid="goal-delete"]').trigger('click');
    await flushPromises();
    await body().get('[data-testid="goal-delete-cancel"]').trigger('click');
    await settle();

    expect(writes).toEqual([]);
    expect(router.currentRoute.value.fullPath).toBe(`/goals/${GOAL_ID}`);
    expect(body().find('[role="alertdialog"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('archives rather than deletes, and goes back to the savings list', async () => {
    const { wrapper, writes, router } = await mountGoal([acc(ACC_A, 'USD', { goalId: GOAL_ID })]);
    await settle();
    await wrapper.get('[data-testid="goal-delete"]').trigger('click');
    await flushPromises();
    await body().get('[data-testid="goal-delete-confirm"]').trigger('click');
    await settle();

    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ method: 'PATCH', path: `/goals/${GOAL_ID}` });
    expect(writes[0]?.body).toHaveProperty('archivedAt');
    expect(writes.some((w) => w.method === 'DELETE')).toBe(false);
    expect(router.currentRoute.value.fullPath).toBe('/goals');
    wrapper.unmount();
  });

  /** The server refuses until it is told of every account the goal has. `read` is whether the list comes again. */
  const meanwhile = async ({ read = true, loaded = true, late = false } = {}) => {
    toast.error.mockClear();
    const told: unknown[] = [];
    let elsewhere = !loaded;
    let goal = goalDto({ version: '1' });
    const reads = apiOf((p) => {
      if (p === '/me/currencies') return json([cur('USD')]);
      if (p === '/goals') return json([goal]);
      if (p !== '/accounts') return undefined;
      if (elsewhere && (!read || (late && told.length === 0)))
        return json({ code: 'INTERNAL', message: '' }, 500);
      return json([acc(ACC_A, 'USD', { goalId: elsewhere ? GOAL_ID : null })]);
    });
    const { wrapper, router } = await mountAt(
      GoalPage,
      `/goals/${GOAL_ID}`,
      async (p, init) => {
        if ((init?.method ?? 'GET') === 'GET') return reads(p, init);
        const { releases } = JSON.parse(String(init?.body)) as { releases: string[] };
        told.push(releases);
        if (!releases.includes(ACC_A))
          return json({ code: 'record_changed', message: '', current: goal }, 409);
        goal = goalDto({ version: '2', archivedAt: '2026-09-24T10:00:00.000Z' });
        return json(goal);
      },
      {},
      true,
    );
    await settle();
    const confirm = async () => {
      await body().get('[data-testid="goal-delete-confirm"]').trigger('click');
      for (let i = 0; i < 3; i++) await settle();
    };
    await wrapper.get('[data-testid="goal-delete"]').trigger('click');
    await flushPromises();
    const asked = body().get('[role="alertdialog"]').text();
    expect(asked.includes('Счетов у цели нет')).toBe(loaded);
    elsewhere = true;
    await confirm();
    return { wrapper, router, told, confirm, asked };
  };

  describe('to which an account was linked on another device', () => {
    it('is asked about again, now with the account in the question', async () => {
      const { wrapper, router, told, confirm } = await meanwhile();
      expect(told).toEqual([[]]);
      const again = body().get('[role="alertdialog"]');
      expect(again.find('[data-testid="delete-changed"]').exists()).toBe(true);
      expect(again.text()).toContain('1 счёт отвяжется от цели');
      expect(router.currentRoute.value.fullPath).toBe(`/goals/${GOAL_ID}`);
      expect(toast.error).not.toHaveBeenCalled();

      await confirm();
      expect(told).toEqual([[], [ACC_A]]);
      expect(router.currentRoute.value.fullPath).toBe('/goals');
      wrapper.unmount();
    });

    it('is not asked about in the old words when the accounts could not be read', async () => {
      const { wrapper, told } = await meanwhile({ read: false });
      expect(told).toEqual([[]]);
      expect(body().find('[role="alertdialog"]').exists()).toBe(false);
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error.mock.calls[0]![0]()).toBe(ru.goals.deleteAccountsUnseen);
      wrapper.unmount();
    });
  });

  describe('whose accounts have not loaded', () => {
    it('says that they are not known, and why the goal has stayed', async () => {
      const { wrapper, told, asked } = await meanwhile({ read: false, loaded: false });
      expect(asked).toContain(ru.goals.deleteAccountsUnknown);
      expect(told).toEqual([[]]);
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error.mock.calls[0]![0]()).toBe(ru.goals.deleteAccountsUnseen);
      expect(wrapper.find('[data-testid="goal-summary"]').exists()).toBe(true);
      wrapper.unmount();
    });

    it('is asked about again once they have come with the refusal', async () => {
      const { wrapper, told, asked, confirm } = await meanwhile({ loaded: false, late: true });
      expect(asked).toContain(ru.goals.deleteAccountsUnknown);
      const again = body().get('[role="alertdialog"]');
      expect(again.text()).toContain('1 счёт отвяжется от цели');
      /* Nobody has changed the goal: the account was there, and only not known of. */
      expect(again.find('[data-testid="delete-changed"]').exists()).toBe(false);
      await confirm();
      expect(told).toEqual([[], [ACC_A]]);
      wrapper.unmount();
    });
  });

  it('stays put and says so when the server refuses', async () => {
    toast.error.mockClear();
    const { wrapper, router } = await mountGoal([acc(ACC_A, 'USD', { goalId: GOAL_ID })], true);
    await settle();
    await wrapper.get('[data-testid="goal-delete"]').trigger('click');
    await flushPromises();
    await body().get('[data-testid="goal-delete-confirm"]').trigger('click');
    await settle();

    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.fullPath).toBe(`/goals/${GOAL_ID}`);
    expect(wrapper.find('[data-testid="goal-summary"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('no longer offers the old archive wording', async () => {
    const { wrapper } = await mountGoal([]);
    await settle();
    expect(wrapper.text()).not.toContain('архив');
    expect(wrapper.find('[data-testid="goal-archive"]').exists()).toBe(false);
    wrapper.unmount();
  });

  /* Named once, in one place: in the bar if it fits there, on the page if it does not. */
  it.each([
    ['Everyday', 'Everyday', true],
    ['Savings for travel and repairs', ru.goals.detailTitle, false],
  ])('writes «%s» whole, in the bar or on the page', async (name, inBar, hidden) => {
    const { wrapper } = await mountAt(
      GoalPage,
      `/goals/${GOAL_ID}`,
      apiOf((p) => (p === '/goals' ? json([goalDto({ name })]) : undefined)),
      {},
      true,
    );
    await flushPromises();
    await flushPromises();
    expect(wrapper.get('[data-testid="page-title"]').text()).toBe(inBar);
    const heading = wrapper.get('main h1');
    expect(heading.text()).toBe(name);
    expect(heading.classes().includes('sr-only')).toBe(hidden);
    wrapper.unmount();
  });
});
