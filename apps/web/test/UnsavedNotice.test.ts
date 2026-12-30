import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { h } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import ru from '../src/locales/ru.json';
import refusals from '../src/locales/unsaved.ru.json';
import { ruPlural } from '../src/app/i18n.js';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { defaultQueryOptions } from '../src/app/query.js';
import AppShell from '../src/shared/layout/AppShell.vue';
import { clearClientCaches } from '../src/shared/cache/client-caches.js';
import { API_KEY, OWNER_KEY } from '../src/shared/api/use-api.js';
import { waitedLong } from '../src/shared/api/use-write-wait.js';
import { UNSAVED_KEY, unsavedWrites, type UnsavedWrite } from '../src/shared/api/unsaved-writes.js';
import { formatTime } from '../src/shared/dates/format.js';
import { formatMoney } from '../src/shared/money/format.js';
import { UnsavedNotice } from '../src/modules/unsaved/index.js';
import { leaks } from '@magermoney/ui/test/leaks';
import { amountsSwitch, stillClock, wholePage } from './fixtures/hidden-amounts.js';
import { sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, type Fetch } from './fixtures/income-mount.js';
import { typedBody } from './fixtures/typed-body.js';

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
const server = (balanceAnswer: () => Response | Promise<Response> = () => json(entryDto, 201)) =>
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
      body: typedBody(init?.body),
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
  await vi.dynamicImportSettled();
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
          sent.push(typedBody(init.body));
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

/**
 * The list on the device may be older than what a write names. «Удалён» beside a
 * button that throws the write away is said only after the server has said it.
 */
describe('a record the list on the device does not know', () => {
  const NEW_ACC = '22222222-2222-4222-8222-222222222222';
  const NEW_SOURCE = '66666666-6666-4666-8666-666666666666';
  const KINDS = {
    'a new balance': [['accounts', 'record-balance'], { id: NEW_ACC, input: balanceInput }],
    'a corrected balance': [
      ['accounts', 'edit-balance'],
      { accountId: NEW_ACC, entryId: entryDto.id, input: { amount: '5' } },
    ],
    'a deleted balance': [
      ['accounts', 'delete-balance'],
      { accountId: NEW_ACC, entryId: entryDto.id },
    ],
    'an edited account': [['accounts', 'update'], { id: NEW_ACC, input: { name: 'Новое' } }],
    'a transfer': [
      ['transfers', 'create'],
      { input: { fromAccountId: RUB_ACC, toAccountId: NEW_ACC, amountSent: '110' } },
    ],
    'an inflow': [
      ['inflows', 'create'],
      { input: { incomeSourceId: NEW_SOURCE, amount: '500', accountId: NEW_ACC } },
    ],
  } as const satisfies Record<string, readonly [readonly string[], object]>;
  const kinds = Object.keys(KINDS) as (keyof typeof KINDS)[];
  const write = (kind: keyof typeof KINDS): UnsavedWrite => ({
    id: 'w',
    mutationKey: KINDS[kind][0],
    variables: { ownerId: OWNER, idempotencyKey: KEY, ...KINDS[kind][1] },
    status: 409,
    code: 'transfer_not_latest',
    madeAt: MADE_AT,
    refusedAt: MADE_AT + 60_000,
  });
  const list = (kind: string) => (kind === 'an inflow' ? '/income-sources' : '/accounts');
  const fresh = (kind: string) =>
    kind === 'an inflow'
      ? [{ ...sourceDto, id: NEW_SOURCE, name: 'Новая работа' }]
      : [acc(RUB_ACC, 'RUB'), acc(NEW_ACC, 'RUB', { name: 'Новый счёт' })];
  const name = (kind: string) => (kind === 'an inflow' ? 'Новая работа' : 'Новый счёт');
  const problem = (kind: string) =>
    body().find(`[data-testid="unsaved-${kind === 'an inflow' ? 'sources' : 'accounts'}-problem"]`);
  const saysGone = () =>
    Object.values(refusals.unsaved.gone).some((words) => row('w').text().includes(words));

  /** The list is open over an old answer; the test gives the next one, to every try there is. */
  async function openOver(kind: keyof typeof KINDS, saved = [acc(RUB_ACC, 'RUB')]) {
    const waiting: ((answer: Response) => void)[] = [];
    let now: (() => Response) | undefined;
    const fetch = apiOf((path) => {
      if (path !== list(kind)) return undefined;
      return now ? now() : new Promise<Response>((r) => waiting.push(r));
    });
    await openApp([write(kind)], fetch, OWNER, saved);
    await openList();
    await until(() => waiting.length > 0, 'the list is asked for');
    return async (answer: () => Response) => {
      now = answer;
      for (const give of waiting.splice(0)) give(answer());
      await flushPromises();
    };
  }

  it.each(kinds)('does not call %s homeless while the answer is on its way', async (kind) => {
    const answer = await openOver(kind);
    expect(saysGone()).toBe(false);
    expect(row('w').text()).not.toContain(name(kind));
    await answer(() => json(fresh(kind)));
    await until(() => row('w').text().includes(name(kind)), 'it is named');
    expect(saysGone()).toBe(false);
  });

  it.each(kinds)('does not call %s homeless after an error, and asks again', async (kind) => {
    const answer = await openOver(kind);
    await answer(() => json({ code: 'INTERNAL', message: '' }, 500));
    await until(() => problem(kind).exists(), 'it says that the list did not come');
    expect(saysGone()).toBe(false);
    await answer(() => json(fresh(kind)));
    expect(row('w').text()).not.toContain(name(kind));
    await problem(kind).get('[data-testid="route-reload"]').trigger('click');
    await until(() => row('w').text().includes(name(kind)), 'it is named');
    expect(saysGone()).toBe(false);
    await until(() => !problem(kind).exists(), 'and there is no trouble any more');
  });

  it.each(kinds)('says that %s has lost its own once the server has', async (kind) => {
    const answer = await openOver(kind);
    await answer(() => json(kind === 'an inflow' ? [] : [acc(RUB_ACC, 'RUB')]));
    await until(saysGone, 'it says so');
    expect(problem(kind).exists()).toBe(false);
  });

  it('says nothing of a list no write needs', async () => {
    const fetch = apiOf((path) =>
      path === '/income-sources' ? json({ code: 'INTERNAL', message: '' }, 500) : undefined,
    );
    await openApp([write('a transfer')], fetch, OWNER, [acc(RUB_ACC, 'RUB')]);
    await openList();
    await flushPromises();
    expect(problem('an inflow').exists()).toBe(false);
  });
});

describe('an edit of a record that was changed elsewhere (ADR 0031)', () => {
  /* The tab remembers what it has sent. */
  beforeEach(() => clearClientCaches());
  const ENTRY = '44444444-4444-4444-8444-444444444444';
  const now = { ...entryDto, id: ENTRY, amount: '7654321', version: '12' };
  const edit: UnsavedWrite = {
    id: 'w-edit',
    mutationKey: ['accounts', 'edit-balance'],
    variables: {
      ownerId: OWNER,
      accountId: RUB_ACC,
      entryId: ENTRY,
      input: { amount: '1234567' },
      edit: { record: `balances/${ENTRY}`, at: MADE_AT, base: '11', known: [{ amount: '100' }] },
    },
    status: 409,
    code: 'record_changed',
    changed: { now, mine: { amount: '1234567' }, rest: {}, fields: ['amount'], again: [] },
    madeAt: MADE_AT,
    refusedAt: MADE_AT + 60_000,
  };
  const api = () => {
    const sent: { version: string | null; body: unknown }[] = [];
    const fetch = vi.fn(
      apiOf((path, init) => {
        if (path === '/accounts') return json([acc(RUB_ACC, 'RUB')]);
        if (path !== `/balances/${ENTRY}` || init?.method !== 'PATCH') return undefined;
        const body = JSON.parse(String(init.body)) as object;
        sent.push({ version: new Headers(init.headers).get('record-version'), body });
        return json({ ...now, ...body, version: '13' });
      }),
    );
    return { fetch, sent };
  };
  const plain = (text: string) => text.replace(/\s/g, ' ');

  it('shows what is there now beside what the person has, and why it was not saved', async () => {
    await openApp([edit], api().fetch);
    await openList();
    const card = row('w-edit');
    expect(plain(card.get('[data-testid="changed-now"]').text())).toContain('7 654 321');
    expect(plain(card.get('[data-testid="changed-mine"]').text())).toContain('1 234 567');
    expect(card.text()).toContain(ru.errors.recordChanged);
    expect(action('w-edit', 'retry').text()).toBe(ru.form.changed.saveMine);
    expect(action('w-edit', 'dismiss').text()).toBe(ru.form.changed.keepTheirs);
  });

  it('is written over the value it was shown beside', async () => {
    const { fetch, sent } = api();
    const { qc } = await openApp([edit], fetch);
    await openList();
    await action('w-edit', 'retry').trigger('click');
    await until(() => unsavedWrites(qc).length === 0, 'the card went');
    expect(sent).toEqual([{ version: '12', body: { amount: '1234567' } }]);
  });

  it('is let go of with nothing sent', async () => {
    const { fetch, sent } = api();
    const { qc } = await openApp([edit], fetch);
    await openList();
    await action('w-edit', 'dismiss').trigger('click');
    expect(unsavedWrites(qc)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('sends what nobody else has changed when the present one stays', async () => {
    const { fetch, sent } = api();
    const mine = { amount: '1234567', note: 'моё' };
    const both = { ...edit, changed: { ...edit.changed!, mine, rest: { note: 'моё' } } };
    const { qc } = await openApp([both], fetch);
    await openList();
    expect(row('w-edit').text()).toContain(ru.form.changed.rest);
    await action('w-edit', 'dismiss').trigger('click');
    await until(() => unsavedWrites(qc).length === 0, 'the card went');
    expect(sent).toEqual([{ version: '12', body: { note: 'моё' } }]);
  });

  it('keeps the card, with what is left of it, when the rest is refused', async () => {
    const both = { ...edit, changed: { ...edit.changed!, rest: { note: 'моё' } } };
    const { qc } = await openApp(
      [both],
      apiOf((path, init) => {
        if (path === '/accounts') return json([acc(RUB_ACC, 'RUB')]);
        return init?.method === 'PATCH'
          ? json({ code: 'entry_not_latest', message: '' }, 409)
          : undefined;
      }),
    );
    await openList();
    await action('w-edit', 'dismiss').trigger('click');
    await until(() => unsavedWrites(qc)[0]?.code === 'entry_not_latest', 'it was refused');
    expect(unsavedWrites(qc)[0]!.variables).toMatchObject({ input: { note: 'моё' } });
  });

  it('of an inflow that went to another account opens its form to enter what reached it', async () => {
    const INFLOW = '55555555-5555-4555-8555-555555555555';
    const there = {
      id: INFLOW,
      version: '12',
      incomeSourceId: '66666666-6666-4666-8666-666666666666',
      amount: '1000',
      currency: 'USD',
      receivedOn: '2026-09-01',
      realisedRateToUsd: null,
      accountId: RUB_ACC,
      creditedAmount: '90000',
      realisedRate: '90',
      note: null,
    };
    const sent: unknown[] = [];
    const fetch = vi.fn(
      apiOf((path, init) => {
        if (path === '/accounts') return json([acc(RUB_ACC, 'RUB')]);
        if (path !== `/inflows/${INFLOW}` || init?.method !== 'PATCH') return undefined;
        sent.push(new Headers(init.headers).get('record-version'), JSON.parse(String(init.body)));
        return json({ ...there, ...JSON.parse(String(init.body)), version: '13' });
      }),
    );
    const card: UnsavedWrite = {
      ...edit,
      id: 'w-inflow',
      mutationKey: ['inflows', 'update'],
      variables: {
        ownerId: OWNER,
        id: INFLOW,
        input: { amount: '1100', creditedAmount: '900' },
        accountIds: [RUB_ACC],
        edit: { record: `inflows/${INFLOW}`, at: MADE_AT, base: '11', known: [there] },
      },
      changed: {
        now: there,
        mine: { amount: '1100' },
        rest: {},
        fields: ['amount', 'accountId', 'creditedAmount'],
        again: ['creditedAmount'],
      },
    };
    const { qc } = await openApp([card], fetch);
    await openList();
    await flushPromises();
    expect(plain(row('w-inflow').text())).toContain('RUB');
    expect(row('w-inflow').text()).toContain(ru.form.changed.again);
    /* There is nothing to send yet. */
    expect(body().find('[data-testid="unsaved-retry-w-inflow"]').exists()).toBe(false);
    await action('w-inflow', 'fix').trigger('click');
    await flushPromises();
    const reached = body().get<HTMLInputElement>('[data-testid="inflow-credited"] input');
    expect(reached.element.value).toBe('');
    /* The person is taken to what they came for, and it says that it is missing. */
    await until(() => document.activeElement === reached.element, 'the cursor in what arrived');
    expect(reached.attributes('aria-invalid')).toBe('true');
    expect(
      plain(body().get<HTMLInputElement>('[data-slot="quick-action-amount"] input').element.value),
    ).toBe('1 100');
    await reached.setValue('99000');
    await body().get('[data-slot="quick-action-confirm"]').trigger('click');
    await until(() => unsavedWrites(qc).length === 0, 'the card went');
    expect(sent).toEqual(['12', { amount: '1100', creditedAmount: '99000' }]);
  });

  /** Deleted with no connection when it said 1 234 567 (TASK-175). */
  const deletion: UnsavedWrite = {
    ...edit,
    id: 'w-delete',
    mutationKey: ['accounts', 'delete-balance'],
    variables: {
      ownerId: OWNER,
      accountId: RUB_ACC,
      entryId: ENTRY,
      edit: {
        record: `balances/${ENTRY}`,
        at: MADE_AT,
        base: '11',
        known: [{ ...now, amount: '1234567', version: '11' }],
      },
    },
  };
  const deletes = () => {
    const sent: (string | null)[] = [];
    const fetch = vi.fn(
      apiOf((path, init) => {
        if (path === '/accounts') return json([acc(RUB_ACC, 'RUB')]);
        if (path !== `/balances/${ENTRY}` || init?.method !== 'DELETE') return undefined;
        sent.push(new Headers(init.headers).get('record-version'));
        return new Response(null, { status: 204 });
      }),
    );
    return { fetch, sent };
  };

  it('of a deletion says that it is still there, what it is and what it was', async () => {
    await openApp([deletion], deletes().fetch);
    await openList();
    const card = row('w-delete');
    expect(card.text()).toContain(ru.errors.deleteChanged);
    expect(plain(card.get('[data-testid="changed-now"]').text())).toContain('7 654 321');
    expect(plain(card.get('[data-testid="changed-mine"]').text())).toContain('1 234 567');
    expect(card.findAll('dt').map((dt) => dt.text())).toEqual(['Сейчас', 'Было']);
    expect(action('w-delete', 'retry').text()).toBe(refusals.unsaved.action.delete);
    expect(action('w-delete', 'dismiss').text()).toBe(refusals.unsaved.action.keep);
  });

  it('is deleted over the value they were shown', async () => {
    const { fetch, sent } = deletes();
    const { qc } = await openApp([deletion], fetch);
    await openList();
    await action('w-delete', 'retry').trigger('click');
    await until(() => unsavedWrites(qc).length === 0, 'the card went');
    expect(sent).toEqual(['12']);
  });

  it('is kept with nothing sent', async () => {
    const { fetch, sent } = deletes();
    const { qc } = await openApp([deletion], fetch);
    await openList();
    await action('w-delete', 'dismiss').trigger('click');
    expect(unsavedWrites(qc)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('says nothing of either amount while they are hidden', async () => {
    amountsSwitch(true);
    await openApp([edit, deletion], api().fetch);
    await openList();
    expect(row('w-edit').findAll('[data-testid^="changed-"]').length).toBeGreaterThan(1);
    expect(row('w-delete').findAll('[data-testid^="changed-"]').length).toBeGreaterThan(1);
    expect(leaks(document, ['7654321', '1234567'])).toEqual([]);
    amountsSwitch();
  });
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
    expect(made.text()).toContain(refusals.unsaved.kind.balanceRecord);
    expect(made.text()).toContain('Acc RUB');
    expect(made.text()).toContain(formatMoney('1520.40', 'RUB', 'ru'));
    expect(made.text()).toContain(ru.errors.recordedBeforePrevious);
    expect(action('w-balance', 'fix').exists()).toBe(true);
    expect(action('w-balance', 'retry').exists()).toBe(true);

    const removal = row('w-removal');
    expect(removal.text()).toContain(refusals.unsaved.kind.transferDelete);
    expect(removal.text()).toContain(ru.errors.transferNotLatest);
    expect(action('w-removal', 'fix').exists()).toBe(false);
    expect(action('w-removal', 'retry').exists()).toBe(true);

    const old = row('w-old');
    expect(old.text()).toContain(refusals.unsaved.kind.unknown);
    expect(old.text()).toContain(refusals.unsaved.reason.unreplayable);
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

  it('is told of as a long wait while a write is sent again', async () => {
    await openApp(
      [balance],
      server(() => new Promise<Response>(() => undefined)),
    );
    await openList();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    await action('w-balance', 'retry').trigger('click');
    vi.advanceTimersByTime(13_000);
    expect(waitedLong.value).toBe(true);
    vi.useRealTimers();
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

    expect(row('w-balance').text()).toContain(refusals.unsaved.gone.account);
    expect(row('w-balance').text()).not.toContain(refusals.unsaved.reason.notFound);

    await action('w-balance', 'retry').trigger('click');
    await until(() => unsavedWrites(qc)[0]?.refusedAt !== onGone.refusedAt, 'the refusal');
    await until(
      () => body().get('[data-testid="unsaved-announce"]').text() !== '',
      'the announcement',
    );
    expect(body().get('[data-testid="unsaved-announce"]').text()).toContain(
      refusals.unsaved.gone.account,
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

  describe('a balance of a round, over an account in the archive', () => {
    const archived: UnsavedWrite = {
      ...balance,
      variables: {
        ...(balance.variables as object),
        input: { ...balanceInput, activeAt: '2026-09-01T09:31:00.000Z' },
      },
      code: 'account_archived_meanwhile',
    };
    const why = ru.errors.accountArchivedMeanwhile;
    const confirm = () => body().get('[data-slot="quick-action-confirm"]');
    const fix = async () => {
      await openList();
      expect(row('w-balance').text()).toContain(why);
      await action('w-balance', 'fix').trigger('click');
      await until(
        () => body().find('[data-slot="quick-action-sheet"]').exists() && !sheet().exists(),
        'the balance form took the list’s place',
      );
    };

    it('is kept, says why, and is not sent from its form while the account is there', async () => {
      const fetch = vi.fn(
        apiOf((path) =>
          path === '/accounts'
            ? json([{ ...acc(RUB_ACC, 'RUB'), archivedAt: '2026-09-01T09:00:00.000Z' }])
            : undefined,
        ),
      );
      const { qc } = await openApp([archived], fetch);
      await fix();
      expect(body().get('[data-slot="quick-action-sheet"]').text()).toContain(why);
      expect(confirm().attributes('disabled')).toBeDefined();
      expect(balancePosts(fetch)).toEqual([]);
      expect(unsavedWrites(qc)).toHaveLength(1);
    });

    /* A first try whose answer was lost may be saved: with the same values it must stay the same request. */
    it('goes out as it was once the account is back', async () => {
      const fetch = server();
      const { qc } = await openApp([archived], fetch);
      await fix();
      await confirm().trigger('click');
      await until(() => unsavedWrites(qc).length === 0, 'the refused balance was let go');
      expect(balancePosts(fetch)).toEqual([
        { key: KEY, body: { ...balanceInput, activeAt: '2026-09-01T09:31:00.000Z' } },
      ]);
    });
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

describe('a write that came late over a balance', () => {
  const SHOWN = '44444444-4444-4444-8444-444444444441';
  const EUR_ACC = '22222222-2222-4222-8222-222222222222';
  type Moved = NonNullable<UnsavedWrite['moved']>[number];
  const typed = (amount: string) => ({ amount, note: null });
  /* The last balance of this file was made on the fifth of December, at noon. */
  const cameAt = new Date(balance.madeAt + 60_000).toISOString();
  const by = (more: Partial<Moved['since'][number]> = {}): Moved['since'][number] => ({
    kind: 'transfer',
    edited: false,
    amount: '50',
    name: 'Копилка',
    cameAt,
    recordedAt: cameAt,
    receivedOn: null,
    ...more,
  });
  const late = (moved: Partial<Moved> = {}, amount = '300'): UnsavedWrite => ({
    ...balance,
    variables: { ownerId: OWNER, id: RUB_ACC, input: typed(amount), idempotencyKey: KEY },
    code: 'balance_moved',
    moved: [
      {
        accountId: RUB_ACC,
        balance: '950',
        together: '350',
        entryId: SHOWN,
        since: [by()],
        more: 0,
        ...moved,
      },
    ],
  });
  const lateTransfer: UnsavedWrite = {
    ...late({
      balance: '700',
      together: '750',
      since: [by({ kind: 'balance', amount: '700', name: null })],
    }),
    id: 'w-transfer',
    mutationKey: ['transfers', 'create'],
    variables: {
      ownerId: OWNER,
      input: {
        fromAccountId: EUR_ACC,
        toAccountId: RUB_ACC,
        amountSent: '1',
        amountReceived: '50',
      },
      idempotencyKey: KEY,
    },
    code: 'balance_written_since',
  };
  const button = (name: string, id = 'w-balance') =>
    body().find(`[data-testid="unsaved-${name}-${id}"]`);
  const plain = (text: string) => text.replace(/\s+/g, ' ');
  const rub = (value: string, look = {}) => plain(formatMoney(value, 'RUB', 'ru', look));
  const time = (iso: string) => formatTime(iso, 'ru');
  /* The buttons and the page have to be the same with any amounts. */
  const twoAccounts = () =>
    vi.fn(
      apiOf((path) =>
        path === '/accounts' ? json([acc(RUB_ACC, 'RUB'), acc(EUR_ACC, 'EUR')]) : undefined,
      ),
    );

  it('says what has come since and records the balance that is chosen', async () => {
    const fetch = server();
    const { qc } = await openApp([late()], fetch);
    await openList();
    const text = plain(row('w-balance').text());
    expect(text).toContain(
      `в ${time(new Date(balance.madeAt).toISOString())} вы ввели ${rub('300')}`,
    );
    expect(text).toContain('Перевод со счёта «Копилка»');
    expect(text).toContain(time(cameAt));
    expect(text).toContain(rub('50', { signed: true }));
    expect(text).toContain('Вы уже учли эту операцию, когда вводили остаток?');
    /* The words that stand alone while amounts are hidden are not said twice. */
    expect(text).not.toContain(refusals.unsaved.moved.balance);
    expect(plain(button('typed').text())).toBe(`Да, записать ${rub('300')}`);
    expect(plain(button('together').text())).toBe(`Нет, записать ${rub('350')}`);
    expect(button('dismiss').text()).toBe('Не записывать');
    for (const name of ['retry', 'fix', 'enter']) expect(button(name).exists()).toBe(false);

    await button('together').trigger('click');
    await until(() => unsavedWrites(qc).length === 0, 'the balance is recorded');
    expect(balancePosts(fetch)).toEqual([{ key: KEY, body: typed('350') }]);
  });

  it('names three operations and how many more there are', async () => {
    await openApp([late({ since: [by(), by({ amount: '-7' }), by()], more: 2 })]);
    await openList();
    const text = plain(row('w-balance').text());
    expect(body().findAll('[data-testid="moved-operation"]')).toHaveLength(3);
    expect(text).toContain('Перевод на счёт «Копилка»');
    expect(text).toContain('и ещё 2');
    expect(text).toContain('Вы уже учли эти операции, когда вводили остаток?');
  });

  it('opens the form with their number where the app has none to offer', async () => {
    const { qc } = await openApp([late({ together: null, since: [by({ edited: true })] })]);
    await openList();
    const text = plain(row('w-balance').text());
    expect(text).toContain('Перевод со счёта «Копилка», исправлен');
    expect(text).toContain(`${refusals.unsaved.moved.now}${rub('950')}`);
    expect(button('together').exists()).toBe(false);
    expect(plain(button('typed').text())).toBe(`Да, записать ${rub('300')}`);
    await button('enter').trigger('click');
    await until(() => body().find('[data-slot="quick-action-amount"] input').exists(), 'the form');
    const field = body().get('[data-slot="quick-action-amount"] input').element as HTMLInputElement;
    expect(field.value).toBe('300');
    /* It is let go once the new one is written, and not before. */
    expect(unsavedWrites(qc)).toHaveLength(1);
  });

  it('asks about a transfer by the account that was entered again, and names the other one', async () => {
    const { qc } = await openApp([lateTransfer], twoAccounts());
    await openList();
    const text = plain(row('w-transfer').text());
    expect(text).toContain('вы записали перевод. После этого остаток ввели заново:');
    expect(text).toContain(rub('700'));
    expect(text).toContain(`${refusals.unsaved.moved.withTransfer}${rub('750')}`);
    expect(text).toContain('Перевод уже учтён в этом остатке?');
    expect(text).toContain('остаток заново не вводили');
    /* «Yes» comes first, as on the other cards. */
    expect(
      row('w-transfer')
        .findAll('button')
        .map((b) => b.text()),
    ).toEqual(['Да, не записывать', 'Нет, записать перевод']);
    expect(button('typed', 'w-transfer').text()).toBe('Нет, записать перевод');
    await button('dismiss', 'w-transfer').trigger('click');
    await until(() => unsavedWrites(qc).length === 0, 'the transfer is let go');
  });

  it('says nothing of the numbers while they are hidden, and offers to show them', async () => {
    stillClock();
    const ask = vi.fn();
    const hidden = amountsSwitch(true, ask);
    const pages = new Set<string>();
    for (const write of [
      late({ balance: '1234567', together: '7654321' }),
      /* How many operations there are is not told either. */
      late(
        {
          balance: '300',
          together: '-1234567',
          since: [by(), by({ amount: '-7654321' })],
          more: 4,
        },
        '7654321',
      ),
    ]) {
      const fetch = server();
      await openApp([write], fetch);
      await openList();
      expect(leaks(document, ['1234567', '7654321'])).toEqual([]);
      expect(row('w-balance').text()).toContain(refusals.unsaved.moved.balance);
      expect(row('w-balance').text()).not.toContain('Копилка');
      expect(body().find('[data-testid="moved-operation"]').exists()).toBe(false);
      expect(button('together').exists()).toBe(false);
      expect(button('typed').exists()).toBe(false);
      await button('reveal').trigger('click');
      await flushPromises();
      expect(balancePosts(fetch)).toEqual([]);
      pages.add(wholePage());
      for (const w of mounted.splice(0)) w.unmount();
      document.body.innerHTML = '';
    }
    expect(ask).toHaveBeenCalledTimes(2);
    expect(pages.size).toBe(1);
    hidden.value = false;
    await openApp([late()]);
    await openList();
    expect(button('reveal').exists()).toBe(false);
    expect(button('together').exists()).toBe(true);
    amountsSwitch();
  });
});
