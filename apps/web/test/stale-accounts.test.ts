import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';
import type { Component } from 'vue';
import { todayIso } from '../src/shared/dates/today.js';
import QuickActions from '../src/app/QuickActions.vue';
import ru from '../src/locales/ru.json';
import InflowSheet from '../src/modules/income/ui/InflowSheet.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import TransferSheet from '../src/modules/transfers/ui/TransferSheet.vue';
import { inflowDto, SOURCE_ID, sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';
import { typedBody } from './fixtures/typed-body.js';

/**
 * The list of accounts is saved on the device, so it can be here and still not
 * know an account made on another device since. An account a record names and
 * the list does not is not «no account»: the money must not leave it in silence.
 */

vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { ...actual, useToast: () => ({ toast }) };
});

const USD = '33333333-3333-4333-8333-333333333333';
const EUR = '44444444-4444-4444-8444-444444444444';
const OLD = '55555555-5555-4555-8555-555555555555';
const SAVED = [acc(OLD, 'USD', { name: 'Old' })];
const FRESH = [...SAVED, acc(USD, 'USD', { name: 'Dollars' }), acc(EUR, 'EUR', { name: 'Euros' })];
const credited = { ...inflowDto, accountId: EUR, creditedAmount: '98' };
const transfer = {
  id: '11111111-1111-4111-8111-111111111111',
  fromAccountId: USD,
  toAccountId: EUR,
  amountSent: '110',
  amountReceived: '95',
  fee: null,
  realisedRate: '0.8636',
  occurredAt: '2026-09-11T00:00:00.000Z',
  note: null,
};
const usual = { ...sourceDto, defaultAccountId: USD };

const page = () => new DOMWrapper(document.body);
const amount = () => page().get('[data-slot="quick-action-amount"] input');
const confirm = () => page().get('[data-slot="quick-action-confirm"]');
const held = () => (confirm().element as HTMLButtonElement).disabled;
const select = (id: string) => page().get<HTMLSelectElement>(`[data-testid="${id}"] select`);
const note = () => page().get('[data-slot="note-row"] input');
const retry = () => page().find('[data-testid="route-reload"]');
const settle = async () => {
  for (let i = 0; i < 8; i++) await flushPromises();
};
const press = async () => {
  await confirm().trigger('click');
  await settle();
};

let mounted: VueWrapper | undefined;
beforeEach(() => resetDisplayCurrency());
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  document.body.innerHTML = '';
});

/** One answer to `GET <path>`, given when the test says so. */
interface Asked {
  answer: (list: unknown, status?: number) => Promise<void>;
}

/** The screen over a saved list of accounts; every read of `held` waits for the test. */
async function open(
  screen: Component,
  props: Record<string, unknown>,
  {
    saved = SAVED as object[] | null,
    sources = [usual] as object[],
    waits = ['/accounts'],
    staleTime = 0,
  } = {},
) {
  const asked: Record<string, Asked[]> = { '/accounts': [], '/income-sources': [] };
  const writes: [string, unknown][] = [];
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime }, mutations: { retry: false } },
  });
  if (saved) queryClient.setQueryData(['accounts'], saved);
  const { wrapper } = await mountAt(
    screen,
    '/',
    apiOf((path, init) => {
      if (init?.method && init.method !== 'GET') {
        const body = typedBody(init.body);
        writes.push([`${init.method} ${path}`, body]);
        return json({ ...(path.startsWith('/transfers') ? transfer : credited), ...body });
      }
      if (waits.includes(path))
        return new Promise<Response>((resolve) =>
          asked[path]?.push({
            answer: async (list, status = 200) => {
              resolve(json(list, status));
              await settle();
            },
          }),
        );
      if (path === '/accounts') return json(FRESH);
      if (path === '/income-sources') return json(sources);
      return undefined;
    }),
    { props },
    false,
    queryClient,
  );
  mounted = wrapper as VueWrapper;
  await settle();
  return { asked, writes, accounts: asked['/accounts']!, queryClient };
}

describe('an inflow on an account the saved list does not know', () => {
  const edit = (more: object = {}, options = {}) =>
    open(InflowSheet, { open: true, inflow: { ...credited, ...more } }, options);

  it('waits for the account and stays on it when its amount changes', async () => {
    const { writes, accounts } = await edit();
    expect(held()).toBe(false);
    await amount().setValue('600');
    expect(held()).toBe(true);
    expect(page().text()).toContain(ru.form.accountsLate);
    await press();
    expect(writes).toEqual([]);

    await accounts[0]!.answer(FRESH);
    expect(held()).toBe(false);
    await press();
    expect(writes).toEqual([
      [`PATCH /inflows/${inflowDto.id}`, { amount: '600', creditedAmount: '98' }],
    ]);
  });

  it('offers to ask again after a failure, and keeps what was typed', async () => {
    const { writes, accounts } = await edit();
    await amount().setValue('600');
    expect(retry().exists()).toBe(false);
    await accounts[0]!.answer({ code: 'internal' }, 500);
    expect(held()).toBe(true);
    expect(page().text()).toContain(ru.accounts.balance.accountsProblem);
    await retry().trigger('click');
    await settle();
    expect(accounts).toHaveLength(2);
    await accounts[1]!.answer(FRESH);
    expect(retry().exists()).toBe(false);
    expect((amount().element as HTMLInputElement).value).toBe('600');
    await press();
    expect(writes).toHaveLength(1);
  });

  it('sends only what the person has changed', async () => {
    const { writes, accounts } = await edit({ note: 'Аванс' });
    await accounts[0]!.answer(FRESH);
    await page().get('[data-testid="inflow-credited"] input').setValue('99');
    await press();
    expect(writes).toEqual([[`PATCH /inflows/${inflowDto.id}`, { creditedAmount: '99' }]]);
  });

  it('closes without a request when nothing was changed', async () => {
    const { writes } = await edit();
    await press();
    expect(writes).toEqual([]);
    expect(mounted?.emitted('update:open')?.at(-1)).toEqual([false]);
  });

  it('takes the money off the account when the person says so', async () => {
    const { writes, accounts } = await edit();
    await accounts[0]!.answer(FRESH);
    await select('inflow-account').setValue('');
    await press();
    expect(writes).toEqual([[`PATCH /inflows/${inflowDto.id}`, { accountId: null }]]);
  });

  it('closes after a new note without waiting for the accounts', async () => {
    const { writes } = await edit();
    await note().setValue('Новая');
    await press();
    expect(writes).toEqual([[`PATCH /inflows/${inflowDto.id}`, { note: 'Новая' }]]);
    expect(mounted?.emitted('update:open')?.at(-1)).toEqual([false]);
  });
});

describe('a new inflow from a source whose account the saved list does not know', () => {
  const add = (options = {}, props: object = { sourceId: SOURCE_ID }) =>
    open(InflowSheet, { open: true, ...props }, options);
  const posted = (more: object) => [
    [
      'POST /inflows',
      {
        incomeSourceId: SOURCE_ID,
        amount: '500',
        currency: 'USD',
        receivedOn: todayIso(),
        note: null,
        ...more,
      },
    ],
  ];

  it('waits and goes to that account', async () => {
    const { writes, accounts } = await add();
    await amount().setValue('500');
    expect(held()).toBe(true);
    await press();
    expect(writes).toEqual([]);
    await accounts[0]!.answer(FRESH);
    expect(select('inflow-account').element.value).toBe(USD);
    await press();
    expect(writes).toEqual(posted({ accountId: USD }));
  });

  it('goes past every account once the person has said so', async () => {
    const { writes, accounts } = await add();
    await select('inflow-account').setValue(OLD);
    await select('inflow-account').setValue('');
    await accounts[0]!.answer(FRESH);
    expect(select('inflow-account').element.value).toBe('');
    await amount().setValue('500');
    await press();
    expect(writes).toEqual(posted({}));
  });

  it('keeps the account the person chose when the fresh list comes', async () => {
    const { accounts } = await add();
    await select('inflow-account').setValue(OLD);
    await accounts[0]!.answer(FRESH);
    expect(select('inflow-account').element.value).toBe(OLD);
  });

  it('asks for the accounts itself while the saved list still counts as new', async () => {
    const { accounts } = await add({ staleTime: 60_000 });
    expect(accounts).toHaveLength(1);
    await accounts[0]!.answer(FRESH);
    await amount().setValue('500');
    expect(held()).toBe(false);
  });

  it('says that the account is gone only when a fresh list does not have it', async () => {
    const { writes, accounts } = await add();
    await amount().setValue('500');
    expect(page().text()).not.toContain(ru.inflows.accountGone);
    await accounts[0]!.answer(SAVED);
    expect(page().text()).toContain(ru.inflows.accountGone);
    expect(held()).toBe(false);
    await press();
    expect(writes).toEqual([]);
  });

  it('offers to ask again after a failure', async () => {
    const { accounts } = await add();
    await amount().setValue('500');
    await accounts[0]!.answer({ code: 'internal' }, 500);
    await retry().trigger('click');
    await settle();
    await accounts[1]!.answer(FRESH);
    expect((amount().element as HTMLInputElement).value).toBe('500');
    expect(select('inflow-account').element.value).toBe(USD);
    expect(held()).toBe(false);
  });

  it('offers to ask again when there is no list at all to choose from', async () => {
    const { accounts } = await add({ saved: null, sources: [sourceDto] });
    await accounts[0]!.answer({ code: 'internal' }, 500);
    expect(retry().exists()).toBe(true);
    for (const next of accounts.slice(1)) await next.answer({ code: 'internal' }, 500);
    await retry().trigger('click');
    await settle();
    await accounts.at(-1)!.answer(FRESH);
    expect(retry().exists()).toBe(false);
    expect(select('inflow-account').text()).toContain('Dollars');
  });

  it('waits when a refused one is sent again', async () => {
    const { writes, accounts } = await add(
      {},
      { draft: { incomeSourceId: SOURCE_ID, amount: '500', accountId: EUR, creditedAmount: '98' } },
    );
    expect(held()).toBe(true);
    await accounts[0]!.answer(FRESH);
    await press();
    expect(writes).toEqual(posted({ accountId: EUR, creditedAmount: '98' }));
  });

  it('says why it waits for a new source without the network', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    try {
      await add({ waits: [] });
      await select('inflow-source').setValue('__new__');
      expect(held()).toBe(true);
      expect(page().text()).toContain(ru.inflows.newSourceOffline);
    } finally {
      online.mockRestore();
      window.dispatchEvent(new Event('online'));
    }
  });
});

describe('a transfer between accounts the saved list does not know', () => {
  const edit = (more: object = {}) =>
    open(TransferSheet, { open: true, transfer: { ...transfer, ...more } });

  it('waits, and leaves alone what arrived in the other currency', async () => {
    const { writes, accounts } = await edit();
    expect(held()).toBe(false);
    await amount().setValue('120');
    expect(held()).toBe(true);
    await press();
    expect(writes).toEqual([]);
    await accounts[0]!.answer(FRESH);
    await press();
    expect(writes).toEqual([[`PATCH /transfers/${transfer.id}`, { amountSent: '120' }]]);
  });

  it('offers to ask again after a failure, and keeps what was typed', async () => {
    const { writes, accounts } = await edit();
    await amount().setValue('120');
    await accounts[0]!.answer({ code: 'internal' }, 500);
    expect(page().text()).toContain(ru.accounts.balance.accountsProblem);
    await retry().trigger('click');
    await settle();
    await accounts[1]!.answer(FRESH);
    await press();
    expect(writes).toEqual([[`PATCH /transfers/${transfer.id}`, { amountSent: '120' }]]);
  });

  it('closes after a new note without waiting for the accounts', async () => {
    const { writes } = await edit();
    await note().setValue('Новая');
    await press();
    expect(writes).toEqual([[`PATCH /transfers/${transfer.id}`, { note: 'Новая' }]]);
    expect(mounted?.emitted('update:open')?.at(-1)).toEqual([false]);
  });

  it('closes without a request when nothing was changed', async () => {
    const { writes } = await edit();
    await press();
    expect(writes).toEqual([]);
    expect(mounted?.emitted('update:open')?.at(-1)).toEqual([false]);
  });

  it('does not wait for a note after an amount typed in an earlier opening', async () => {
    await edit();
    await amount().setValue('120');
    await mounted!.setProps({ open: false });
    await mounted!.setProps({ open: true });
    await settle();
    await note().setValue('Новая');
    expect(held()).toBe(false);
  });

  it('waits when a refused one is sent again, and does not call the account deleted', async () => {
    const { writes, accounts } = await open(TransferSheet, {
      open: true,
      draft: { fromAccountId: USD, toAccountId: EUR, amountSent: '110', amountReceived: '95' },
    });
    expect(held()).toBe(true);
    expect(page().text()).not.toContain(ru.transfers.accountGone);
    await accounts[0]!.answer(FRESH);
    await press();
    expect(writes[0]?.[1]).toMatchObject({ amountSent: '110', amountReceived: '95' });
  });
});

describe('an inflow from the "+" whose sources are late', () => {
  const add = async () => {
    const opened = await open(QuickActions, { open: true }, { waits: ['/income-sources'] });
    await page().get('[data-testid="segment-inflow"]').trigger('click');
    await vi.waitFor(() => expect(page().find('[data-testid="inflow-form"]').exists()).toBe(true));
    await settle();
    return { ...opened, sources: opened.asked['/income-sources']! };
  };

  it('takes the first of them and its account, and keeps the amount', async () => {
    const { sources } = await add();
    await amount().setValue('500');
    await sources[0]!.answer([usual]);
    expect(select('inflow-source').element.value).toBe(SOURCE_ID);
    expect(select('inflow-account').element.value).toBe(USD);
    expect((amount().element as HTMLInputElement).value).toBe('500');
  });

  it('does not take away a new one the person has begun', async () => {
    const { sources } = await add();
    const name = page().get('[data-testid="inflow-new-name"] input');
    await name.setValue('Премия');
    await sources[0]!.answer([usual]);
    expect(select('inflow-source').element.value).toBe('__new__');
    expect((name.element as HTMLInputElement).value).toBe('Премия');
  });

  it('does not take it away from under the cursor', async () => {
    const { sources } = await add();
    await page().get('[data-testid="inflow-new-name"] input').trigger('focusin');
    await sources[0]!.answer([usual]);
    expect(select('inflow-source').element.value).toBe('__new__');
  });
});
