import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import type { Component } from 'vue';
import type { Router } from 'vue-router';
import QuickActions from '../src/app/QuickActions.vue';
import { RecurringExpense } from './fixtures/expense-sheet';
import ValuationSheet from '../src/modules/assets/ui/ValuationSheet.vue';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import GoalFormPage from '../src/modules/goals/ui/GoalFormPage.vue';
import { QueryClient } from '@tanstack/vue-query';
import ru from '../src/locales/ru.json';
import { OWNER_KEY } from '../src/shared/api/use-api.js';
import { clearClientCaches } from '../src/shared/cache/client-caches.js';
import { inflowDto, sourceDto } from './fixtures/income.js';
import { acc, json, mountAt } from './fixtures/income-mount.js';
import { idempotentServer } from './fixtures/idempotent-server.js';
import { said } from './fixtures/toasts.js';

/*
 * TASK-152, after the review. The key of a write whose answer was lost outlives
 * the sheet it was made in, and a repeat is the request it was the first time.
 * Against a server that keeps keys as the real one does, so what is counted is
 * the records.
 */
const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const USD = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const AT = '2026-09-01T00:00:00.000Z';
const uuid = (n: number) => `99999999-9999-4999-8999-${String(n).padStart(12, '0')}`;
const task = () => new Promise((done) => setTimeout(done));
const settle = async () => {
  for (let i = 0; i < 20; i++) await task();
};

const makeServer = () => {
  const categories: { id: string; name: string; icon: null; color: null; sortOrder: number }[] = [];
  const made = idempotentServer(
    ({ path, body }, n) => {
      const id = uuid(n);
      if (path === '/income-sources') return { ...sourceDto, ...body, id };
      if (path === '/inflows') return { ...inflowDto, ...body, id };
      if (path.endsWith('/balances'))
        return {
          id,
          ...body,
          accountId: path.split('/')[2],
          recordedAt: AT,
          origin: 'manual',
          transferId: null,
        };
      if (path === '/transfers')
        return { id, amountReceived: '10', occurredAt: AT, realisedRate: null, fee: null, ...body };
      if (path === '/expenses') {
        const { categoryName, ...rest } = body as { categoryName?: string };
        if (categoryName)
          categories.push({
            id: uuid(1000 + n),
            name: categoryName,
            icon: null,
            color: null,
            sortOrder: 0,
          });
        return { id, categoryId: uuid(1000 + n), ...rest };
      }
      if (path === '/goals') return { id, archivedAt: null, accountIds: [], ...body };
      return { id, assetId: USD, note: null, ...body };
    },
    (path) => {
      if (path === '/accounts') return json([acc(USD, 'USD'), acc(OTHER, 'USD')]);
      if (path === '/income-sources') return json([sourceDto, ...made.rows('/income-sources')]);
      if (path.startsWith('/expense-categories')) return json(categories);
      return undefined;
    },
  );
  return made;
};
let server: ReturnType<typeof makeServer>;
let wrapper: VueWrapper;
let router: Router;
const realFetch = globalThis.fetch;

async function mountSheet(sheet: Component, props: object, at = '/', client?: QueryClient) {
  const global = { provide: { [OWNER_KEY as unknown as string]: () => server.owner } };
  const mounted = await mountAt(
    sheet,
    at,
    server.fetch,
    { props, global } as never,
    at !== '/',
    client,
  );
  wrapper = mounted.wrapper as unknown as VueWrapper;
  router = mounted.router;
  await flushPromises();
}
beforeEach(() => {
  server = makeServer();
  toast.mockClear();
  toast.error.mockClear();
  toast.dismiss.mockClear();
});
afterEach(async () => {
  wrapper.unmount();
  document.body.innerHTML = '';
  globalThis.fetch = realFetch;
  await clearClientCaches();
});

const body = () => new DOMWrapper(document.body);
const control = (id: string, what = 'input') => body().get(`[data-testid="${id}"] ${what}`);
const amount = () => body().get('[data-slot="quick-action-amount"] input');
const confirm = () => body().find<HTMLButtonElement>('[data-slot="quick-action-confirm"]');
const question = () => body().find('[data-testid="saved-before"]');
const answerTo = async (what: 'back' | 'open' | 'another') => {
  await body().get(`[data-testid="saved-before-${what}"]`).trigger('click');
  await settle();
};
const save = async () => {
  confirm().element.click();
  await settle();
};
/** The answers to this are lost from now on, though the server does its work. */
const lose = (
  path: string,
  answer: () => Response | Error = () => new Response('', { status: 504 }),
) => (server.lose = (write) => (write.path === path ? answer() : undefined));
const hear = () => (server.lose = () => undefined);

const newExpense = async () => {
  await control('expense-name').setValue('Аренда');
  await control('expense-category').setValue('Жильё');
};
const KINDS = [
  {
    kind: 'balance',
    path: `/accounts/${USD}/balances`,
    fill: () => body().get(`[data-testid="balance-pick-${USD}"]`).trigger('click'),
  },
  {
    kind: 'transfer',
    path: '/transfers',
    fill: async () => {
      await control('transfer-from', 'select').setValue(USD);
      await control('transfer-to', 'select').setValue(OTHER);
    },
  },
  {
    kind: 'inflow',
    path: '/inflows',
    fill: () => control('inflow-source', 'select').setValue(sourceDto.id),
  },
  { kind: 'expense', path: '/expenses', fill: newExpense },
];
type Kind = (typeof KINDS)[number];
const INFLOW = KINDS[2]!;

async function show(kind: Kind) {
  const segment = body().find(`[data-testid="segment-${kind.kind}"]`);
  if (segment.exists()) await segment.trigger('click');
  await vi.waitFor(() =>
    expect(body().find(`[data-testid="${kind.kind}-form"]`).exists()).toBe(true),
  );
  await flushPromises();
}
async function fill(kind: Kind, value = '10') {
  await show(kind);
  await kind.fill();
  await flushPromises();
  await amount().setValue(value);
}
const open = async (kind: Kind) => {
  await mountSheet(kind.kind === 'expense' ? RecurringExpense : QuickActions, { open: true });
  await fill(kind);
};
async function openAgain() {
  await wrapper.setProps({ open: false });
  await settle();
  await wrapper.setProps({ open: true });
  await settle();
}

describe('an expense in a category that is not there yet', () => {
  it('is the same request when it is sent again from the sheet', async () => {
    await open(KINDS[3]!);
    lose('/expenses');
    await save();
    hear();
    await save();
    expect(question().exists()).toBe(false);
    expect(confirm().exists()).toBe(false);
    expect(server.writes.map((w) => w.body)).toEqual([
      server.writes[0]!.body,
      server.writes[0]!.body,
    ]);
    expect(server.rows('/expenses')).toHaveLength(1);
  });

  it('is the same request when it is sent again from its screen', async () => {
    await mountSheet(ExpenseFormPage, {}, '/plan/expenses/new');
    await newExpense();
    await control('expense-amount').setValue('10');
    const press = async () => {
      (body().get('[data-testid="form-submit"]').element as HTMLElement).click();
      await settle();
    };
    lose('/expenses');
    await press();
    hear();
    await press();
    expect(question().exists()).toBe(false);
    expect(server.writes).toHaveLength(2);
    expect(server.rows('/expenses')).toHaveLength(1);
    expect(router.currentRoute.value.path).not.toBe('/plan/expenses/new');
  });
});

describe.each(KINDS)('a sheet closed after a lost answer and opened again: $kind', (kind) => {
  async function lostAndOpenedAgain() {
    await open(kind);
    lose(kind.path);
    await save();
    hear();
    await openAgain();
  }

  it('does not write the same a second time, and says that it is saved', async () => {
    await lostAndOpenedAgain();
    await fill(kind);
    await save();
    expect(server.rows(kind.path)).toHaveLength(1);
    expect(new Set(server.writes.map((w) => w.key)).size).toBe(1);
    expect(question().text()).toContain(ru.form.savedBefore.same);

    /* However often it is pressed: only the answer to the question writes. */
    await answerTo('back');
    await save();
    expect(question().exists()).toBe(true);
    expect(server.rows(kind.path)).toHaveLength(1);
  });

  it('writes the same once more for a person who means it', async () => {
    await lostAndOpenedAgain();
    await fill(kind);
    await save();
    await answerTo('another');
    expect(confirm().exists()).toBe(false);
    expect(server.rows(kind.path)).toHaveLength(2);
  });

  it('is done with the key once the person has gone to the saved one', async () => {
    await lostAndOpenedAgain();
    await fill(kind);
    await save();
    await answerTo('open');
    await openAgain();
    await fill(kind);
    await save();
    expect(question().exists()).toBe(false);
    expect(server.rows(kind.path)).toHaveLength(2);
  });

  it('writes another record without a question', async () => {
    await lostAndOpenedAgain();
    await fill(kind, '20');
    await save();
    expect(question().exists()).toBe(false);
    expect(server.rows(kind.path)).toHaveLength(2);
  });

  it('writes it when the first try never arrived', async () => {
    await open(kind);
    server.stop = () => new Response('', { status: 502 });
    await save();
    server.stop = () => undefined;
    await openAgain();
    await fill(kind);
    await save();
    expect(question().exists()).toBe(false);
    expect(confirm().exists()).toBe(false);
    expect(server.rows(kind.path)).toHaveLength(1);
  });

  it.each([
    ['at sign-out', () => clearClientCaches()],
    ['for somebody else', () => (server.owner = OTHER)],
  ])('lets go of the key %s', async (_when, leave) => {
    await open(kind);
    lose(kind.path);
    await save();
    hear();
    await leave();
    await openAgain();
    await fill(kind);
    await save();
    expect(new Set(server.writes.map((w) => w.key)).size).toBe(2);
  });
});

describe('a form left after a lost answer and filled in again', () => {
  const press = async () => {
    (body().get('[data-testid="form-submit"]').element as HTMLElement).click();
    await settle();
  };
  it('does not write the same goal a second time', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const fillIn = async () => {
      await mountSheet(GoalFormPage, {}, '/goals/new', client);
      await control('goal-name').setValue('Отпуск');
      await control('goal-target').setValue('500');
    };
    await fillIn();
    lose('/goals');
    await press();
    hear();
    wrapper.unmount();
    document.body.innerHTML = '';
    await fillIn();
    await press();
    expect(server.rows('/goals')).toHaveLength(1);
    expect(question().text()).toContain(ru.form.savedBefore.same);
  });
});

describe('an inflow from a new source', () => {
  const named = async (name: string) => {
    await control('inflow-source', 'select').setValue('__new__');
    await control('inflow-new-name').setValue(name);
  };
  async function sourceLost() {
    await mountSheet(QuickActions, { open: true });
    await show(INFLOW);
    await named('Подарок');
    await amount().setValue('10');
    lose('/income-sources');
    await save();
    hear();
  }

  it('goes on with the source that was saved, under the name typed since', async () => {
    await sourceLost();
    await control('inflow-new-name').setValue('Премия');
    await save();
    expect(question().exists()).toBe(false);
    expect(confirm().exists()).toBe(false);
    expect(server.rows('/income-sources').map((s) => s.name)).toEqual(['Премия']);
    expect(server.rows('/inflows')).toMatchObject([
      { incomeSourceId: server.rows('/income-sources')[0]!.id, amount: '10' },
    ]);
  });

  it('makes neither the source nor the inflow again in a sheet opened anew', async () => {
    await mountSheet(QuickActions, { open: true });
    await show(INFLOW);
    await named('Подарок');
    await amount().setValue('10');
    lose('/inflows');
    await save();
    hear();
    await openAgain();
    await show(INFLOW);
    await named('Подарок');
    await amount().setValue('10');
    await save();
    expect(question().text()).toContain(ru.form.savedBefore.same);
    expect(server.rows('/income-sources')).toHaveLength(1);
    expect(server.rows('/inflows')).toHaveLength(1);
  });
});

describe('a second failure that is not the API’s own answer', () => {
  it.each([403, 404, 408, 422])('leaves the write open: %i', async (status) => {
    const kind = KINDS[1]!;
    await open(kind);
    lose(kind.path);
    await save();
    lose(kind.path, () => new Response('<html>', { status }));
    await save();
    expect(said(toast).at(-1)).toBe(ru.offline.unanswered);
    hear();
    await save();
    expect(server.rows(kind.path)).toHaveLength(1);
    expect(new Set(server.writes.map((w) => w.key)).size).toBe(1);
  });
});

describe('a valuation, of which there is one a day', () => {
  async function lost() {
    await mountSheet(ValuationSheet, { open: true, assetId: USD, currency: 'USD', scale: 2 });
    await amount().setValue('10');
    lose(`/assets/${USD}/valuations`);
    await save();
    hear();
    await amount().setValue('20');
  }

  it('does not offer a second one for the same day', async () => {
    await lost();
    await save();
    expect(question().text()).toContain(ru.assets.valuationOneADay);
    expect(question().find('[data-testid="saved-before-another"]').exists()).toBe(false);
    expect(question().find('[data-testid="saved-before-open"]').exists()).toBe(true);
  });

  it('does not offer a second one to a person who typed the same anew', async () => {
    await lost();
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    await settle();
    await amount().setValue('10');
    await save();
    expect(question().text()).toContain(ru.assets.valuationOneADay);
    expect(question().find('[data-testid="saved-before-another"]').exists()).toBe(false);
  });

  it('says why another value for the same day is refused in a sheet opened anew', async () => {
    await lost();
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    await settle();
    await amount().setValue('20');
    server.stop = () => json({ code: 'valuation_exists', message: '' }, 409);
    await save();
    expect(said(toast.error).at(-1)).toBe(ru.assets.valuationOneADay);
  });

  it('writes one more for another day', async () => {
    await lost();
    await control('valuation-date').setValue('2026-01-01');
    await save();
    await answerTo('another');
    expect(server.rows(`/assets/${USD}/valuations`)).toHaveLength(2);
  });
});

describe('what a toast said of the try before', () => {
  it('is taken away by the next press', async () => {
    toast.mockReturnValue('told');
    await open(KINDS[1]!);
    lose('/transfers');
    await save();
    expect(toast.dismiss).not.toHaveBeenCalled();
    hear();
    await amount().setValue('20');
    await save();
    expect(toast.dismiss).toHaveBeenCalledWith('told');
    expect(question().exists()).toBe(true);
  });
});
