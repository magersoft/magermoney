import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { h } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import ru from '../src/locales/ru.json';
import { ruPlural } from '../src/app/i18n.js';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { defaultQueryOptions } from '../src/app/query.js';
import AppShell from '../src/shared/layout/AppShell.vue';
import { API_KEY, OWNER_KEY } from '../src/shared/api/use-api.js';
import { UNSAVED_KEY, unsavedWrites, type UnsavedWrite } from '../src/shared/api/unsaved-writes.js';
import { formatMoney } from '../src/shared/money/format.js';
import { UnsavedNotice } from '../src/modules/unsaved/index.js';
import { leaks } from '@magermoney/ui/test/leaks';
import { amountsSwitch, stillClock, wholePage } from './fixtures/hidden-amounts.js';
import { sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, type Fetch } from './fixtures/income-mount.js';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const OWNER = '99999999-9999-4999-8999-999999999999';
const RUB_ACC = '11111111-1111-4111-8111-111111111111';
const TRANSFER = '55555555-5555-4555-8555-555555555555';
const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';
const MADE_AT = Date.parse('2026-09-01T09:31:00.000Z');

const balanceInput = { amount: '1520.40', recordedAt: '2026-09-01T09:30:00.000Z', note: null };
const balance: UnsavedWrite = {
  id: 'w-balance',
  mutationKey: ['accounts', 'record-balance'],
  variables: { ownerId: OWNER, id: RUB_ACC, input: balanceInput, idempotencyKey: KEY },
  status: 409,
  code: 'recorded_before_previous',
  madeAt: MADE_AT,
  refusedAt: MADE_AT + 60_000,
};
const transferRemoval: UnsavedWrite = {
  id: 'w-removal',
  mutationKey: ['transfers', 'delete'],
  variables: { ownerId: OWNER, id: TRANSFER },
  status: 409,
  code: 'transfer_not_latest',
  madeAt: MADE_AT,
  refusedAt: MADE_AT + 60_000,
};
const fromAnOldRelease: UnsavedWrite = {
  id: 'w-old',
  mutationKey: ['accounts', 'retired-write'],
  variables: { ownerId: OWNER, input: { amount: '777' } },
  status: null,
  code: 'unreplayable',
  madeAt: MADE_AT,
  refusedAt: MADE_AT + 60_000,
};

const entryDto = {
  id: '44444444-4444-4444-8444-444444444444',
  accountId: RUB_ACC,
  amount: '1520.40',
  recordedAt: balanceInput.recordedAt,
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
};
/** The account list, and whatever a test answers to the balance it sends. */
const server = (balanceAnswer: () => Response = () => json(entryDto, 201)) =>
  vi.fn(
    apiOf((path, init) => {
      if (path === `/accounts/${RUB_ACC}/balances` && init?.method === 'POST')
        return balanceAnswer();
      if (path === '/accounts') return json([acc(RUB_ACC, 'RUB')]);
      return undefined;
    }),
  );
const balancePosts = (fetch: Fetch) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(
      ([path, init]) => path === `/accounts/${RUB_ACC}/balances` && init?.method === 'POST',
    )
    .map(([, init]) => ({
      key: new Headers(init?.headers).get('idempotency-key'),
      body: JSON.parse(init?.body as string),
    }));

const mounted: { unmount(): void }[] = [];
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount();
  onlineManager.setOnline(true);
  toast.mockClear();
});

/** The shell as the composition root fills it: the notice above whatever screen is open. */
async function openApp(
  writes: UnsavedWrite[],
  fetch: Fetch = server(),
  signedIn: string | null = OWNER,
  /** The list of accounts saved on the device by an earlier visit. */
  saved?: object[],
) {
  const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
  if (saved) qc.setQueryData(['accounts'], saved);
  registerOfflineWrites(qc, { fetch }, () => signedIn);
  qc.setQueryData(UNSAVED_KEY, writes);
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<i />' } },
      { path: '/accounts/:id/edit', component: { template: '<i />' } },
    ],
  });
  await router.push('/');
  await router.isReady();
  const wrapper = mount(AppShell, {
    slots: {
      notice: () => h(UnsavedNotice),
      default: () => h('p', { 'data-testid': 'screen' }, 'screen'),
    },
    global: {
      plugins: [
        [VueQueryPlugin, { queryClient: qc }],
        createI18n({
          legacy: false,
          locale: 'ru',
          pluralRules: { ru: ruPlural },
          messages: { ru },
        }),
        router,
      ],
      provide: {
        [API_KEY as unknown as string]: { fetch },
        [OWNER_KEY as unknown as string]: () => signedIn,
      },
    },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  await flushPromises();
  return { qc, wrapper, router };
}

const body = () => new DOMWrapper(document.body);
const plaque = () => body().find('[data-testid="unsaved-notice"]');
const sheet = () => body().find('[data-testid="unsaved-sheet"]');
const row = (id: string) => body().get(`[data-testid="unsaved-row-${id}"]`);
const action = (id: string, name: 'retry' | 'fix' | 'dismiss') =>
  body().find(`[data-testid="unsaved-${name}-${id}"]`);
async function openList() {
  await plaque().trigger('click');
  await flushPromises();
}
async function until(done: () => boolean, what: string) {
  for (let i = 0; i < 200 && !done(); i++) {
    await new Promise((r) => setTimeout(r, 10));
    await flushPromises();
  }
  if (!done()) throw new Error(`Never happened: ${what}`);
}

describe('putting a refused write right over an old list of accounts', () => {
  const EUR_ACC = '22222222-2222-4222-8222-222222222222';
  const SOURCE = '66666666-6666-4666-8666-666666666666';
  const refused = { status: 409, code: 'x', madeAt: MADE_AT, refusedAt: MADE_AT + 60_000 };
  const inflow = {
    incomeSourceId: SOURCE,
    amount: '500',
    currency: 'EUR',
    receivedOn: '2026-09-01',
    accountId: EUR_ACC,
    note: null,
  };
  const transfer = {
    fromAccountId: RUB_ACC,
    toAccountId: EUR_ACC,
    amountSent: '110',
    amountReceived: '95',
    note: null,
  };
  const source = { ...sourceDto, id: SOURCE, currency: 'EUR' };

  it.each([
    ['inflow', ['inflows', 'create'], '/inflows', inflow],
    ['transfer', ['transfers', 'create'], '/transfers', transfer],
  ])(
    'waits for the account of an %s and sends it whole',
    async (kind, mutationKey, path, input) => {
      const sent: unknown[] = [];
      let arrive!: () => void;
      const list = new Promise<Response>((resolve) => {
        arrive = () => resolve(json([acc(RUB_ACC, 'RUB'), acc(EUR_ACC, 'EUR')]));
      });
      const fetch = apiOf((asked, init) => {
        if (init?.method === 'POST' && asked === path) {
          sent.push(JSON.parse(String(init.body)));
          return json({ code: 'x', message: '' }, 409);
        }
        if (asked === '/accounts') return list;
        return asked === '/income-sources' ? json([source]) : undefined;
      });
      await openApp(
        [
          {
            id: 'w',
            mutationKey,
            variables: { ownerId: OWNER, input, idempotencyKey: KEY },
            ...refused,
          },
        ],
        fetch,
        OWNER,
        [acc(RUB_ACC, 'RUB')],
      );
      await openList();
      await action('w', 'fix').trigger('click');
      await until(() => body().find(`[data-testid="${kind}-form"]`).exists(), 'the form opens');
      const confirm = () => body().get<HTMLButtonElement>('[data-slot="quick-action-confirm"]');
      expect(confirm().element.disabled).toBe(true);
      expect(body().text()).toContain(ru.form.accountsLate);
      arrive();
      await until(() => !confirm().element.disabled, 'the accounts come');
      await confirm().trigger('click');
      await until(() => sent.length > 0, 'it is sent');
      expect(sent).toEqual([input]);
    },
  );
});

describe('the notice of writes that were not saved', () => {
  it('says nothing while every write was saved', async () => {
    await openApp([]);
    expect(plaque().exists()).toBe(false);
    // The region is there before anything is in it, so what appears is announced.
    expect(body().get('[data-testid="unsaved-status"]').attributes('role')).toBe('status');
  });

  it('shows nothing of a list another account left on this device', async () => {
    // The list crosses a restart in IndexedDB; a sign-out that never ran would
    // leave it for whoever signs in next, amounts and account names included.
    await openApp([balance, transferRemoval], server(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(plaque().exists()).toBe(false);
  });

  it('shows nothing before anyone is signed in', async () => {
    await openApp([balance], server(), null);
    expect(plaque().exists()).toBe(false);
  });

  it('counts them above the screen, on every screen', async () => {
    await openApp([balance, transferRemoval, fromAnOldRelease]);
    expect(plaque().text()).toContain('Не сохранились 3 записи');
    const main = body().get('main');
    const screen = main.get('[data-testid="screen"]').element;
    const after = plaque().element.compareDocumentPosition(screen);
    expect(after & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(main.find('[data-testid="screen"]').exists()).toBe(true);
  });

  it('lists each: what it was, what it was about, how much, when and why', async () => {
    await openApp([balance, transferRemoval, fromAnOldRelease]);
    await openList();

    expect(sheet().exists()).toBe(true);
    const made = row('w-balance');
    expect(made.text()).toContain(ru.unsaved.kind.balanceRecord);
    expect(made.text()).toContain('Acc RUB');
    expect(made.text()).toContain(formatMoney('1520.40', 'RUB', 'ru'));
    expect(made.text()).toContain(ru.errors.recordedBeforePrevious);
    expect(action('w-balance', 'fix').exists()).toBe(true);
    expect(action('w-balance', 'retry').exists()).toBe(true);

    const removal = row('w-removal');
    expect(removal.text()).toContain(ru.unsaved.kind.transferDelete);
    expect(removal.text()).toContain(ru.errors.transferNotLatest);
    expect(action('w-removal', 'fix').exists()).toBe(false);
    expect(action('w-removal', 'retry').exists()).toBe(true);

    const old = row('w-old');
    expect(old.text()).toContain(ru.unsaved.kind.unknown);
    expect(old.text()).toContain(ru.unsaved.reason.unreplayable);
    expect(old.text()).not.toContain('777');
    expect(action('w-old', 'fix').exists()).toBe(false);
    expect(action('w-old', 'retry').exists()).toBe(false);
    expect(action('w-old', 'dismiss').exists()).toBe(true);
  });

  it('lets a write go, keeps focus in the list, and closes once nothing is left', async () => {
    const { qc } = await openApp([balance, fromAnOldRelease]);
    await openList();

    // Pressed from the keyboard: the button goes with its card, focus must not go with it.
    const button = action('w-balance', 'dismiss');
    (button.element as HTMLElement).focus();
    await button.trigger('click');
    await flushPromises();
    expect(unsavedWrites(qc).map((w) => w.id)).toEqual(['w-old']);
    expect(document.activeElement).toBe(row('w-old').element);
    expect(plaque().text()).toContain('Не сохранилась 1 запись');

    await action('w-old', 'dismiss').trigger('click');
    await until(() => !sheet().exists(), 'the list closed');
    expect(plaque().exists()).toBe(false);
  });

  it('sends a write again under its own key, and drops it once saved', async () => {
    const fetch = server();
    const { qc } = await openApp([balance], fetch);
    await openList();

    await action('w-balance', 'retry').trigger('click');
    await until(() => unsavedWrites(qc).length === 0, 'the balance was saved');

    expect(balancePosts(fetch)).toEqual([{ key: KEY, body: balanceInput }]);
    expect(plaque().exists()).toBe(false);
  });

  it('says once that a balance’s account is gone, and says it again when it is refused again', async () => {
    const GONE = '77777777-7777-4777-8777-777777777777';
    const onGone = {
      ...balance,
      variables: { ownerId: OWNER, id: GONE, input: balanceInput, idempotencyKey: KEY },
      status: 404,
      code: 'NOT_FOUND',
    };
    const fetch = vi.fn(
      apiOf((path, init) => {
        if (path === `/accounts/${GONE}/balances` && init?.method === 'POST')
          return json({ code: 'NOT_FOUND', message: 'Not found' }, 404);
        if (path === '/accounts') return json([acc(RUB_ACC, 'RUB')]);
        return undefined;
      }),
    );
    const { qc } = await openApp([onGone], fetch);
    await openList();

    expect(row('w-balance').text()).toContain(ru.unsaved.gone.account);
    expect(row('w-balance').text()).not.toContain(ru.unsaved.reason.notFound);

    await action('w-balance', 'retry').trigger('click');
    await until(() => unsavedWrites(qc)[0]?.refusedAt !== onGone.refusedAt, 'the refusal');
    await until(
      () => body().get('[data-testid="unsaved-announce"]').text() !== '',
      'the announcement',
    );
    expect(body().get('[data-testid="unsaved-announce"]').text()).toContain(
      ru.unsaved.gone.account,
    );
  });

  it('keeps a write the server refuses again, with the new reason, and says so', async () => {
    const fetch = server(() =>
      json({ code: 'recorded_in_future', message: 'Recorded in the future' }, 409),
    );
    const { qc } = await openApp([balance], fetch);
    await openList();

    await action('w-balance', 'retry').trigger('click');
    await until(() => unsavedWrites(qc)[0]?.code === 'recorded_in_future', 'the refusal');

    expect(row('w-balance').text()).toContain(ru.errors.recordedInFuture);
    expect(body().get('[data-testid="unsaved-announce"]').text()).toContain(
      ru.errors.recordedInFuture,
    );
    expect(action('w-balance', 'retry').attributes('disabled')).toBeUndefined();
  });

  it('puts a balance right in its own form, under the key it had, and lets the refused one go', async () => {
    const fetch = server();
    const { qc } = await openApp([balance], fetch);
    await openList();

    await action('w-balance', 'fix').trigger('click');
    await until(
      () => body().find('[data-slot="quick-action-sheet"]').exists() && !sheet().exists(),
      'the balance form took the list’s place',
    );
    await body().get('[data-slot="quick-action-confirm"]').trigger('click');
    await until(() => unsavedWrites(qc).length === 0, 'the refused balance was let go');

    const [sent] = balancePosts(fetch);
    expect(sent?.body).toEqual(balanceInput);
    expect(sent?.key).toBe(KEY);
  });

  it('opens a refused edit of an account in the account’s own form', async () => {
    const edit: UnsavedWrite = {
      ...balance,
      id: 'w-edit',
      mutationKey: ['accounts', 'update'],
      variables: { ownerId: OWNER, id: RUB_ACC, input: { name: 'Карман' } },
      code: 'full_card_number',
    };
    const { qc, router } = await openApp([edit]);
    await openList();
    expect(row('w-edit').text()).toContain(ru.errors.fullCardNumber);
    await action('w-edit', 'fix').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(`/accounts/${RUB_ACC}/edit?unsaved=w-edit`);
    expect(sheet().exists()).toBe(false);
    // Still kept: the form lets it go once its own write is sent.
    expect(unsavedWrites(qc)).toHaveLength(1);
  });

  it('keeps the refused write when the form is closed without saving', async () => {
    const { qc } = await openApp([balance]);
    await openList();
    await action('w-balance', 'fix').trigger('click');
    await until(() => body().find('[data-slot="quick-action-sheet"]').exists(), 'the form');

    await body().get('[data-slot="quick-action-sheet"]').trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(unsavedWrites(qc).map((w) => w.id)).toEqual(['w-balance']);
  });

  describe('while amounts are hidden', () => {
    const ask = vi.fn();
    const holding = (amount: string, note: string | null): UnsavedWrite => ({
      ...balance,
      variables: { ...(balance.variables as object), input: { ...balanceInput, amount, note } },
    });
    const only = (id: string) => (qc: QueryClient) =>
      unsavedWrites(qc)
        .map((w) => w.id)
        .join() === id;
    const refusedOver = (code: string): UnsavedWrite => ({ ...balance, id: `w-${code}`, code });
    afterEach(() => ask.mockReset());

    it('keeps the count and the list, the same for any amounts', async () => {
      stillClock();
      amountsSwitch(true, ask);
      const pages = new Set<string>();
      for (const [amount, note] of [
        ['1234567', 'было 7654321'],
        ['-7654321.5', null],
        ['0', 'x'],
      ] as const) {
        await openApp([holding(amount, note), transferRemoval]);
        expect(plaque().text()).toContain('Не сохранились 2 записи');
        await openList();
        expect(leaks(document, ['1234567', '7654321'])).toEqual([]);
        expect(row('w-balance').text()).toContain('Сумма скрыта, RUB');
        pages.add(wholePage());
        for (const w of mounted.splice(0)) w.unmount();
        document.body.innerHTML = '';
      }
      expect(pages.size).toBe(1);
    });

    it('neither sends again nor lets go before amounts are shown', async () => {
      const hidden = amountsSwitch(true, ask);
      const fetch = server();
      const { qc } = await openApp([balance, transferRemoval], fetch);
      await openList();
      await action('w-balance', 'retry').trigger('click');
      await action('w-balance', 'dismiss').trigger('click');
      await flushPromises();
      expect(ask).toHaveBeenCalledTimes(2);
      expect(balancePosts(fetch)).toEqual([]);
      expect(unsavedWrites(qc)).toHaveLength(2);

      hidden.value = false;
      await flushPromises();
      expect(balancePosts(fetch)).toEqual([]);
      await action('w-balance', 'retry').trigger('click');
      await until(() => only('w-removal')(qc), 'the balance was saved');
      expect(balancePosts(fetch)).toEqual([{ key: KEY, body: balanceInput }]);
    });

    it('does not stop or repeat a write already being sent again', async () => {
      const hidden = amountsSwitch(false, ask);
      let answer!: (r: Response) => void;
      const base = server();
      const fetch = vi.fn((path: string, init?: RequestInit) =>
        init?.method === 'POST'
          ? new Promise<Response>((resolve) => (answer = resolve))
          : base(path, init),
      );
      const { qc } = await openApp([balance, fromAnOldRelease], fetch);
      await openList();
      await action('w-balance', 'retry').trigger('click');
      await until(() => balancePosts(fetch).length === 1, 'the write went out');
      hidden.value = true;
      await flushPromises();
      expect(plaque().text()).toContain('Не сохранились 2 записи');
      hidden.value = false;
      await flushPromises();
      hidden.value = true;
      answer(json(entryDto, 201));
      await until(() => only('w-old')(qc), 'the write was let go');
      expect(balancePosts(fetch)).toHaveLength(1);
      expect(plaque().text()).toContain('Не сохранилась 1 запись');
      expect(document.activeElement).toBe(row('w-old').element);
    });

    it('opens the form to put it right on the draft, hidden, and sends nothing', async () => {
      const hidden = amountsSwitch(true, ask);
      const fetch = server();
      const { qc } = await openApp([holding('1234567', 'было 7654321')], fetch);
      await openList();
      await action('w-balance', 'fix').trigger('click');
      await until(() => body().find('[data-slot="quick-action-sheet"]').exists(), 'the form');
      expect(leaks(document, ['1234567', '7654321'])).toEqual([]);
      await body().get('[data-slot="quick-action-confirm"]').trigger('click');
      expect(balancePosts(fetch)).toEqual([]);
      expect(unsavedWrites(qc)).toHaveLength(1);
      hidden.value = false;
      await flushPromises();
      await body().get('[data-slot="quick-action-confirm"]').trigger('click');
      await until(() => unsavedWrites(qc).length === 0, 'the refused balance was let go');
      expect(balancePosts(fetch).map((p) => p.body)).toEqual([
        { ...balanceInput, amount: '1234567', note: 'было 7654321' },
      ]);
    });

    it('does not say that a refusal was over money running out', async () => {
      const hidden = amountsSwitch(true, ask);
      await openApp([refusedOver('INSUFFICIENT_FUNDS'), refusedOver('non_positive_amount')]);
      await openList();
      expect(sheet().text()).not.toContain(ru.errors.insufficientFunds);
      expect(sheet().text()).not.toContain(ru.errors.nonPositiveAmount);
      expect(sheet().text()).toContain(ru.errors.amountsHidden);
      hidden.value = false;
      await flushPromises();
      expect(sheet().text()).toContain(ru.errors.insufficientFunds);
    });

    it('takes the reason out of the live region too, when they are hidden after the refusal', async () => {
      const hidden = amountsSwitch(false, ask);
      const said = () => body().get('[data-testid="unsaved-announce"]').text();
      await openApp(
        [balance],
        server(() => json({ code: 'INSUFFICIENT_FUNDS', message: 'no' }, 422)),
      );
      await openList();
      await action('w-balance', 'retry').trigger('click');
      await until(() => said().includes(ru.errors.insufficientFunds), 'the refusal is said');

      hidden.value = true;
      await flushPromises();
      expect(sheet().html()).not.toContain(ru.errors.insufficientFunds);
      expect(said()).toBe('');
      hidden.value = false;
      await flushPromises();
      expect(said()).toBe('');
    });
  });
});
