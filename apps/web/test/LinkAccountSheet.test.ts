import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { QueryClient, onlineManager } from '@tanstack/vue-query';
import ru from '../src/locales/ru.json';
import { defaultQueryOptions } from '../src/app/query.js';
import { waitedLong } from '../src/shared/api/use-write-wait.js';
import GoalPage from '../src/modules/goals/ui/GoalPage.vue';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';

const { toast } = vi.hoisted(() => {
  const fn = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { toast: fn };
});
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const GOAL_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_GOAL = '99999999-9999-4999-8999-999999999999';
const ACC_A = '22222222-2222-4222-8222-222222222222';
const ACC_B = '33333333-3333-4333-8333-333333333333';

const goalDto = (id: string, name: string, over: object = {}) => ({
  id,
  name,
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

const mountGoal = (accounts: object[], goals = [goalDto(GOAL_ID, 'Машина')]) => {
  const patched: { path: string; body: unknown }[] = [];
  const fetch = apiOf((p, init) => {
    if (p === '/goals') return json(goals);
    if (p === '/accounts') return json(accounts);
    if (p.startsWith('/accounts/') && init?.method === 'PATCH') {
      patched.push({ path: p, body: JSON.parse(String(init.body)) });
      return json(acc(ACC_A, 'USD', { goalId: null }));
    }
    return undefined;
  });
  return mountAt(GoalPage, `/goals/${GOAL_ID}`, fetch, {}, true).then((m) => ({ ...m, patched }));
};

describe('linking accounts from the goal screen', () => {
  it('offers a free account and marks one another goal already holds', async () => {
    const { wrapper } = await mountGoal(
      [
        acc(ACC_A, 'USD', { goalId: null, name: 'Свободный' }),
        acc(ACC_B, 'USD', { goalId: OTHER_GOAL, name: 'Занятый' }),
      ],
      [goalDto(GOAL_ID, 'Машина'), goalDto(OTHER_GOAL, 'Велосипед')],
    );
    await flushPromises();
    await flushPromises();

    await wrapper.get('[data-testid="goal-link-open"]').trigger('click');
    await flushPromises();

    /* The sheet is teleported to the body, so it is not inside the wrapper. */
    const free = document.querySelector(`[data-testid="link-account-${ACC_A}"]`)!;
    const taken = document.querySelector(`[data-testid="link-account-${ACC_B}"]`)!;
    expect(free.hasAttribute('disabled')).toBe(false);
    expect(taken.hasAttribute('disabled')).toBe(false);
    expect(taken.textContent).toContain('Машина');
    expect(taken.textContent).toContain('Велосипед');
    wrapper.unmount();
  });

  it('previews each goal total once, including money on its other accounts', async () => {
    const { wrapper } = await mountGoal(
      [
        acc(ACC_A, 'USD', { balance: '3000', goalId: OTHER_GOAL }),
        acc(ACC_B, 'USD', { balance: '500', goalId: GOAL_ID }),
      ],
      [
        goalDto(OTHER_GOAL, 'Резерв', { targetAmount: '1200' }),
        goalDto(GOAL_ID, 'Поездка', { sortOrder: 1 }),
      ],
    );
    await flushPromises();
    await flushPromises();
    await wrapper.get('[data-testid="goal-link-open"]').trigger('click');
    await flushPromises();
    const lines = document.querySelectorAll(
      '[data-testid="link-account-' + ACC_A + '"] [data-testid="goal-link-preview"]',
    );
    const texts = [...lines].map((row) => row.textContent?.replace(/\s/g, ' ').trim());
    wrapper.unmount();
    expect(texts).toEqual([
      'Резерв: было $ 3 000,00, станет $ 1 200,00',
      'Поездка: было $ 500,00, станет $ 2 300,00',
    ]);
  });

  it('says that nothing is saved when the account was linked elsewhere meanwhile, and shows where to', async () => {
    let account: object = acc(ACC_A, 'USD', { goalId: null, name: 'Свободный', version: '1' });
    const sent: (string | null)[] = [];
    const { wrapper } = await mountAt(
      GoalPage,
      `/goals/${GOAL_ID}`,
      apiOf((p, init) => {
        if (p === '/goals')
          return json([goalDto(GOAL_ID, 'Машина'), goalDto(OTHER_GOAL, 'Велосипед')]);
        if (p === '/accounts') return json([account]);
        if (init?.method !== 'PATCH') return undefined;
        sent.push(new Headers(init.headers).get('record-version'));
        account = { ...account, goalId: OTHER_GOAL, version: '2' };
        return json({ code: 'record_changed', message: '', current: account }, 409);
      }),
      {},
      true,
    );
    await flushPromises();
    await wrapper.get('[data-testid="goal-link-open"]').trigger('click');
    await flushPromises();
    document.querySelector<HTMLElement>(`[data-testid="link-account-${ACC_A}"]`)!.click();
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());
    await flushPromises();
    expect((toast.error.mock.calls.at(-1)![0] as () => string)()).toBe(ru.errors.recordChanged);
    expect(sent).toEqual(['1']);
    const row = document.querySelector(`[data-testid="link-account-${ACC_A}"]`)!;
    expect(row.textContent).toContain('Велосипед');
    wrapper.unmount();
  });

  it.each([
    ['nothing was read', undefined],
    ['the saved list was empty', []],
  ])('does not say there are no accounts when they failed to load and %s', async (_what, saved) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    if (saved) client.setQueryData(['accounts'], saved);
    let broken = true;
    const { wrapper } = await mountAt(
      GoalPage,
      `/goals/${GOAL_ID}`,
      apiOf((p) => {
        if (p === '/goals') return json([goalDto(GOAL_ID, 'Машина')]);
        if (p !== '/accounts') return undefined;
        return broken
          ? json({ code: 'internal' }, 500)
          : json([acc(ACC_A, 'USD', { name: 'Свободный' })]);
      }),
      {},
      true,
      client,
    );
    const settle = async () => {
      for (let i = 0; i < 6; i++) await flushPromises();
    };
    await settle();
    await wrapper.get('[data-testid="goal-link-open"]').trigger('click');
    await settle();
    const sheet = () => document.querySelector('[data-testid="link-account-sheet"]')!;
    expect(sheet().textContent).not.toContain(ru.goals.noAccountsAtAll);
    expect(sheet().textContent).toContain(ru.accounts.balance.accountsProblem);
    broken = false;
    sheet().querySelector<HTMLElement>('[data-testid="route-reload"]')!.click();
    await settle();
    expect(sheet().textContent).toContain('Свободный');
    expect(sheet().textContent).not.toContain(ru.accounts.balance.accountsProblem);
    wrapper.unmount();
  });

  it('names the reason when every account is already taken', async () => {
    const { wrapper } = await mountGoal(
      [acc(ACC_B, 'USD', { goalId: OTHER_GOAL, name: 'Занятый' })],
      [goalDto(GOAL_ID, 'Машина'), goalDto(OTHER_GOAL, 'Велосипед')],
    );
    await flushPromises();
    await flushPromises();

    await wrapper.get('[data-testid="goal-link-open"]').trigger('click');
    await flushPromises();

    expect(document.querySelector('[data-testid="link-none-free"]')?.textContent).toContain(
      'привязаны к другим',
    );
    expect(document.querySelector('[data-testid="link-no-accounts"]')).toBeNull();
    wrapper.unmount();
  });

  it('is told of as a long wait while an account is being linked', async () => {
    const fetch = apiOf((p, init) => {
      if (init?.method === 'PATCH') return new Promise<Response>(() => undefined);
      if (p === '/goals') return json([goalDto(GOAL_ID, 'Машина')]);
      return p === '/accounts' ? json([acc(ACC_A, 'USD', { goalId: null })]) : undefined;
    });
    const { wrapper } = await mountAt(GoalPage, `/goals/${GOAL_ID}`, fetch, {}, true);
    await flushPromises();
    await wrapper.get('[data-testid="goal-link-open"]').trigger('click');
    await flushPromises();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    document.querySelector<HTMLElement>(`[data-testid="link-account-${ACC_A}"]`)!.click();
    vi.advanceTimersByTime(13_000);
    expect(waitedLong.value).toBe(true);
    vi.useRealTimers();
    wrapper.unmount();
  });

  it('releases a linked account by sending goalId: null', async () => {
    const { wrapper, patched } = await mountGoal([
      acc(ACC_A, 'USD', { goalId: GOAL_ID, name: 'Привязанный' }),
    ]);
    await flushPromises();
    await flushPromises();

    await wrapper.get(`[data-testid="goal-release-${ACC_A}"]`).trigger('click');
    await flushPromises();

    expect(patched).toHaveLength(1);
    expect(patched[0]!.path).toBe(`/accounts/${ACC_A}`);
    expect(patched[0]!.body).toEqual({ goalId: null });
    wrapper.unmount();
  });

  describe('with no connection', () => {
    afterEach(() => onlineManager.setOnline(true));

    /** The goal screen on the app's own client, with every write finding no network. */
    const mountOffline = (accounts: object[]) => {
      const fetch = apiOf((p, init) => {
        if (init?.method === 'PATCH') throw new TypeError('Failed to fetch');
        if (p === '/goals') return json([goalDto(GOAL_ID, 'Машина')]);
        if (p === '/accounts') return json(accounts);
        return undefined;
      });
      const client = new QueryClient({
        defaultOptions: { ...defaultQueryOptions, queries: { retry: false } },
      });
      return mountAt(GoalPage, `/goals/${GOAL_ID}`, fetch, {}, true, client);
    };

    /* Linking an account is an account edit: kept on the device, and the sheet says so. */
    it('says a link is kept on the device', async () => {
      const { wrapper } = await mountOffline([
        acc(ACC_A, 'USD', { goalId: null, name: 'Свободный' }),
      ]);
      await flushPromises();
      await flushPromises();
      onlineManager.setOnline(false);

      await wrapper.get('[data-testid="goal-link-open"]').trigger('click');
      await flushPromises();
      document.querySelector<HTMLElement>(`[data-testid="link-account-${ACC_A}"]`)!.click();

      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(ru.offline.saved), {
        timeout: 3000,
      });
      expect(toast.error).not.toHaveBeenCalled();
      wrapper.unmount();
    }, 10000);

    it('says a release is kept on the device', async () => {
      toast.mockClear();
      const { wrapper } = await mountOffline([
        acc(ACC_A, 'USD', { goalId: GOAL_ID, name: 'Привязанный' }),
      ]);
      await flushPromises();
      await flushPromises();
      onlineManager.setOnline(false);

      await wrapper.get(`[data-testid="goal-release-${ACC_A}"]`).trigger('click');

      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(ru.offline.saved), {
        timeout: 3000,
      });
      wrapper.unmount();
    }, 10000);
  });
});
