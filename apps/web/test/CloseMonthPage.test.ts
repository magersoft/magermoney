/**
 * Closing a month in two steps (spec §Close, plan Task 17): the balances,
 * then the result with the comment. Mounted inside `AppShell`, because the
 * screen's name and its one action live in the top bar.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import { QueryClient, onlineManager } from '@tanstack/vue-query';
import { IDEMPOTENCY_KEY_HEADER } from '@magermoney/contracts';
import './fixtures/change-question.js';
import { defaultQueryOptions } from '../src/app/query.js';
import { lateAnswers } from '../src/shared/api/late-answers.js';
import { claimJustClosed } from '../src/modules/savings/application/just-closed.js';
import CloseMonthPage from '../src/modules/savings/ui/CloseMonthPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import ru from '../src/locales/ru.json';
import { cur, json, mountAt, profile } from './fixtures/income-mount.js';
import {
  ACC_EUR,
  ACC_OLD,
  ACC_USD,
  NOVEMBER_ID,
  OCTOBER_ID,
  accountsNow,
  budget,
  closeApi,
  euroPerson,
  expense,
  inflow,
  listOf,
  novemberClosed,
  octoberClosed,
  septemberLegacy,
  type CloseData,
} from './fixtures/snapshots.js';
import { spendDto } from './fixtures/spends.js';

const november = {
  snapshots: [septemberLegacy, octoberClosed],
  budgets: [budget],
  expenses: [expense],
  inflows: [inflow('f2222222-2222-4222-8222-222222222222', '2026-12-05', '3000')],
} satisfies CloseData;

const body = () => new DOMWrapper(document.body);
/** Digits only: the amount lockup spaces thousands with a narrow no-break space. */
const digits = (text: string) => text.replace(/[^\d.,+−-]/g, '');

async function open(
  at: string,
  data: CloseData,
  routes?: Parameters<typeof closeApi>[1],
  client?: QueryClient,
) {
  const api = closeApi(data, routes);
  const mounted = await mountAt(CloseMonthPage, at, api.fetch, {}, true, client);
  await flushPromises();
  return { ...mounted, api };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T09:00:00.000Z'));
  resetDisplayCurrency();
});
afterEach(() => {
  vi.useRealTimers();
  lateAnswers.value = [];
  onlineManager.setOnline(true);
  document.body.innerHTML = '';
});

describe('CloseMonthPage — the balances', () => {
  it('offers an account on a direct link when all accounts were archived', async () => {
    const { wrapper } = await open('/close?step=result', {
      snapshots: [],
      accounts: accountsNow.filter((a) => a.archivedAt),
    });
    expect(wrapper.find('[data-testid="close-submit"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Все счета в архиве');
    expect(wrapper.get('main a[href="/accounts/new"]').text()).toBe('Добавить счёт');
    wrapper.unmount();
  });

  it('names the month in the top bar and says what happens to it in its own heading', async () => {
    const { wrapper } = await open('/close', november);
    // A phone's bar has room for about ten letters: the month, not the sentence.
    expect(wrapper.get('[data-testid="page-title"]').text()).toBe('Ноябрь');
    expect(wrapper.get('h1').text()).toBe('Закрыть ноябрь');
    expect(wrapper.get('h1').classes()).toEqual(
      expect.arrayContaining(['sr-only', 'md:not-sr-only']),
    );
    // Two steps, the first one current.
    const steps = wrapper.get('[data-testid="close-steps"]');
    expect(steps.get('[aria-current="step"]').text()).toContain('Остатки');
    wrapper.unmount();
  });

  it('lists the active accounts, the one updated longest ago first, with how long ago that was', async () => {
    const { wrapper } = await open('/close', november);
    const rows = wrapper.findAll('[data-testid^="close-account-"]');
    expect(rows.map((r) => r.attributes('data-testid'))).toEqual([
      `close-account-${ACC_EUR}`,
      `close-account-${ACC_USD}`,
    ]);
    expect(wrapper.find(`[data-testid="close-account-${ACC_OLD}"]`).exists()).toBe(false);
    expect(rows[0]!.text()).toContain('Euro savings');
    expect(rows[0]!.text()).toContain('43 дня назад');
    expect(rows[1]!.text()).toContain('5 дней назад');
    // Not touched since October was closed on 11 November: said in words, not only in colour.
    expect(rows[0]!.text()).toContain('до прошлого закрытия');
    expect(rows[1]!.text()).not.toContain('до прошлого закрытия');
    wrapper.unmount();
  });

  /* A balance nobody has touched for weeks must not look like yesterday's before it is frozen. */
  it('marks the balances nobody has looked at for long, and the ones checked this week', async () => {
    const { wrapper } = await open('/close', november);
    const row = (id: string) => wrapper.get(`[data-testid="close-account-${id}"]`);
    expect(row(ACC_EUR).attributes('data-freshness')).toBe('old');
    expect(row(ACC_USD).attributes('data-freshness')).toBe('checked');
    expect(wrapper.get('[data-testid="close-old-count"]').text()).toBe(
      '1 остаток давно не обновляли. Месяц закроется с этой суммой.',
    );
    wrapper.unmount();
  });

  it('sets the day of a balance against the last close where the person is, not in Greenwich', async () => {
    const zone = process.env.TZ;
    process.env.TZ = 'Asia/Tokyo';
    try {
      /* October was closed on the 11th, and this was the morning of the 11th there. */
      const morning = accountsNow.map((a) =>
        a.id === ACC_EUR ? { ...a, balanceRecordedAt: '2026-11-10T16:00:00.000Z' } : a,
      );
      const { wrapper } = await open('/close', november, (path) =>
        path === '/accounts' ? json(morning) : undefined,
      );
      const row = wrapper.get(`[data-testid="close-account-${ACC_EUR}"]`);
      expect(row.text()).toContain('34 дня назад');
      expect(row.text()).not.toContain('до прошлого закрытия');
      wrapper.unmount();
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  /* One rule with the line on Home: a transfer moves the balance, and nobody has looked at it then. */
  it('does not take a transfer for an update of the balance', async () => {
    const moved = accountsNow.map((a) =>
      a.id === ACC_USD
        ? { ...a, balanceDeclaredAt: '2026-10-15T09:00:00.000Z' }
        : { ...a, balanceDeclaredAt: a.balanceRecordedAt },
    );
    const { wrapper } = await open('/close', november, (path) =>
      path === '/accounts' ? json(moved) : undefined,
    );
    const row = wrapper.get(`[data-testid="close-account-${ACC_USD}"]`);
    expect(row.attributes('data-freshness')).toBe('old');
    expect(row.text()).toContain('61 день назад');
    wrapper.unmount();
  });

  it('exposes the action, account, age and exact balance in each button name', async () => {
    const { wrapper } = await open('/close', november);
    const rows = wrapper.findAll('[data-testid^="close-account-"]');
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      // The name comes from the children, including the lockup's spoken text.
      expect(row.attributes('aria-label')).toBeUndefined();
      expect(row.attributes('aria-labelledby')).toBeUndefined();
      const spoken = row.element.cloneNode(true) as HTMLElement;
      spoken.querySelectorAll('[aria-hidden="true"]').forEach((el) => el.remove());
      const name = spoken.textContent?.replace(/\s/g, ' ');
      expect(name).toContain('Обновить остаток');
      if (row.attributes('data-testid') === `close-account-${ACC_EUR}`) {
        expect(name).toContain('Euro savings');
        expect(name).toContain('43 дня назад');
        expect(name).toContain('1 100,00 €');
      } else {
        expect(name).toContain('Main');
        expect(name).toContain('5 дней назад');
        expect(name).toContain('10 000,00 $');
      }
    }
    wrapper.unmount();
  });

  it('shows the full wallet fraction when checking balances', async () => {
    const wallet = { ...accountsNow[0], currency: 'BTC', balance: '0.18450001' };
    const { wrapper } = await open('/close', { ...november, accounts: [wallet] }, (path) =>
      path === '/me/currencies'
        ? json([cur('USD'), { ...cur('BTC'), kind: 'crypto', scale: 8, rateSource: 'coingecko' }])
        : undefined,
    );
    const row = wrapper.get(`[data-testid="close-account-${ACC_USD}"]`);
    expect(row.get('[data-slot="amount-fraction"]').text()).toBe(',18450001');
    expect(row.get('.sr-only').text()).toContain('0,18450001');
    wrapper.unmount();
  });

  it('records a balance from the list, and the row shows the new amount', async () => {
    let euro = '1100';
    const { wrapper, api } = await open('/close', november, (path, init) => {
      if (path === `/accounts/${ACC_EUR}/balances` && init?.method === 'POST') {
        euro = '1200';
        return json(
          {
            id: '99999999-9999-4999-8999-999999999999',
            accountId: ACC_EUR,
            amount: '1200',
            recordedAt: '2026-12-15T09:00:00.000Z',
            origin: 'manual',
            transferId: null,
            inflowId: null,
            note: null,
          },
          201,
        );
      }
      if (path === '/accounts')
        return json(accountsNow.map((a) => (a.id === ACC_EUR ? { ...a, balance: euro } : a)));
      return undefined;
    });
    await wrapper.get(`[data-testid="close-account-${ACC_EUR}"]`).trigger('click');
    await flushPromises();
    await body().get('[data-slot="quick-action-amount"] input').setValue('1200');
    await body().get('[data-slot="quick-action-confirm"]').trigger('click');
    await flushPromises();

    expect(
      api.calls.some((c) => c.method === 'POST' && c.path === `/accounts/${ACC_EUR}/balances`),
    ).toBe(true);
    expect(digits(wrapper.get(`[data-testid="close-account-${ACC_EUR}"]`).text())).toContain(
      '1200',
    );
    wrapper.unmount();
  });

  it('still records a balance with no connection: the write waits on the device', async () => {
    const client = new QueryClient({ defaultOptions: defaultQueryOptions });
    const { wrapper } = await open(
      '/close',
      november,
      (path, init) => {
        if (init?.method === 'POST') throw new TypeError('Failed to fetch');
        return undefined;
      },
      client,
    );
    onlineManager.setOnline(false);
    await wrapper.get(`[data-testid="close-account-${ACC_EUR}"]`).trigger('click');
    await flushPromises();
    await body().get('[data-slot="quick-action-amount"] input').setValue('1200');
    await body().get('[data-slot="quick-action-confirm"]').trigger('click');
    // The mutation pauses only after the retryer's back-off.
    for (let i = 0; i < 400 && body().find('[data-slot="quick-action-sheet"]').exists(); i++) {
      await new Promise((r) => setTimeout(r, 10));
      await flushPromises();
    }
    expect(digits(wrapper.get(`[data-testid="close-account-${ACC_EUR}"]`).text())).toContain(
      '1200',
    );
    // The first step does not need the network to move on.
    expect(wrapper.get('[data-testid="close-next"]').attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  }, 15000);

  it('moves to the result from under the list, where the balances have been read', async () => {
    const { wrapper, router } = await open('/close', november);
    const next = wrapper.get('main [data-testid="close-next"]');
    expect(next.text()).toBe('Дальше');
    await next.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.step).toBe('result');
    wrapper.unmount();
  });

  /* Under twelve accounts the button is far down the page, and the sum of the month is at its top. */
  it('opens the result at its top with the focus on its heading, and the balances again on the way back', async () => {
    const scrolled = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const { wrapper, router } = await open('/close', november);
    expect(scrolled).not.toHaveBeenCalled();

    await wrapper.get('main [data-testid="close-next"]').trigger('click');
    await flushPromises();
    expect(scrolled).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' });
    expect(document.activeElement?.tagName).toBe('H2');
    const heading = document.activeElement!.textContent;

    router.back();
    await vi.waitFor(() => expect(router.currentRoute.value.query.step).toBeUndefined());
    await flushPromises();
    expect(scrolled).toHaveBeenCalledTimes(2);
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement!.textContent).not.toBe(heading);
    scrolled.mockRestore();
    wrapper.unmount();
  });
});

describe('CloseMonthPage — the result', () => {
  it('keeps the same wallet fraction in the closing total when reporting in BTC', async () => {
    const { wrapper } = await open(
      '/close?step=result',
      {
        snapshots: [],
        accounts: [{ ...accountsNow[0], currency: 'BTC', balance: '0.18450001' }],
        rates: [{ base: 'BTC', quote: 'USD', value: '60000', date: '2026-12-15', source: 'api' }],
      },
      (path) => {
        if (path === '/me')
          return json({ ...profile, defaultCurrency: 'BTC', reportingCurrencies: ['BTC'] });
        if (path === '/me/currencies')
          return json([
            cur('USD'),
            { ...cur('BTC'), kind: 'crypto', scale: 8, rateSource: 'coingecko' },
          ]);
      },
    );
    expect(wrapper.get('[data-testid="close-now"] [data-slot="amount-fraction"]').text()).toBe(
      ',18450001',
    );
    wrapper.unmount();
  });

  it('shows capital then and now, what was saved, the rates line, and the money that came and went beside the plan', async () => {
    const { wrapper } = await open('/close?step=result', november);
    const figure = (id: string) => digits(wrapper.get(`[data-testid="close-${id}"]`).text());
    expect(figure('then')).toContain('10700');
    expect(
      wrapper.get('[data-testid="close-then"]').element.previousElementSibling?.textContent,
    ).toContain('11 ноября');
    expect(figure('saved')).toContain('625');
    expect(figure('revaluation')).toContain('50');
    expect(figure('now')).toContain('11375');
    expect(figure('inflows')).toContain('3000');
    expect(figure('outflows')).toContain('2375');
    expect(figure('plan')).toContain('625');
    expect(wrapper.find('[data-testid="close-no-revaluation"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="close-steps"] [aria-current="step"]').text()).toContain(
      'Итог',
    );
    wrapper.unmount();
  });

  /* Pressed once a month and taken back only until the month is out: it says so before, not after. */
  it('closes from a button that names the month and says what it does', async () => {
    const { wrapper } = await open('/close?step=result', november);
    expect(wrapper.get('main [data-testid="close-submit"]').text()).toBe('Закрыть ноябрь');
    expect(wrapper.get('[data-testid="close-consequence"]').text()).toBe(
      'Сохранятся остатки и курсы на сегодня. Закрыть месяц заново можно до 31 декабря.',
    );
    wrapper.unmount();
  });

  /* From 11 November to 15 December is a month and a bit; the plan beside it is one month. */
  it('names the length of the period where the spending stands beside a month of plan', async () => {
    const { wrapper } = await open('/close?step=result', november);
    expect(wrapper.get('[data-testid="close-window"]').text()).toBe(
      'с 12 ноября по 15 декабря, 34 дня',
    );
    expect(wrapper.get('[data-testid="close-plan-label"]').text()).toBe('План на месяц');
    /* «Gone» on Home is worked out another way, and the two stand a tap apart. */
    expect(wrapper.get('[data-testid="close-outflows-how"]').text()).toMatch(
      /с покупками вещей и по курсам дней.*На Главной иначе/,
    );
    wrapper.unmount();

    vi.setSystemTime(new Date('2026-12-27T09:00:00.000Z'));
    const long = await open('/close?step=result', november);
    expect(long.wrapper.get('[data-testid="close-plan-label"]').text()).toBe(
      'План на месяц, а здесь 46 дней',
    );
    long.wrapper.unmount();
  });

  it('says why there is no rates line on the first month after the sheet', async () => {
    // September is the sheet's last month, so October is the cut-over.
    const { wrapper } = await open('/close?step=result', { snapshots: [septemberLegacy] });
    expect(wrapper.get('h1').text()).toBe('Закрыть октябрь');
    expect(wrapper.find('[data-testid="close-revaluation"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="close-no-revaluation"]').text()).toContain('таблиц');
    wrapper.unmount();
  });

  it('closes with the comment under one key, and opens the month', async () => {
    const { wrapper, api, router } = await open('/close?step=result', november, (path, init) =>
      path === '/snapshots' && init?.method === 'POST'
        ? json({ ...novemberClosed, takenOn: '2026-12-15', comment: 'Отпуск позади' }, 201)
        : undefined,
    );
    await wrapper.get('[data-testid="close-comment"]').setValue('  Отпуск позади ');
    const action = wrapper.get('[data-testid="close-submit"]');
    expect(action.text()).toBe('Закрыть ноябрь');
    await action.trigger('click');
    await flushPromises();

    const post = api.calls.find((c) => c.method === 'POST' && c.path === '/snapshots')!;
    expect(post.body).toEqual({
      month: '2026-11',
      comment: 'Отпуск позади',
      closedOn: '2026-12-15',
    });
    expect(post.headers.get(IDEMPOTENCY_KEY_HEADER)).toMatch(/^[0-9a-f-]{36}$/);
    expect(router.currentRoute.value.fullPath).toBe('/results/2026-11');
    wrapper.unmount();
  });

  it('sends no comment when the field is left empty', async () => {
    const { wrapper, api } = await open('/close?step=result', november, (path, init) =>
      path === '/snapshots' && init?.method === 'POST' ? json(novemberClosed, 201) : undefined,
    );
    await wrapper.get('[data-testid="close-submit"]').trigger('click');
    await flushPromises();
    const post = api.calls.find((c) => c.method === 'POST' && c.path === '/snapshots')!;
    expect(post.body).toEqual({ month: '2026-11', comment: null, closedOn: '2026-12-15' });
    wrapper.unmount();
  });

  it('cannot close with no connection, and says why', async () => {
    const { wrapper, api } = await open('/close?step=result', november);
    onlineManager.setOnline(false);
    await flushPromises();
    expect(wrapper.get('[data-testid="close-submit"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="close-offline"]').text()).toContain('интернет');
    await wrapper.get('[data-testid="close-submit"]').trigger('click');
    await flushPromises();
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false);
    wrapper.unmount();
  });

  it('holds the close back, and says why, while the plan has no rate today', async () => {
    const { wrapper } = await open('/close?step=result', {
      ...november,
      expenses: [{ ...expense, currency: 'GBP' }],
    });
    expect(wrapper.get('[data-testid="close-plan-unpriced"]').text()).toContain('GBP');
    expect(wrapper.get('[data-testid="close-plan"]').text()).toBe(ru.close.result.planUnknown);
    expect(wrapper.get('[data-testid="close-submit"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  /* It used to say «плана не было» to whoever took the dollar off the list (TASK-147). */
  it('is the same screen with the dollar on the list and without it', async () => {
    const seen: string[] = [];
    for (const list of [listOf('USD', 'EUR', 'RUB'), listOf('EUR', 'RUB')]) {
      const { wrapper } = await open('/close?step=result', euroPerson, list);
      expect(wrapper.get('[data-testid="close-plan"]').text()).toContain('600');
      expect(wrapper.get('[data-testid="close-submit"]').attributes('disabled')).toBeUndefined();
      seen.push(wrapper.text());
      wrapper.unmount();
    }
    expect(seen[1]).toBe(seen[0]);
  });

  it('says there was no plan only when there was none', async () => {
    const { wrapper } = await open(
      '/close?step=result',
      { ...euroPerson, budgets: [], expenses: [] },
      listOf('EUR', 'RUB'),
    );
    expect(wrapper.get('[data-testid="close-plan"]').text()).toBe(ru.close.result.noPlan);
    wrapper.unmount();
  });

  it('says so when the month was closed on another device, refreshes the months and leads to Итоги', async () => {
    let closedElsewhere = false;
    const { wrapper, api } = await open('/close?step=result', november, (path, init) => {
      if (path !== '/snapshots') return undefined;
      if (init?.method === 'POST') {
        closedElsewhere = true;
        return json({ code: 'month_already_closed', message: 'no' }, 409);
      }
      return closedElsewhere
        ? json([septemberLegacy, octoberClosed, novemberClosed])
        : json(november.snapshots);
    });
    const listsBefore = api.calls.filter(
      (c) => c.method === 'GET' && c.path === '/snapshots',
    ).length;
    await wrapper.get('[data-testid="close-submit"]').trigger('click');
    await flushPromises();

    const notice = wrapper.get('[data-testid="close-taken"]');
    expect(notice.text()).toContain('Ноябрь уже закрыт');
    expect(
      api.calls.filter((c) => c.method === 'GET' && c.path === '/snapshots').length,
    ).toBeGreaterThan(listsBefore);
    expect(notice.get('a').attributes('href')).toBe('/goals?tab=results');
    wrapper.unmount();
  });

  it.each([
    ['closed', () => json(novemberClosed, 201), undefined],
    [
      'refused',
      () => json({ code: 'month_not_closable', message: 'no' }, 409),
      { status: 409, code: 'month_not_closable' },
    ],
  ])(
    'tells the app how it ended when it was left before the answer: %s',
    async (_, say, failure) => {
      let answer!: (said: Response) => void;
      const { wrapper, router } = await open('/close?step=result', november, (path, init) =>
        path === '/snapshots' && init?.method === 'POST'
          ? new Promise<Response>((resolve) => (answer = resolve))
          : undefined,
      );
      await wrapper.get('[data-testid="close-submit"]').trigger('click');
      await flushPromises();
      await router.push('/');
      wrapper.unmount();
      answer(say());
      await flushPromises();
      expect(lateAnswers.value).toHaveLength(1);
      expect(lateAnswers.value[0]).toMatchObject({ kind: 'month', deletes: false });
      if (failure) expect(lateAnswers.value[0]!.failure).toMatchObject(failure);
      else expect(lateAnswers.value[0]!.failure).toBeUndefined();
      expect(router.currentRoute.value.path).toBe('/');
    },
  );

  it.each([true, false])(
    'is told as closed once after a repeat, by the month itself if the list was read: %s',
    async (isRead) => {
      let closed = false;
      const { wrapper, router } = await open('/close?step=result', november, (path, init) => {
        if (path !== '/snapshots') return undefined;
        if (init?.method === 'POST') {
          closed = true;
          const answer = json(novemberClosed, 201);
          answer.headers.set('Idempotent-Replayed', 'true');
          return answer;
        }
        if (!closed) return undefined;
        return isRead ? json([...november.snapshots, novemberClosed]) : json({}, 500);
      });
      await wrapper.get('[data-testid="close-submit"]').trigger('click');
      await flushPromises();
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/results/2026-11'));
      expect(claimJustClosed('2026-11')).toBe(isRead);
      expect(lateAnswers.value).toHaveLength(isRead ? 0 : 1);
      wrapper.unmount();
    },
  );

  it('takes the person to a month closed by a try whose answer was lost', async () => {
    let tries = 0;
    const { wrapper, router } = await open('/close?step=result', november, (path, init) => {
      if (path !== '/snapshots' || init?.method !== 'POST') return undefined;
      return ++tries === 1
        ? new Response('Gateway Timeout', { status: 504 })
        : json({ code: 'idempotency_key_reused', message: 'no' }, 422);
    });
    const press = async () => {
      await wrapper.get('[data-testid="close-submit"]').trigger('click');
      await flushPromises();
    };
    await press();
    expect(router.currentRoute.value.path).toBe('/close');
    await wrapper.get('[data-testid="close-comment"]').setValue('Премия');
    await press();
    expect(router.currentRoute.value.path).toBe('/results/2026-11');
    wrapper.unmount();
  });

  it('does not call a month refused as not closable "closed on another device"', async () => {
    // The server's clock or order disagrees: nothing was closed, so nothing is said to be.
    const { wrapper } = await open('/close?step=result', november, (path, init) =>
      path === '/snapshots' && init?.method === 'POST'
        ? json({ code: 'month_not_closable', message: 'no' }, 409)
        : undefined,
    );
    await wrapper.get('[data-testid="close-submit"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="close-taken"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="close-comment"]').exists()).toBe(true);
    wrapper.unmount();
  });
});

describe('CloseMonthPage — accounts that did not come', () => {
  it('offers to try again instead of saying there are no accounts', async () => {
    const { wrapper } = await open('/close', november, (path) =>
      path === '/accounts' ? json({ code: 'INTERNAL', message: 'boom' }, 500) : undefined,
    );
    expect(wrapper.find('[data-testid="close-accounts-error"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="close-no-accounts"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="close-next"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });
});

describe('CloseMonthPage — a retake', () => {
  const retake = { snapshots: [octoberClosed, novemberClosed] } satisfies CloseData;

  it('opens the comment with the one the month has, and will not retake without one', async () => {
    const { wrapper } = await open(`/close?retake=${NOVEMBER_ID}&step=result`, retake);
    expect(wrapper.get('[data-testid="page-title"]').text()).toBe('Ноябрь');
    expect(wrapper.get('h1').text()).toBe('Закрыть ноябрь заново');
    const field = wrapper.get<HTMLTextAreaElement>('[data-testid="close-comment"]');
    expect(field.element.value).toBe('Ноябрь');
    const action = wrapper.get('[data-testid="close-submit"]');
    expect(action.text()).toBe('Закрыть ноябрь заново');
    await field.setValue('   ');
    expect(action.attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('retakes with the new comment and goes back to the month', async () => {
    const { wrapper, api, router } = await open(
      `/close?retake=${NOVEMBER_ID}&step=result`,
      retake,
      (path, init) =>
        path === `/snapshots/${NOVEMBER_ID}/retake` && init?.method === 'POST'
          ? json({ ...novemberClosed, takenOn: '2026-12-15', comment: 'Поправил остаток' })
          : undefined,
    );
    await wrapper.get('[data-testid="close-comment"]').setValue('Поправил остаток');
    await wrapper.get('[data-testid="close-submit"]').trigger('click');
    await flushPromises();
    const post = api.calls.find((c) => c.path === `/snapshots/${NOVEMBER_ID}/retake`)!;
    expect(post.body).toEqual({ comment: 'Поправил остаток', closedOn: '2026-12-15' });
    expect(post.headers.has(IDEMPOTENCY_KEY_HEADER)).toBe(false);
    expect(router.currentRoute.value.fullPath).toBe('/results/2026-11');
    wrapper.unmount();
  });

  describe('of a month that was taken again elsewhere meanwhile (ADR 0031)', () => {
    const elsewhere = { ...novemberClosed, version: '2', comment: 'С другого устройства' };
    const conflict = async () => {
      const months = [octoberClosed, { ...novemberClosed, version: '1' }];
      const opened = await open(
        `/close?retake=${NOVEMBER_ID}&step=result`,
        { snapshots: months },
        (path, init) =>
          path !== `/snapshots/${NOVEMBER_ID}/retake` || init?.method !== 'POST'
            ? undefined
            : new Headers(init.headers).get('record-version') === '2'
              ? json({ ...elsewhere, version: '3', comment: 'Поправил остаток' })
              : json({ code: 'record_changed', message: '', current: elsewhere }, 409),
      );
      await opened.wrapper.get('[data-testid="close-comment"]').setValue('Поправил остаток');
      await opened.wrapper.get('[data-testid="close-submit"]').trigger('click');
      await flushPromises();
      const at = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      await vi.waitFor(() => expect(at('changed-elsewhere')).not.toBeNull());
      const versions = () =>
        opened.api.calls
          .filter((c) => c.path === `/snapshots/${NOVEMBER_ID}/retake`)
          .map((c) => c.headers.get('record-version'));
      return { ...opened, at, versions };
    };

    it('shows both reasons, and takes it again once the person has seen the other', async () => {
      const { wrapper, router, at, versions } = await conflict();
      expect(at('changed-now')?.textContent.trim()).toBe('С другого устройства');
      expect(at('changed-mine')?.textContent.trim()).toBe('Поправил остаток');
      expect(versions()).toEqual(['1']);
      at('changed-save-mine')?.click();
      await flushPromises();
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/results/2026-11'));
      expect(versions()).toEqual(['1', '2']);
      wrapper.unmount();
    });

    it('goes to the month as it was taken elsewhere when they leave it so', async () => {
      const { wrapper, router, at, versions } = await conflict();
      at('changed-keep-theirs')?.click();
      await flushPromises();
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/results/2026-11'));
      expect(versions()).toEqual(['1']);
      wrapper.unmount();
    });
  });

  describe('and the Spends recorded since it was closed', () => {
    const at = `/close?retake=${NOVEMBER_ID}&step=result`;
    const closed = {
      ...novemberClosed,
      takenOn: '2026-12-12',
      takenAt: '2026-12-12T10:00:00.000Z',
    };
    const world = (spends: () => Response | undefined, hasSpends = true) =>
      [
        { snapshots: [octoberClosed, closed] },
        (path: string) => {
          if (path === '/accounts') return json(accountsNow.map((a) => ({ ...a, hasSpends })));
          return path.startsWith('/spends') ? spends() : undefined;
        },
      ] satisfies [CloseData, (path: string) => Response | undefined];
    const list = (...items: unknown[]) => json({ items, next: null });
    const known = (knownAt: string) => spendDto(1, { accountId: ACC_EUR, knownAt });
    const words = 'Траты, записанные до сих пор, уйдут в закрытый месяц. Лимиты начнутся заново.';
    const told = (w: Awaited<ReturnType<typeof open>>['wrapper']) =>
      w.findAll('[data-testid="close-spends"]').map((p) => p.text());

    it('warns that they go to the closed month, and names no number', async () => {
      const { wrapper } = await open(at, ...world(() => list(known('2026-12-14T10:00:00.000Z'))));
      expect(told(wrapper)).toEqual([words]);
      expect(words).not.toMatch(/\d/);
      wrapper.unmount();
    });

    it('warns where the list did not come', async () => {
      const { wrapper } = await open(at, ...world(() => json({ code: 'internal' }, 500)));
      expect(told(wrapper)).toEqual([words]);
      wrapper.unmount();
    });

    it('says nothing of the ones already in it, nor where there are none', async () => {
      const before = await open(at, ...world(() => list(known('2026-12-12T09:00:00.000Z'))));
      expect(told(before.wrapper)).toEqual([]);
      before.wrapper.unmount();
      const none = await open(at, ...world(() => undefined, false));
      expect(told(none.wrapper)).toEqual([]);
      none.wrapper.unmount();
    });

    it('says nothing where a month is closed for the first time', async () => {
      const { wrapper } = await open(
        '/close?step=result',
        november,
        world(() => list(known('2026-12-14T10:00:00.000Z')))[1],
      );
      expect(wrapper.find('[data-testid="close-submit"]').exists()).toBe(true);
      expect(told(wrapper)).toEqual([]);
      wrapper.unmount();
    });
  });

  it('says on the first step that the month is being retaken', async () => {
    const { wrapper } = await open(`/close?retake=${NOVEMBER_ID}`, retake);
    expect(wrapper.get('[data-testid="close-balances-lead"]').text()).toContain('заново');
    wrapper.unmount();
  });

  it('says a month that can no longer be retaken cannot be', async () => {
    const { wrapper } = await open(`/close?retake=${OCTOBER_ID}`, retake);
    expect(wrapper.get('[data-testid="close-not-retakeable"]').text()).toContain(
      'нельзя закрыть заново',
    );
    expect(wrapper.find('[data-testid="close-next"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('CloseMonthPage — nothing to close', () => {
  it('says there is nothing to close and leads to Итоги, with no action in the bar', async () => {
    const { wrapper } = await open('/close', { snapshots: [octoberClosed, novemberClosed] });
    const notice = wrapper.get('[data-testid="close-nothing"]');
    expect(notice.text()).toContain('Закрывать нечего');
    expect(notice.text().replace(/\s/g, ' ')).toContain('Декабрь можно закрыть с 1 января.');
    expect(notice.get('a').attributes('href')).toBe('/goals?tab=results');
    expect(wrapper.find('[data-testid="close-next"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="close-submit"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('offers to try again when the months cannot be loaded', async () => {
    const { wrapper } = await open('/close', november, (path) =>
      path === '/snapshots' ? json({ code: 'INTERNAL', message: 'boom' }, 500) : undefined,
    );
    expect(wrapper.find('[data-testid="close-error"]').exists()).toBe(true);
    wrapper.unmount();
  });
});

it.each(['/close', '/close?step=result'])('offers the first Account from %s', async (path) => {
  const { wrapper } = await open(path, { snapshots: [] }, (url) =>
    url === '/accounts' ? json([]) : undefined,
  );
  expect(wrapper.text()).toContain('Добавьте первый счёт');
  expect(wrapper.get('a[href="/accounts/new"]').text()).toBe('Добавить первый счёт');
  expect(wrapper.find('[data-testid="close-submit"]').exists()).toBe(false);
  wrapper.unmount();
});
