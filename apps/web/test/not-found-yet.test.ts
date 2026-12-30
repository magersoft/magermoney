import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, type VueWrapper } from '@vue/test-utils';
import { onlineManager, QueryClient, type QueryKey } from '@tanstack/vue-query';
import type { Component } from 'vue';
import AccountsScreen from '../src/modules/accounts/ui/AccountsScreen.vue';
import AssetPage from '../src/modules/assets/ui/AssetPage.vue';
import GoalPage from '../src/modules/goals/ui/GoalPage.vue';
import IncomeSourcePage from '../src/modules/income/ui/IncomeSourcePage.vue';
import MonthResultPage from '../src/modules/savings/ui/MonthResultPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import ru from '../src/locales/ru.json';
import { apiOf, json, mountAt } from './fixtures/income-mount.js';

/*
 * A record is written, and its list could not be read since. The person comes to its screen:
 * it may not say that there is no such record.
 */
const id = '11111111-1111-4111-8111-111111111111';
const SCREENS: [string, Component, string, string, QueryKey, string][] = [
  ['goal', GoalPage, `/goals/${id}`, '/goals', ['goals'], ru.goals.form.missing],
  ['asset', AssetPage, `/assets/${id}`, '/assets', ['assets'], ru.assets.form.missing],
  [
    'account',
    AccountsScreen,
    `/accounts/${id}`,
    '/accounts',
    ['accounts'],
    ru.readState.accountNotFound,
  ],
  [
    'income source',
    IncomeSourcePage,
    `/plan/income/${id}`,
    '/income-sources',
    ['income-sources'],
    ru.income.source.notFound,
  ],
  ['month', MonthResultPage, '/results/2026-08', '/snapshots', ['snapshots'], ru.results.missing],
];

let wrapper: VueWrapper;
afterEach(() => {
  wrapper.unmount();
  onlineManager.setOnline(true);
  resetDisplayCurrency();
  vi.unstubAllGlobals();
});

describe('the screen of a record that its list lacks', () => {
  it.each(SCREENS)('waits for a list that is newer than the write: %s', async (...screen) => {
    const [, page, at, path, key, words] = screen;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let answer: () => Response | Promise<Response> = () => json([]);
    const fetch = apiOf((to) => (to === path ? answer() : undefined));
    ({ wrapper } = (await mountAt(page, at, fetch, {}, true, qc)) as never);
    await flushPromises();
    /* The list has answered, and there is no such record: a stale link. */
    expect(wrapper.text()).toContain(words);

    let fail!: () => void;
    answer = () =>
      new Promise((done) => (fail = () => done(json({ code: 'internal', message: 'no' }, 500))));
    void qc.invalidateQueries({ queryKey: key, exact: true });
    await flushPromises();
    expect(wrapper.text()).not.toContain(words);
    fail();
    await flushPromises();
    expect(wrapper.text()).not.toContain(words);

    answer = () => json([]);
    const again = wrapper.findAll('button').filter((b) => b.text().includes(ru.readState.retry));
    expect(again.length).toBeGreaterThan(0);
    await again[0]!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain(words);
  });

  /** The list was read a while ago, and is asked for again as the screen opens. */
  async function overOld([, page, at, path, key]: (typeof SCREENS)[number]) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 1 } } });
    qc.setQueryData(key, [], { updatedAt: Date.now() - 120_000 });
    const reads: ((answer: Response) => void)[] = [];
    const fetch = apiOf((to) =>
      to === path ? new Promise<Response>((done) => reads.push(done)) : undefined,
    );
    ({ wrapper } = (await mountAt(page, at, fetch, {}, true, qc)) as never);
    await flushPromises();
    const answer = async (response: Response) => {
      expect(reads.length).toBeGreaterThan(0);
      for (const done of reads.splice(0)) done(response.clone());
      await flushPromises();
    };
    return { qc, reads, answer };
  }

  it.each(SCREENS)('waits for an old list to be read again: %s', async (...screen) => {
    const [, , , , key, words] = screen;
    const { qc, reads, answer } = await overOld(screen);
    expect(reads.length).toBeGreaterThan(0);
    expect(wrapper.text()).not.toContain(words);

    await answer(json([]));
    expect(wrapper.text()).toContain(words);
    /* It has been read since the screen was opened: reading it once more takes nothing back. */
    await new Promise((later) => setTimeout(later, 5));
    void qc.refetchQueries({ queryKey: key, exact: true });
    await flushPromises();
    expect(reads.length).toBeGreaterThan(0);
    expect(wrapper.text()).toContain(words);
  });

  it.each(SCREENS)('says that an old list could not be read again: %s', async (...screen) => {
    const { answer } = await overOld(screen);
    await answer(json({ code: 'internal', message: 'no' }, 500));
    expect(wrapper.text()).not.toContain(screen[5]);
    expect(wrapper.text()).toContain(ru.readState.retry);
  });

  it.each(SCREENS)(
    'says that there is no connection to read an old list: %s',
    async (...screen) => {
      onlineManager.setOnline(false);
      await overOld(screen);
      expect(wrapper.text()).not.toContain(screen[5]);
    },
  );
});
