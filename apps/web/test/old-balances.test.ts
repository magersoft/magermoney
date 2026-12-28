import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { onlineManager, QueryClient } from '@tanstack/vue-query';
import { bindAmountPrivacy, Toaster } from '@magermoney/ui';
import { leaks } from '@magermoney/ui/test/leaks';
import { defaultQueryOptions } from '../src/app/query.js';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import AccountsPage from '../src/modules/accounts/ui/AccountsPage.vue';
import OldBalances from '../src/modules/accounts/ui/OldBalances.vue';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';

/** Balances nobody has updated for long, and the round that puts them right (TASK-158). */
const COLD = '11111111-1111-4111-8111-111111111111';
const CASH = '22222222-2222-4222-8222-222222222222';
const DEPOSIT = '33333333-3333-4333-8333-333333333333';
const DAILY = '44444444-4444-4444-8444-444444444444';
const ARCHIVED = '55555555-5555-4555-8555-555555555555';
const NOW = new Date('2026-12-27T12:00:00.000Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

type Row = Omit<ReturnType<typeof acc>, 'archivedAt'> & {
  archivedAt: string | null;
  balanceDeclaredAt?: string | null;
};
const row = (id: string, name: string, balance: string | null, days: number | null, over = {}) =>
  acc(id, 'EUR', {
    name,
    balance,
    balanceRecordedAt: days === null ? null : ago(days),
    balanceDeclaredAt: days === null ? null : ago(days),
    ...over,
  }) as Row;
const ROWS = () => [
  row(DAILY, 'Daily', '1048.9', 2),
  row(CASH, 'Cash', '900', 46),
  row(COLD, 'Cold', '123456.5', 88),
  row(DEPOSIT, 'Deposit', '700200', 63),
  row(ARCHIVED, 'Closed', '5', 400, { archivedAt: ago(100) }),
];

let rows: Row[];
let sent: { id: string; body: Record<string, unknown>; key: string | null }[];
let answer: (() => Response | Promise<Response>) | undefined;
let wrapper: VueWrapper;
let client: QueryClient;
let clock = 0;
const hidden = ref(false);
const revealed = vi.fn();
let unbind = () => {};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  clock = 10_000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  rows = ROWS();
  sent = [];
  answer = undefined;
  hidden.value = false;
  revealed.mockClear();
  unbind = bindAmountPrivacy({
    hidden: () => hidden.value,
    label: () => 'Сумма скрыта',
    reveal: () => 'Показать суммы',
    ask: revealed,
  });
});
afterEach(() => {
  wrapper.unmount();
  unbind();
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const body = () => new DOMWrapper(document.body);
const find = (id: string) => body().find(`[data-testid="${id}"]`);
const get = (id: string) => body().get<HTMLElement>(`[data-testid="${id}"]`);
const line = () => find('old-balances');
const listed = () =>
  body()
    .findAll('[data-testid^="old-balance-"]')
    .map((r) => r.get('.text-base').text());
const sheet = () => body().find('[data-slot="quick-action-sheet"]');
const whose = () => get('balance-of').text();
const amount = () =>
  body().get<HTMLInputElement>('[data-slot="quick-action-amount"] [data-slot="money-input"]');
const settle = async () => {
  await flushPromises();
  await nextTick();
  await new Promise((r) => setTimeout(r));
  await flushPromises();
};
/** A press a person makes: some time after what is under the finger has changed. */
const press = async (target: Pick<DOMWrapper<Element>, 'trigger'>) => {
  clock += 1000;
  await target.trigger('click');
  await settle();
};
const save = () => press(body().get('[data-slot="quick-action-confirm"]'));

const write = async (id: string, init: RequestInit) => {
  const input = JSON.parse(String(init.body)) as { amount: string };
  sent.push({ id, body: input, key: new Headers(init.headers).get('idempotency-key') });
  const refused = await answer?.();
  if (refused) return refused;
  const now = NOW.toISOString();
  rows = rows.map((r) =>
    r.id === id
      ? { ...r, balance: input.amount, balanceRecordedAt: now, balanceDeclaredAt: now }
      : r,
  );
  return json(
    {
      id: crypto.randomUUID(),
      accountId: id,
      amount: input.amount,
      recordedAt: now,
      origin: 'manual',
      transferId: null,
      inflowId: null,
      note: null,
    },
    201,
  );
};
const fetch = apiOf((path, init) => {
  const post = /^\/accounts\/([^/]+)\/balances$/.exec(path);
  if (post && init?.method === 'POST') return write(post[1]!, init);
  return path === '/accounts' ? json(rows) : undefined;
});

const Screen = defineComponent({
  setup: () => () => h('main', [h('h1', 'Home'), h(OldBalances), h(Toaster)]),
});
async function open(
  options: { locale?: 'ru' | 'en'; screen?: typeof Screen; offline?: boolean } = {},
) {
  client = new QueryClient({
    defaultOptions: options.offline
      ? defaultQueryOptions
      : { queries: { retry: false }, mutations: { retry: false } },
  });
  const mounted = await mountAt(
    options.screen ?? Screen,
    '/accounts',
    fetch,
    {},
    false,
    client,
    options.locale,
  );
  wrapper = mounted.wrapper as unknown as VueWrapper;
  await settle();
}
/** What another device did meanwhile. */
const reread = async (now: Row[]) => {
  rows = now;
  await client.refetchQueries({ queryKey: ['accounts'] });
  await settle();
};
const list = async () => press(get('old-balances'));
const begin = async (id: string) => {
  await list();
  await press(get(`old-balance-${id}`));
};

describe('which balances are old', () => {
  it('names the accounts and how long ago each was written, the longest first', async () => {
    await open();
    expect(line().text()).toBe(ru.accounts.old.many);
    await list();
    expect(listed()).toEqual(['Cold', 'Deposit', 'Cash']);
    expect(get(`old-balance-${COLD}`).text()).toContain('Обновлён 88 дней назад');
    expect(get(`old-balance-${DEPOSIT}`).text()).toContain('Обновлён 63 дня назад');
    expect(get(`old-balance-${CASH}`).text()).toContain('Обновлён 46 дней назад');
  });

  it('counts from what the owner wrote, not from a transfer that moved the balance', async () => {
    rows = [row(CASH, 'Cash', '900', 46, { balanceRecordedAt: ago(1) })];
    await open();
    expect(line().text()).toContain('Cash');
  });

  it('takes no room where there is nothing to update, and leaves the archived alone', async () => {
    rows = [
      row(DAILY, 'Daily', '1', 29),
      row(ARCHIVED, 'Closed', '5', 400, { archivedAt: ago(9) }),
    ];
    await open();
    expect(line().exists()).toBe(false);
    expect(wrapper.get('main').element.children).toHaveLength(2);
    await reread([row(DAILY, 'Daily', '1', 30)]);
    expect(line().exists()).toBe(true);
  });

  it('takes no room before the accounts are known, or with none', async () => {
    rows = [];
    await open();
    expect(line().exists()).toBe(false);
  });

  /** #4: a list read just now may hold old balances, and one read long ago fresh ones. */
  it('is not moved by how old the answer itself is', async () => {
    rows = [row(DAILY, 'Daily', '1', 3)];
    await open();
    client.setQueryData(['accounts'], [...rows], { updatedAt: NOW.getTime() - 90 * 86_400_000 });
    await settle();
    expect(line().exists()).toBe(false);
    client.setQueryData(['accounts'], ROWS(), { updatedAt: NOW.getTime() });
    await settle();
    expect(line().exists()).toBe(true);
  });

  it('says it in English too', async () => {
    await open({ locale: 'en' });
    expect(line().text()).toBe(en.accounts.old.many);
    await begin(COLD);
    expect(get('balance-age').text()).toBe('Updated 88 days ago');
    expect(get('balance-unchanged').text()).toBe(en.accounts.old.unchanged);
    expect(get('balance-skip').text()).toBe(en.accounts.old.skip);
  });
});

describe('the round', () => {
  it('opens the balance of the pressed account, and the next one after it is written', async () => {
    await open();
    await begin(DEPOSIT);
    expect(find('old-balances-list').exists()).toBe(false);
    expect(whose()).toBe('Deposit');
    expect(get('balance-age').text()).toBe('Обновлён 63 дня назад');
    expect(document.activeElement).toBe(amount().element);
    const field = amount().element;

    await amount().setValue('700300');
    await save();
    expect(sent.map((s) => [s.id, s.body['amount']])).toEqual([[DEPOSIT, '700300']]);
    /* The same field with the cursor in it: a phone keeps its keys up. */
    expect(whose()).toBe('Cash');
    expect(amount().element).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('');
    expect(body().get('[role="status"].sr-only').text()).toBe('Следующий счёт: Cash');

    /* From the end back to the top, so that none is missed. */
    await amount().setValue('901');
    await save();
    expect(whose()).toBe('Cold');
    await amount().setValue('2');
    await save();
    expect(sent.map((s) => s.id)).toEqual([DEPOSIT, CASH, COLD]);
    expect(sheet().exists()).toBe(false);
    expect(line().exists()).toBe(false);
  });

  it('gives each account a key of its own', async () => {
    await open();
    await begin(COLD);
    await press(get('balance-unchanged'));
    await press(get('balance-unchanged'));
    expect(sent).toHaveLength(2);
    expect(sent[0]!.key).toBeTruthy();
    expect(sent[1]!.key).toBeTruthy();
    expect(sent[0]!.key).not.toBe(sent[1]!.key);
  });

  it('lets the written account go from the list, and keeps the rest', async () => {
    await open();
    await begin(DEPOSIT);
    await amount().setValue('700300');
    await save();
    await press(body().get('[data-slot="quick-action-close"]'));
    expect(sheet().exists()).toBe(false);
    await list();
    expect(listed()).toEqual(['Cold', 'Cash']);
  });

  it('takes «it has not changed» in one press, as an ordinary entry with the same amount', async () => {
    await open();
    await begin(COLD);
    await press(get('balance-unchanged'));
    expect(sent.map(({ id, body: b }) => ({ id, body: b }))).toEqual([
      { id: COLD, body: { amount: '123456.5', note: null } },
    ]);
    expect(whose()).toBe('Deposit');
    expect(amount().element.value).toBe('');
  });

  it('writes on Enter, as fast as a person with a keyboard types', async () => {
    await open();
    await begin(COLD);
    await amount().setValue('5');
    clock += 1000;
    await amount().trigger('keydown', { key: 'Enter' });
    await settle();
    expect(sent.map((s) => s.id)).toEqual([COLD]);
    expect(whose()).toBe('Deposit');
  });

  it('offers it only while nothing else is being said', async () => {
    await open();
    await begin(COLD);
    await amount().setValue('5');
    expect(find('balance-unchanged').exists()).toBe(false);
    await amount().setValue('');
    expect(find('balance-unchanged').exists()).toBe(true);
  });

  it('does not offer it where no balance was ever written', async () => {
    rows = [row(CASH, 'Cash', null, null)];
    await open();
    await list();
    /* One account: there is no list to choose from. */
    expect(find('old-balances-list').exists()).toBe(false);
    expect(whose()).toBe('Cash');
    expect(get('balance-age').text()).toBe(ru.accounts.balance.neverUpdated);
    expect(find('balance-unchanged').exists()).toBe(false);
  });

  it('passes an account over without writing, and does not come back to it', async () => {
    await open();
    await begin(COLD);
    await amount().setValue('77');
    await press(get('balance-skip'));
    expect(whose()).toBe('Deposit');
    expect(amount().element.value).toBe('');
    await press(get('balance-skip'));
    await press(get('balance-skip'));
    expect(sent).toEqual([]);
    expect(sheet().exists()).toBe(false);
    await list();
    expect(listed()).toEqual(['Cold', 'Deposit', 'Cash']);
  });

  it('leaves nothing half-typed for the next account', async () => {
    await open();
    await begin(COLD);
    await amount().setValue('12,3,4');
    expect(find('balance-unchanged').exists()).toBe(false);
    await press(get('balance-skip'));
    expect(whose()).toBe('Deposit');
    expect(amount().element.value).toBe('');
    expect(find('balance-unchanged').exists()).toBe(true);
  });

  it('lets a second tap go that was meant for the account before', async () => {
    await open();
    await begin(COLD);
    await press(get('balance-unchanged'));
    expect(whose()).toBe('Deposit');
    clock += 100;
    await get('balance-unchanged').trigger('click');
    await get('balance-skip').trigger('click');
    await settle();
    expect(sent.map((s) => s.id)).toEqual([COLD]);
    expect(whose()).toBe('Deposit');
  });

  it('lets a tap go that was on its way when another balance came', async () => {
    await open();
    await begin(COLD);
    clock += 1000;
    await reread(rows.map((r) => (r.id === COLD ? { ...r, balance: '5' } : r)));
    clock += 100;
    await get('balance-unchanged').trigger('click');
    await settle();
    expect(sent).toEqual([]);
    await press(get('balance-unchanged'));
    expect(sent[0]?.body['amount']).toBe('5');
  });

  it('stays with the account the server refused, and writes it under the same key', async () => {
    await open();
    await begin(COLD);
    answer = () => json({ code: 'internal', message: '' }, 500);
    await press(get('balance-unchanged'));
    expect(whose()).toBe('Cold');
    expect(amount().element.value).not.toBe('');
    answer = undefined;
    await save();
    expect(sent.map((s) => s.id)).toEqual([COLD, COLD]);
    expect(sent[1]!.key).toBe(sent[0]!.key);
    expect(whose()).toBe('Deposit');
  });

  it('writes once however many times it is pressed while it is on its way', async () => {
    let release = () => {};
    await open();
    await begin(COLD);
    answer = () => new Promise((resolve) => (release = () => resolve(undefined as never)));
    await press(get('balance-unchanged'));
    expect(get('balance-skip').attributes('disabled')).toBeDefined();
    await press(get('balance-skip'));
    await save();
    expect(whose()).toBe('Cold');
    expect(sent).toHaveLength(1);
    release();
    await settle();
    expect(whose()).toBe('Deposit');
  });

  it('leaves out an account another device has brought up to date or archived', async () => {
    await open();
    await begin(COLD);
    await reread(
      rows.map((r) =>
        r.id === DEPOSIT
          ? { ...r, balanceDeclaredAt: ago(0), balanceRecordedAt: ago(0) }
          : r.id === CASH
            ? { ...r, archivedAt: ago(0) }
            : r,
      ),
    );
    expect(whose()).toBe('Cold');
    await press(get('balance-unchanged'));
    expect(sheet().exists()).toBe(false);
    expect(sent.map((s) => s.id)).toEqual([COLD]);
  });

  it('gives the focus to the line while something is left, and then to the screen', async () => {
    await open();
    await begin(COLD);
    await press(body().get('[data-slot="quick-action-close"]'));
    await vi.waitFor(() => expect(document.activeElement).toBe(line().element));
    await reread([row(COLD, 'Cold', '1', 40)]);
    await list();
    await press(get('balance-unchanged'));
    await vi.waitFor(() => expect(document.activeElement).toBe(wrapper.get('h1').element));
  });

  it('goes on without a network, and what is written is no longer old', async () => {
    await open({ offline: true });
    await begin(COLD);
    answer = () => {
      throw new TypeError('Failed to fetch');
    };
    onlineManager.setOnline(false);
    await press(get('balance-unchanged'));
    await vi.waitFor(() => expect(whose()).toBe('Deposit'), { timeout: 8000 });
    await press(body().get('[data-slot="quick-action-close"]'));
    await list();
    expect(listed()).toEqual(['Deposit', 'Cash']);
  }, 15_000);
});

describe('while amounts are hidden', () => {
  it('gives nothing away in the list or the sheet', async () => {
    rows = [row(COLD, 'Cold', '123456.5', 88), row(CASH, 'Cash', null, null)];
    hidden.value = true;
    await open();
    await list();
    expect(leaks(document, ['123456.5'])).toEqual([]);
    /* «Not updated yet» would tell the one that holds nothing. */
    const text = (id: string) =>
      get(`old-balance-${id}`)
        .text()
        .replace(/Cold|Cash/, '');
    expect(text(COLD)).toBe(text(CASH));
    expect(text(COLD)).not.toMatch(/\d/);
    await press(get(`old-balance-${COLD}`));
    expect(leaks(document, ['123456.5'])).toEqual([]);
    expect(find('balance-age').exists()).toBe(false);
  });

  it('asks to show them before writing down an amount nobody can see', async () => {
    hidden.value = true;
    await open();
    await begin(COLD);
    await press(get('balance-unchanged'));
    expect(revealed).toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(whose()).toBe('Cold');
  });
});

describe('the list of accounts', () => {
  const total = () => get('capital-total').text();
  const page = AccountsPage as unknown as typeof Screen;

  it('says beside an old balance when it was updated, and nothing beside the rest', async () => {
    await open({ screen: page });
    const said = body()
      .findAll('[data-testid="account-row-old"]')
      .map((e) => e.text());
    expect(said.sort()).toEqual([
      'обновлён 46 дней назад',
      'обновлён 63 дня назад',
      'обновлён 88 дней назад',
    ]);
    expect(line().exists()).toBe(true);
  });

  it('says no age while amounts are hidden', async () => {
    hidden.value = true;
    await open({ screen: page });
    expect(find('account-row-old').exists()).toBe(false);
  });

  it('counts the same total however old the balances are', async () => {
    await open({ screen: page });
    const old = total();
    await reread(rows.map((r) => ({ ...r, balanceDeclaredAt: ago(0), balanceRecordedAt: ago(0) })));
    expect(line().exists()).toBe(false);
    expect(total()).toBe(old);
  });
});
