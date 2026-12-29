import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { queueStuck } from '../src/shared/api/offline-write.js';
import { SilentWriteError } from '../src/shared/api/write-time.js';
import { onlineManager, QueryClient } from '@tanstack/vue-query';
import { bindAmountPrivacy, Toaster } from '@magermoney/ui';
import { leaks } from '@magermoney/ui/test/leaks';
import { defaultQueryOptions } from '../src/app/query.js';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import AccountsPage from '../src/modules/accounts/ui/AccountsPage.vue';
import OldBalances from '../src/modules/accounts/ui/OldBalances.vue';
import RecordBalanceSheet from '../src/modules/accounts/ui/RecordBalanceSheet.vue';
import { DOUBLE_TAP_MS } from '../src/shared/layout/double-tap.js';
import { NoAnswerError } from '../src/shared/api/read-time.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';
import { typedBody } from './fixtures/typed-body.js';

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
/** What the accounts are answered with in place of `rows`, and how many times they were asked for. */
let reading: (() => Response | Promise<Response>) | undefined;
let reads: number;
/** What a delete is answered with in place of 204, and which entries it was asked for. */
let refusal: (() => Response | Promise<Response>) | undefined;
let deleted: string[];
/** The accounts as they were before each entry. */
let journal: Map<string, Row>;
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
  answer = reading = refusal = undefined;
  reads = 0;
  deleted = [];
  journal = new Map();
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
/** Taps one after another in one place, with this much between them. */
const tap = async (
  target: Pick<DOMWrapper<Element>, 'element' | 'trigger'>,
  after: number,
  x = 100,
) => {
  clock += after;
  const at = { bubbles: true, cancelable: true, isPrimary: true, clientX: x, clientY: 100 };
  target.element.dispatchEvent(new PointerEvent('pointerdown', at));
  await target.trigger('click', { detail: 1 });
  await settle();
};
const save = () => press(body().get('[data-slot="quick-action-confirm"]'));

const write = async (id: string, init: RequestInit) => {
  const input = typedBody(init.body) as { amount: string };
  sent.push({ id, body: input, key: new Headers(init.headers).get('idempotency-key') });
  const refused = await answer?.();
  if (refused) return refused;
  const now = NOW.toISOString();
  const entry = crypto.randomUUID();
  journal.set(
    entry,
    rows.find((r) => r.id === id)!,
  );
  rows = rows.map((r) =>
    r.id === id
      ? { ...r, balance: input.amount, balanceRecordedAt: now, balanceDeclaredAt: now }
      : r,
  );
  return json(
    {
      id: entry,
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
const takeBack = async (entry: string) => {
  deleted.push(entry);
  const refused = await refusal?.();
  if (refused) return refused;
  const before = journal.get(entry)!;
  rows = rows.map((r) => (r.id === before.id ? before : r));
  return new Response(null, { status: 204 });
};
const read = () => {
  reads += 1;
  return reading ? reading() : json(rows);
};
const fetch = apiOf((path, init) => {
  const entry = /^\/balances\/([^/]+)$/.exec(path);
  if (entry && init?.method === 'DELETE') return takeBack(entry[1]!);
  const post = /^\/accounts\/([^/]+)\/balances$/.exec(path);
  if (post && init?.method === 'POST') return write(post[1]!, init);
  return path === '/accounts' ? read() : undefined;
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

  it('says that the round may be left at any time', async () => {
    await open();
    await begin(COLD);
    expect(get('recorded-line').text()).toBe(ru.accounts.old.leave);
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
    expect(get('balance-next').text()).toBe('Следующий счёт: Cash');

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
      { id: COLD, body: { amount: '123456.5', note: null, activeAt: NOW.toISOString() } },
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

  describe('a series of taps in one place', () => {
    it('answers for one account, however long it goes on', async () => {
      await open();
      await begin(COLD);
      await tap(get('balance-unchanged'), 1000);
      expect(whose()).toBe('Deposit');
      for (let i = 0; i < 12; i++) await tap(get('balance-unchanged'), 100);
      expect(sent.map((s) => s.id)).toEqual([COLD]);
      expect(whose()).toBe('Deposit');
      /* The next tap by itself is an answer, no later than it was before. */
      await tap(get('balance-unchanged'), DOUBLE_TAP_MS);
      expect(sent.map((s) => s.id)).toEqual([COLD, DEPOSIT]);
    });

    it('passes one account over', async () => {
      await open();
      await begin(COLD);
      await tap(get('balance-skip'), 1000);
      for (let i = 0; i < 12; i++) await tap(get('balance-skip'), 100);
      expect(whose()).toBe('Deposit');
      await tap(get('balance-skip'), DOUBLE_TAP_MS);
      expect(whose()).toBe('Cash');
    });

    it('goes on from the list into the sheet that has opened over it', async () => {
      await open();
      await list();
      await tap(get(`old-balance-${COLD}`), 1000);
      for (let i = 0; i < 12; i++) await tap(get('balance-unchanged'), 100);
      expect(sent).toEqual([]);
      await tap(get('balance-unchanged'), DOUBLE_TAP_MS);
      expect(sent.map((s) => s.id)).toEqual([COLD]);
    });

    it('ends where the finger goes to another place', async () => {
      await open();
      await begin(COLD);
      await tap(get('balance-unchanged'), 1000);
      for (let i = 0; i < 4; i++) await tap(get('balance-unchanged'), 100);
      await tap(get('balance-skip'), 100, 20);
      expect(whose()).toBe('Cash');
    });

    it('is nothing to a typed amount', async () => {
      await open();
      await begin(COLD);
      await amount().setValue('5');
      const confirm = body().get('[data-slot="quick-action-confirm"]');
      await tap(confirm, 1000);
      expect(whose()).toBe('Deposit');
      await amount().setValue('6');
      await tap(confirm, 200);
      expect(sent.map((s) => [s.id, s.body['amount']])).toEqual([
        [COLD, '5'],
        [DEPOSIT, '6'],
      ]);
    });

    /* A screen reader presses with no finger on the screen, and a key is a press of its own. */
    it.each([
      ['a key', () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))],
      ['a screen reader', () => (clock += 1000)],
    ])('does not hold %s, which waits as long as it did', async (_, before) => {
      await open();
      await begin(COLD);
      await tap(get('balance-unchanged'), 1000);
      for (let i = 0; i < 4; i++) await tap(get('balance-unchanged'), 100);
      before();
      await get('balance-unchanged').trigger('click');
      await settle();
      expect(sent.map((s) => s.id)).toEqual([COLD, DEPOSIT]);
    });
  });

  describe('an account that goes to the archive while the round stands at it', () => {
    const archive = (id: string) =>
      (rows = rows.map((r) => (r.id === id ? { ...r, archivedAt: ago(0) } : r)));
    const why = ru.accounts.old.archived;
    const confirm = () => body().get('[data-slot="quick-action-confirm"]');

    it('is told of, takes no balance, and is passed over', async () => {
      await open();
      await begin(DEPOSIT);
      await amount().setValue('5');
      await reread(archive(DEPOSIT));
      expect(whose()).toBe('Deposit');
      expect(sheet().text()).toContain(why);
      expect(confirm().attributes('disabled')).toBeDefined();
      expect(
        sheet()
          .get(`#${confirm().attributes('aria-describedby')}`)
          .text(),
      ).toBe(why);
      await amount().trigger('keydown', { key: 'Enter' });
      await amount().setValue('');
      expect(get('balance-unchanged').attributes('aria-disabled')).toBe('true');
      await press(get('balance-unchanged'));
      expect(sent).toEqual([]);
      await press(get('balance-skip'));
      expect(whose()).toBe('Cash');
      expect(sheet().text()).not.toContain(why);
      await press(get('balance-unchanged'));
      expect(sent.map((s) => s.id)).toEqual([CASH]);
    });

    it('is found out by the check before «it has not changed»', async () => {
      await open();
      await begin(DEPOSIT);
      archive(DEPOSIT);
      await press(get('balance-unchanged'));
      expect(sent).toEqual([]);
      expect(sheet().text()).toContain(why);
      expect(get('balance-check').text()).toBe('');
    });

    /* A typed amount is not checked first: the server is who says it, and once is enough. */
    it('is told of when the server refuses, also before the accounts are read again', async () => {
      await open();
      await begin(DEPOSIT);
      await amount().setValue('5');
      archive(DEPOSIT);
      reading = lost;
      answer = () => json({ code: 'account_archived_meanwhile', message: '' }, 409);
      await save();
      expect(sent.map((s) => s.id)).toEqual([DEPOSIT]);
      expect(whose()).toBe('Deposit');
      expect(sheet().text()).toContain(why);
      expect(body().find('[data-sonner-toast]').exists()).toBe(false);
      expect(amount().element.value).toBe('5');
      expect(confirm().attributes('disabled')).toBeDefined();
      reading = answer = undefined;
      await press(get('balance-skip'));
      expect(whose()).toBe('Cash');
      expect(sheet().text()).not.toContain(why);
    });

    it('takes a balance again once it is back', async () => {
      await open();
      await begin(DEPOSIT);
      const before = rows;
      await reread(archive(DEPOSIT));
      expect(confirm().attributes('disabled')).toBeDefined();
      await reread(before);
      expect(sheet().text()).not.toContain(why);
      await press(get('balance-unchanged'));
      expect(sent.map((s) => s.id)).toEqual([DEPOSIT]);
    });

    /* The list may have seen it in the archive meanwhile, or have missed that altogether. */
    it.each([
      ['has seen it there', true],
      ['never saw it there', false],
    ])(
      'takes what was typed once it is back after a refusal, when the list %s',
      async (_, seen) => {
        await open();
        await begin(DEPOSIT);
        await amount().setValue('5');
        const before = rows;
        archive(DEPOSIT);
        if (!seen) reading = lost;
        answer = () => json({ code: 'account_archived_meanwhile', message: '' }, 409);
        await save();
        expect(sheet().text()).toContain(why);
        expect(confirm().attributes('disabled')).toBeDefined();
        reading = answer = undefined;
        await reread(before);
        expect(whose()).toBe('Deposit');
        expect(sheet().text()).not.toContain(why);
        expect(amount().element.value).toBe('5');
        expect(confirm().attributes('disabled')).toBeUndefined();
        await save();
        expect(sent.map((s) => [s.id, s.body['amount']])).toEqual([
          [DEPOSIT, '5'],
          [DEPOSIT, '5'],
        ]);
        expect(whose()).toBe('Cash');
      },
    );

    /* What this device itself puts into the list is no word of the server. */
    it('stays told of while the server has said nothing new of the accounts', async () => {
      await open();
      await begin(DEPOSIT);
      await amount().setValue('5');
      reading = lost;
      answer = () => json({ code: 'account_archived_meanwhile', message: '' }, 409);
      await save();
      client.setQueryData<Row[]>(['accounts'], (list) => list?.map((r) => ({ ...r })));
      await settle();
      expect(sheet().text()).toContain(why);
      expect(confirm().attributes('disabled')).toBeDefined();
    });

    it('is told of while amounts are hidden too', async () => {
      hidden.value = true;
      await open();
      await begin(DEPOSIT);
      await reread(archive(DEPOSIT));
      expect(sheet().text()).toContain(why);
      expect(leaks(document, ['700200'])).toEqual([]);
    });

    /* The first try may be saved, and the repeat is the same request: under one key it may not differ. */
    it('sends a repeat as the request it was, with the moment of the first press', async () => {
      await open();
      await begin(DEPOSIT);
      await amount().setValue('5');
      answer = () => json({ code: 'internal', message: '' }, 500);
      await save();
      vi.setSystemTime(NOW.getTime() + 60_000);
      answer = undefined;
      await save();
      expect(sent).toHaveLength(2);
      expect(sent[1]).toEqual(sent[0]);
      expect(sent[0]!.body['activeAt']).toBe(NOW.toISOString());
    });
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

/** An answer on its way, for as long as the test says. */
function held(answered: () => Response = () => json(rows)) {
  const waiting: (() => void)[] = [];
  return {
    answer: () =>
      new Promise<Response>((resolve) => {
        waiting.push(() => resolve(answered()));
      }),
    waiting,
    release: async () => {
      waiting.splice(0).forEach((go) => go());
      await settle();
    },
  };
}
const lost = () => Promise.reject(new TypeError('Failed to fetch'));
const change = (id: string, over: Partial<Row>) =>
  (rows = rows.map((r) => (r.id === id ? { ...r, ...over } : r)));
const close = () => press(body().get('[data-slot="quick-action-close"]'));

/** The balance on the screen may be older than the one the server has. */
describe('«it has not changed» is asked of the server first', () => {
  const written = { balanceDeclaredAt: ago(0), balanceRecordedAt: ago(0) };
  it.each([
    ['another tab wrote a balance a second ago', '20', written],
    ['another device wrote a balance', '450', written],
    ['a transfer from another device moved it', '800.5', { balanceRecordedAt: ago(0) }],
  ])('writes nothing when %s, and shows the new one', async (_, balance, over) => {
    await open();
    await begin(CASH);
    expect(get('balance-before').text()).toContain('900');
    change(CASH, { balance, ...over });
    await press(get('balance-unchanged'));
    expect(sent).toEqual([]);
    expect(whose()).toBe('Cash');
    expect(get('balance-before').text()).toContain(balance.replace('.', ','));
    expect(get('balance-check').text()).toBe(ru.accounts.old.moved);
    expect(amount().element.value).toBe('');
    /* What stands there now is another question, and may be answered. */
    await press(get('balance-unchanged'));
    expect(sent.map((s) => [s.id, s.body['amount']])).toEqual([[CASH, balance]]);
  });

  it('does not take an answer that was on its way before the press for the newest one', async () => {
    await open();
    const early = held(() => json(ROWS()));
    reading = early.answer;
    void client.invalidateQueries({ queryKey: ['accounts'] });
    await begin(CASH);
    expect(early.waiting).toHaveLength(1);
    change(CASH, { balance: '800', balanceRecordedAt: ago(0) });
    reading = undefined;
    await press(get('balance-unchanged'));
    await early.release();
    expect(sent).toEqual([]);
    expect(get('balance-before').text()).toContain('800');
  });

  it('writes what stands on the screen once the server has said the same', async () => {
    await open();
    await begin(CASH);
    await reread(change(CASH, { balance: '800', balanceRecordedAt: ago(0) }));
    /* The same amount, written another way. */
    change(CASH, { balance: '800.00' });
    await press(get('balance-unchanged'));
    expect(sent.map((s) => Number(s.body['amount']))).toEqual([800]);
    expect(whose()).toBe('Cold');
  });

  it('shows that it waits, and takes no second press', async () => {
    await open();
    await begin(COLD);
    const late = held();
    reading = late.answer;
    const asked = reads;
    await press(get('balance-unchanged'));
    expect(get('balance-unchanged').attributes('aria-busy')).toBe('true');
    await vi.waitFor(() =>
      expect(get('balance-unchanged').get('[data-slot="button-pending"]').text()).toBe(
        ru.accounts.old.checking,
      ),
    );
    expect(get('balance-check').text()).toBe(ru.accounts.old.checking);
    await press(get('balance-unchanged'));
    expect(reads).toBe(asked + 1);
    expect(sent).toEqual([]);
    reading = undefined;
    await late.release();
    expect(sent.map((s) => s.id)).toEqual([COLD]);
    expect(whose()).toBe('Deposit');
    expect(get('balance-unchanged').text()).toBe(ru.accounts.old.unchanged);
  });

  it.each([
    ['the server refuses', () => json({ code: 'internal', message: '' }, 500)],
    ['nothing answers', lost],
    ['the time any read has is over', () => Promise.reject(new NoAnswerError())],
  ])('writes nothing when %s, says so, and leaves both ways on', async (_, fails) => {
    await open();
    await begin(COLD);
    reading = fails;
    await press(get('balance-unchanged'));
    expect(sent).toEqual([]);
    expect(whose()).toBe('Cold');
    expect(get('balance-check').text()).toBe(ru.accounts.old.unknown);
    expect(get('balance-check').classes()).not.toContain('sr-only');
    /* An amount typed by hand needs no check. */
    await amount().setValue('7');
    expect(get('balance-check').text()).toBe('');
    await amount().setValue('');
    reading = undefined;
    await press(get('balance-unchanged'));
    expect(sent.map((s) => s.body['amount'])).toEqual(['123456.5']);
    expect(whose()).toBe('Deposit');
  });

  it('does not wait for a connection that went during the check', async () => {
    await open({ offline: true });
    await begin(COLD);
    const late = held();
    reading = late.answer;
    await press(get('balance-unchanged'));
    onlineManager.setOnline(false);
    await settle();
    expect(get('balance-check').text()).toBe(ru.accounts.old.unknown);
    await late.release();
    expect(sent).toEqual([]);
    expect(whose()).toBe('Cold');
  });

  it('asks nobody on a device without a network', async () => {
    await open({ offline: true });
    await begin(COLD);
    onlineManager.setOnline(false);
    answer = lost;
    const asked = reads;
    await press(get('balance-unchanged'));
    await vi.waitFor(() => expect(whose()).toBe('Deposit'), { timeout: 8000 });
    expect(reads).toBe(asked);
    expect(get('recorded-line').text()).toContain('Cold');
  }, 15_000);

  it('writes nothing for an account that is gone', async () => {
    await open();
    await begin(COLD);
    rows = rows.filter((r) => r.id !== COLD);
    await press(get('balance-unchanged'));
    expect(sent).toEqual([]);
    expect(sheet().text()).toContain(ru.accounts.balance.accountGone);
  });

  it('does not tell another balance while amounts are hidden', async () => {
    await open();
    await begin(COLD);
    const late = held();
    reading = late.answer;
    await press(get('balance-unchanged'));
    hidden.value = true;
    change(COLD, { balance: '1' });
    await late.release();
    expect(sent).toEqual([]);
    expect(get('balance-check').text()).toBe('');
  });

  describe('an answer that comes when it is no longer waited for', () => {
    const shown = ref(true);
    const Blank = defineComponent({ setup: () => () => h('i') });
    const Locked = defineComponent({
      setup: () => () => h(KeepAlive, null, { default: () => h(shown.value ? Screen : Blank) }),
    }) as unknown as typeof Screen;
    async function pressed() {
      shown.value = true;
      await open({ screen: Locked });
      await begin(COLD);
      const late = held();
      reading = late.answer;
      await press(get('balance-unchanged'));
      reading = undefined;
      return late;
    }

    it('writes nothing after «Skip», and turns no page', async () => {
      const late = await pressed();
      await press(get('balance-skip'));
      expect(whose()).toBe('Deposit');
      expect(get('balance-unchanged').text()).toBe(ru.accounts.old.unchanged);
      await late.release();
      expect(sent).toEqual([]);
      expect(whose()).toBe('Deposit');
      expect(get('balance-check').text()).toBe('');
    });

    it('writes nothing after the sheet is closed, nor in the next round', async () => {
      const late = await pressed();
      await close();
      expect(sheet().exists()).toBe(false);
      await late.release();
      expect(sent).toEqual([]);
      expect(sheet().exists()).toBe(false);

      await begin(COLD);
      const again = held();
      reading = again.answer;
      await press(get('balance-unchanged'));
      reading = undefined;
      await close();
      await begin(COLD);
      await again.release();
      expect(sent).toEqual([]);
      expect(whose()).toBe('Cold');
    });

    it('writes nothing behind the lock', async () => {
      const late = await pressed();
      shown.value = false;
      await settle();
      await late.release();
      expect(sent).toEqual([]);
      shown.value = true;
      await settle();
      expect(whose()).toBe('Cold');
      expect(get('balance-unchanged').text()).toBe(ru.accounts.old.unchanged);
      await press(get('balance-unchanged'));
      expect(sent.map((s) => s.id)).toEqual([COLD]);
    });

    it('writes nothing over an amount typed meanwhile', async () => {
      const late = await pressed();
      await amount().setValue('77');
      await late.release();
      expect(sent).toEqual([]);
      expect(amount().element.value).toBe('77');
      await save();
      expect(sent.map((s) => s.body['amount'])).toEqual(['77']);
    });

    /* A write that patches the list ends the read with the list from before it. */
    it('does not take the end of a cancelled read for an answer', async () => {
      const late = await pressed();
      change(COLD, { balance: '1' });
      await client.cancelQueries({ queryKey: ['accounts'] });
      await settle();
      expect(sent).toEqual([]);
      expect(get('balance-check').text()).toBe(ru.accounts.old.unknown);
      await late.release();
      expect(sent).toEqual([]);
    });
  });
});

const toasts = () =>
  body()
    .findAll('[data-sonner-toast]:not([data-removed="true"])')
    .map((e) => e.text());

/** A toast would lie over the name of the account that is asked about now. */
describe('the record before, while the round goes on', () => {
  const past = () => get('recorded-line');

  it('is told in the sheet with its account, apart from the one asked about', async () => {
    await open();
    await begin(COLD);
    expect(past().text()).toBe(ru.accounts.old.leave);
    await amount().setValue('5');
    await save();
    expect(whose()).toBe('Deposit');
    expect(past().text()).toContain(ru.written.last);
    expect(past().text()).toContain('Cold');
    expect(past().text()).not.toContain('Deposit');
    expect(get('balance-of').element.compareDocumentPosition(past().element)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(toasts().filter((said) => said.includes('Cold'))).toEqual([]);
    await amount().setValue('6');
    await save();
    expect(past().text()).toContain('Deposit');
    expect(past().text()).not.toContain('Cold');
  });

  it('stays while accounts are passed over', async () => {
    await open();
    await begin(COLD);
    await amount().setValue('5');
    await save();
    await press(get('balance-skip'));
    expect(whose()).toBe('Cash');
    expect(past().text()).toContain('Cold');
    expect(find('recorded-undo').exists()).toBe(true);
  });

  it('is taken back there: the account comes round again, and what is typed stays', async () => {
    await open();
    await begin(DEPOSIT);
    await amount().setValue('700300');
    await save();
    expect(whose()).toBe('Cash');
    await amount().setValue('90,5');
    await press(get('recorded-undo'));
    expect(deleted).toEqual([...journal.keys()]);
    expect(past().text()).toContain(ru.written.undone);
    expect(find('recorded-undo').exists()).toBe(false);
    expect(whose()).toBe('Cash');
    expect(amount().element.value).toBe('90,5');

    await save();
    expect(sent.at(-1)).toMatchObject({ id: CASH, body: { amount: '90.5' } });
    expect(whose()).toBe('Deposit');
    expect(get('balance-before').text().replace(/\s/g, '')).toContain('700200');
    await close();
    await list();
    expect(listed()).toEqual(['Cold', 'Deposit']);
  });

  it('gives up a check that was made before it was taken back', async () => {
    await open();
    await begin(COLD);
    await amount().setValue('5');
    await save();
    const late = held();
    reading = late.answer;
    await press(get('balance-unchanged'));
    expect(whose()).toBe('Deposit');
    reading = undefined;
    change(DEPOSIT, { balance: '1' });
    await press(get('recorded-undo'));
    await late.release();
    expect(sent.map((s) => s.id)).toEqual([COLD]);
    expect(whose()).toBe('Deposit');
    expect(get('balance-check').text()).toBe('');
  });

  it('says why it was not taken back, and does not come round again', async () => {
    await open();
    await begin(COLD);
    await amount().setValue('5');
    await save();
    refusal = () => json({ code: 'entry_not_latest', message: '' }, 409);
    await press(get('recorded-undo'));
    expect(past().text()).toContain(ru.written.undoTooLate);
    expect(find('recorded-undo').exists()).toBe(false);
    await press(get('balance-skip'));
    await press(get('balance-skip'));
    expect(sheet().exists()).toBe(false);
  });

  it('is told in a toast once the round is over, the last one alone', async () => {
    await open();
    await begin(COLD);
    await amount().setValue('5');
    await save();
    await amount().setValue('6');
    await save();
    await amount().setValue('7');
    await save();
    expect(sheet().exists()).toBe(false);
    const said = toasts().filter((text) => text.includes(ru.written.title));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('Cash');
    expect(said[0]).toContain(ru.written.undo);
  });

  it('is told in a toast when the round is left, unless it was taken back', async () => {
    await open();
    await begin(COLD);
    await amount().setValue('5');
    await save();
    await press(get('balance-skip'));
    await close();
    expect(toasts().at(-1) ?? '').toMatch(/Cold/);
    await begin(DEPOSIT);
    await amount().setValue('5');
    await save();
    await press(get('recorded-undo'));
    await close();
    expect(toasts().filter((text) => text.includes('Deposit'))).toEqual([]);
  });

  /* A sheet comes up to where toasts are, and that one would lie on the name. */
  it('is no longer told once the next round opens, and a failure is', async () => {
    await open();
    await begin(COLD);
    await amount().setValue('5');
    await save();
    await close();
    expect(toasts().filter((text) => text.includes('Cold'))).toHaveLength(1);
    await begin(DEPOSIT);
    expect(toasts().filter((text) => text.includes('Cold'))).toEqual([]);

    answer = () => json({ code: 'internal', message: '' }, 500);
    await amount().setValue('5');
    await save();
    const failed = () => toasts().filter((text) => text.includes(ru.accounts.balance.failed));
    expect(failed()).toHaveLength(1);
    await close();
    await begin(CASH);
    expect(failed()).toHaveLength(1);
  });

  it('says what came of taking it back when the sheet has closed meanwhile', async () => {
    await open();
    await begin(COLD);
    await amount().setValue('5');
    await save();
    const late = held(() => undefined as never);
    refusal = late.answer;
    await press(get('recorded-undo'));
    expect(get('recorded-undo').attributes('aria-busy')).toBe('true');
    await close();
    await late.release();
    expect(toasts().filter((text) => text.includes(ru.written.undone))).toHaveLength(1);
    await list();
    expect(listed()).toEqual(['Cold', 'Deposit', 'Cash']);
  });

  it('waits on the device in the same place, with nothing to press, until there is a connection', async () => {
    await open({ offline: true });
    await begin(COLD);
    onlineManager.setOnline(false);
    answer = lost;
    await amount().setValue('5');
    await save();
    await vi.waitFor(() => expect(whose()).toBe('Deposit'), { timeout: 8000 });
    expect(past().text()).toContain(ru.written.lastParked);
    expect(past().text()).toContain('Cold');
    expect(find('recorded-undo').exists()).toBe(false);
    expect(toasts().filter((text) => text.includes(ru.offline.saved))).toEqual([]);
    answer = undefined;
    onlineManager.setOnline(true);
    await vi.waitFor(() => expect(past().text()).toBe(ru.accounts.old.leave));
  }, 15_000);

  it('no longer says that it waits once a server that was silent has taken it', async () => {
    await open({ offline: true });
    await begin(COLD);
    answer = () => {
      queueStuck.value = true;
      throw new SilentWriteError();
    };
    await amount().setValue('5');
    await save();
    await vi.waitFor(() => expect(whose()).toBe('Deposit'));
    expect(past().text()).toContain(ru.written.lastParked);
    queueStuck.value = false;
    await settle();
    expect(past().text()).toBe(ru.accounts.old.leave);
    /* The queue asks again a second later: left alone, that request lands in a later test. */
    answer = undefined;
    await vi.waitFor(() => expect(sent).toHaveLength(2), { timeout: 8000 });
    expect(sent[1]).toEqual(sent[0]);
    await settle();
  }, 15_000);

  it('names no amount while amounts are hidden, and asks before it is taken back', async () => {
    await open();
    await begin(COLD);
    await amount().setValue('432100.5');
    await save();
    hidden.value = true;
    await settle();
    expect(past().text()).toContain('Cold');
    expect(leaks(document, ['432100.5'])).toEqual([]);
    await press(get('recorded-undo'));
    expect(revealed).toHaveBeenCalled();
    expect(deleted).toEqual([]);
  });
});

/** What one account was asked and told is not the next one's. */
describe('from one account to the next', () => {
  const recordedAt = () =>
    body().get<HTMLInputElement>('[data-testid="balance-recorded-at"] input');
  const note = () =>
    body().get<HTMLInputElement>(
      '[data-testid="balance-note"] input, [data-testid="balance-note"] textarea',
    );

  it('takes neither the day nor the note along', async () => {
    await open();
    await begin(COLD);
    const today = recordedAt().element.value;
    await amount().setValue('5');
    await recordedAt().setValue('2026-12-20T10:00');
    await note().setValue('Заметка');
    await save();
    expect(sent[0]!.body).toMatchObject({ note: 'Заметка' });
    expect(sent[0]!.body['recordedAt']).toBeDefined();
    expect(whose()).toBe('Deposit');
    expect(recordedAt().element.value).toBe(today);
    expect(note().element.value).toBe('');
    await amount().setValue('6');
    await save();
    expect(sent[1]!.body).toEqual({ amount: '6', note: null, activeAt: NOW.toISOString() });
  });

  it('has a key of its own after «Skip», with the same amount typed again', async () => {
    await open();
    await begin(COLD);
    answer = () => json({ code: 'internal', message: '' }, 500);
    await amount().setValue('5');
    await save();
    await press(get('balance-skip'));
    answer = undefined;
    await amount().setValue('5');
    await save();
    expect(sent.map((s) => s.id)).toEqual([COLD, DEPOSIT]);
    expect(sent[1]!.key).toBeTruthy();
    expect(sent[1]!.key).not.toBe(sent[0]!.key);
  });

  it('leaves a refused day behind', async () => {
    await open();
    await begin(COLD);
    answer = () => json({ code: 'recorded_before_previous', message: '' }, 409);
    await amount().setValue('5');
    await save();
    const field = () => get('balance-recorded-at').text();
    expect(field()).toContain(ru.errors.recordedBeforePrevious);
    await press(get('balance-skip'));
    expect(whose()).toBe('Deposit');
    expect(field()).not.toContain(ru.errors.recordedBeforePrevious);
    answer = undefined;
    await amount().setValue('6');
    await save();
    expect(sent.at(-1)!.id).toBe(DEPOSIT);
  });

  it('leaves behind the question about a record saved before', async () => {
    const asked = ref(COLD);
    const One = defineComponent({
      setup: () => () => h(RecordBalanceSheet, { open: true, round: true, accountId: asked.value }),
    }) as unknown as typeof Screen;
    await open({ screen: One });
    answer = () => json({ code: 'idempotency_key_reused', message: '' }, 422);
    await amount().setValue('5');
    await save();
    expect(find('saved-before').exists()).toBe(true);
    asked.value = DEPOSIT;
    await settle();
    expect(whose()).toBe('Deposit');
    expect(find('saved-before').exists()).toBe(false);
  });

  it('does not turn the page of a new round on the answer of the one before', async () => {
    await open();
    await begin(COLD);
    const late = held(() => undefined as never);
    answer = late.answer;
    await amount().setValue('5');
    await save();
    await close();
    await begin(DEPOSIT);
    await late.release();
    expect(sent.map((s) => s.id)).toEqual([COLD]);
    expect(whose()).toBe('Deposit');
    answer = undefined;
    await amount().setValue('6');
    await save();
    expect(sent.map((s) => s.id)).toEqual([COLD, DEPOSIT]);
    expect(whose()).toBe('Cash');
  });

  it('comes round to what was passed over in the round before', async () => {
    await open();
    await begin(COLD);
    await press(get('balance-skip'));
    await close();
    await begin(DEPOSIT);
    await press(get('balance-skip'));
    expect(whose()).toBe('Cash');
    await press(get('balance-skip'));
    expect(whose()).toBe('Cold');
  });

  /* The amount is typed for the account on the screen: a new answer about it changes nothing. */
  it('writes a typed amount at once, also right after another balance has come', async () => {
    await open();
    await begin(COLD);
    await amount().setValue('5');
    clock += 1000;
    await reread(change(COLD, { balance: '4' }));
    clock += 10;
    await body().get('[data-slot="quick-action-confirm"]').trigger('click');
    await settle();
    expect(sent.map((s) => [s.id, s.body['amount']])).toEqual([[COLD, '5']]);
    /* The second tap of a double one finds an empty field: no reproach for it. */
    clock += 100;
    await body().get('[data-slot="quick-action-confirm"]').trigger('click');
    await settle();
    expect(whose()).toBe('Deposit');
    expect(sheet().text()).not.toContain(ru.accounts.balance.amountRequired);
  });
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

  it('says it from the thirtieth day, as the line does', async () => {
    rows = [row(DAILY, 'Daily', '1', 29), row(CASH, 'Cash', '1', 30)];
    await open({ screen: page });
    expect(
      body()
        .findAll('[data-testid="account-row-old"]')
        .map((e) => e.text()),
    ).toEqual(['обновлён 30 дней назад']);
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
