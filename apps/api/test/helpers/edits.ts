/**
 * Every change of a record the app can send (TASK-172), with two values for it: an older one
 * and a newer one. One table for the use cases in memory and for Postgres.
 */
export interface Answer {
  status: number;
  body: unknown;
}
export interface World {
  call(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
    over?: { version?: string | undefined; uid?: string | undefined },
  ): Promise<Answer>;
}
type Row = Record<string, unknown> & { id: string; version?: string };
export interface Target {
  /** Where the change goes; two directions of one switch have an address each. */
  path(body: object | undefined): string;
  /** The record as a read has it. */
  reads(): Promise<Record<string, unknown> | undefined>;
  /** What the app says it saw: `none` where there was no record. */
  version(): Promise<string>;
}
export interface Edit {
  name: string;
  method: 'PATCH' | 'PUT' | 'POST';
  setup(w: World): Promise<Target>;
  older: object | undefined;
  newer: object | undefined;
  /** What the record reads once the newer one is written. */
  shows: Record<string, unknown>;
  /** The record is the person's own by its address: nobody else can name it. */
  own?: boolean;
  /** A repeat writes once more: it freezes the balances of its own moment. */
  writesAgain?: boolean;
}

export const make = async (w: World, path: string, body: object): Promise<Row> => {
  const res = await w.call('POST', path, body);
  if (res.status !== 201) throw new Error(`${path}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as Row;
};
const account = (w: World, name: string, amount: string) =>
  make(w, '/accounts', {
    name,
    bank: 'Demo',
    country: 'UZ',
    kind: 'bank_account',
    isSpending: true,
    currency: 'USD',
    openingBalance: { amount, recordedAt: '2026-09-01T00:00:00.000Z' },
  });
const source = (w: World) =>
  make(w, '/income-sources', {
    name: 'Salary',
    grossAmount: '1000',
    currency: 'USD',
    activeFrom: '2026-01-01',
  });

/** A record found in its list by its id. */
const listed = (w: World, list: string, id: string, at: string): Target => {
  const reads = async () => ((await w.call('GET', list)).body as Row[]).find((r) => r.id === id);
  return { path: () => at, reads, version: async () => (await reads())!.version! };
};
const made =
  (list: string, body: object) =>
  async (w: World): Promise<Target> => {
    const { id } = await make(w, list, body);
    return listed(w, list, id, `${list}/${id}`);
  };

const ARCHIVE = { archived: true };
const RESTORE = { archived: false };
/** The switch says by its address where it goes, and sends no body. */
const archive =
  (first: 'archive' | 'unarchive') =>
  async (w: World): Promise<Target> => {
    const { id } = await account(w, 'Main', '100');
    if (first === 'unarchive') await w.call('POST', `/accounts/${id}/archive`);
    const target = listed(w, '/accounts', id, '');
    return {
      ...target,
      path: (body) => `/accounts/${id}/${body === ARCHIVE ? 'archive' : 'unarchive'}`,
    };
  };

export const EDITS: Edit[] = [
  {
    name: 'PATCH /accounts/:id, the name',
    method: 'PATCH',
    setup: async (w) => {
      const { id } = await account(w, 'Main', '100');
      return listed(w, '/accounts', id, `/accounts/${id}`);
    },
    older: { name: 'First' },
    newer: { name: 'Second' },
    shows: { name: 'Second' },
  },
  {
    name: 'PATCH /accounts/:id, the goal it is saved for',
    method: 'PATCH',
    setup: async (w) => {
      const { id } = await account(w, 'Main', '100');
      const goal = await make(w, '/goals', { name: 'Car', targetAmount: '500', currency: 'USD' });
      await w.call('PATCH', `/accounts/${id}`, { goalId: goal.id });
      return listed(w, '/accounts', id, `/accounts/${id}`);
    },
    older: { goalId: null, isPinned: true },
    newer: { goalId: null, isPinned: false, note: 'kept' },
    shows: { goalId: null, isPinned: false, note: 'kept' },
  },
  {
    name: 'PATCH /balances/:id',
    method: 'PATCH',
    setup: async (w) => {
      const { id } = await account(w, 'Main', '100');
      const list = `/accounts/${id}/balances`;
      const entry = await make(w, list, { amount: '100' });
      return listed(w, list, entry.id, `/balances/${entry.id}`);
    },
    older: { amount: '200' },
    newer: { amount: '300' },
    shows: { amount: amountIs('300') },
  },
  {
    name: 'PATCH /transfers/:id',
    method: 'PATCH',
    setup: async (w) => {
      const from = await account(w, 'From', '1000');
      const to = await account(w, 'To', '0');
      const { id } = await make(w, '/transfers', {
        fromAccountId: from.id,
        toAccountId: to.id,
        amountSent: '100',
      });
      return listed(w, '/transfers', id, `/transfers/${id}`);
    },
    older: { amountSent: '200' },
    newer: { amountSent: '300' },
    shows: { amountSent: amountIs('300'), amountReceived: amountIs('300') },
  },
  {
    name: 'PATCH /inflows/:id',
    method: 'PATCH',
    setup: async (w) => {
      const from = await source(w);
      const to = await account(w, 'Main', '0');
      const { id } = await make(w, '/inflows', {
        incomeSourceId: from.id,
        accountId: to.id,
        amount: '100',
      });
      return listed(w, '/inflows', id, `/inflows/${id}`);
    },
    older: { amount: '200' },
    newer: { amount: '300' },
    shows: { amount: amountIs('300'), creditedAmount: amountIs('300') },
  },
  {
    name: 'PATCH /me',
    method: 'PATCH',
    setup: async (w) => {
      const reads = async () => (await w.call('GET', '/me')).body as Row;
      return { path: () => '/me', reads, version: async () => (await reads()).version! };
    },
    older: { reportingCurrencies: ['USD', 'EUR'] },
    newer: { reportingCurrencies: ['EUR', 'USD'] },
    shows: { reportingCurrencies: ['EUR', 'USD'] },
    own: true,
  },
  {
    name: 'PATCH /goals/:id',
    method: 'PATCH',
    setup: made('/goals', { name: 'Car', targetAmount: '500', currency: 'USD' }),
    older: { targetAmount: '600' },
    newer: { targetAmount: '700' },
    shows: { targetAmount: amountIs('700') },
  },
  {
    name: 'PATCH /assets/:id',
    method: 'PATCH',
    setup: made('/assets', { name: 'Flat', currency: 'USD' }),
    older: { name: 'First' },
    newer: { name: 'Second' },
    shows: { name: 'Second' },
  },
  {
    name: 'PATCH /valuations/:id',
    method: 'PATCH',
    setup: async (w) => {
      const asset = await make(w, '/assets', { name: 'Flat', currency: 'USD' });
      const list = `/assets/${asset.id}/valuations`;
      const { id } = await make(w, list, { value: '100' });
      return listed(w, list, id, `/valuations/${id}`);
    },
    older: { value: '200' },
    newer: { value: '300' },
    shows: { value: amountIs('300') },
  },
  {
    name: 'PATCH /expenses/:id',
    method: 'PATCH',
    setup: made('/expenses', {
      name: 'Rent',
      categoryName: 'Home',
      amount: '100',
      currency: 'USD',
      period: 'monthly',
    }),
    older: { amount: '200' },
    newer: { amount: '300' },
    shows: { amount: amountIs('300') },
  },
  {
    name: 'PATCH /budgets/:id',
    method: 'PATCH',
    setup: made('/budgets', { name: 'Food', monthlyLimit: '100', currency: 'USD' }),
    older: { monthlyLimit: '200' },
    newer: { monthlyLimit: '300' },
    shows: { monthlyLimit: amountIs('300') },
  },
  {
    name: 'PATCH /income-sources/:id',
    method: 'PATCH',
    setup: async (w) => {
      const { id } = await source(w);
      return listed(w, '/income-sources', id, `/income-sources/${id}`);
    },
    older: { grossAmount: '2000' },
    newer: { grossAmount: '3000' },
    shows: { grossAmount: amountIs('3000') },
  },
  {
    name: 'PUT /rates/manual, where there was none',
    method: 'PUT',
    setup: async (w) => {
      const reads = async () =>
        ((await w.call('GET', '/rates?date=2026-09-01')).body as Row[]).find(
          (r) => r.base === 'EUR' && r.source === 'manual',
        );
      return {
        path: () => '/rates/manual',
        reads,
        version: async () => (await reads())?.version ?? 'none',
      };
    },
    older: { base: 'EUR', date: '2026-09-01', value: '1.1' },
    newer: { base: 'EUR', date: '2026-09-01', value: '1.2' },
    shows: { value: amountIs('1.2') },
    own: true,
  },
  {
    name: 'POST /accounts/:id/archive',
    method: 'POST',
    setup: archive('archive'),
    older: RESTORE,
    newer: ARCHIVE,
    shows: { archivedAt: anyText() },
  },
  {
    name: 'POST /accounts/:id/unarchive',
    method: 'POST',
    setup: archive('unarchive'),
    older: ARCHIVE,
    newer: RESTORE,
    shows: { archivedAt: null },
  },
  {
    name: 'POST /snapshots/:id/retake',
    method: 'POST',
    setup: async (w) => {
      await account(w, 'Main', '100');
      const now = new Date();
      const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
        .toISOString()
        .slice(0, 7);
      const { id } = await make(w, '/snapshots', { month });
      return listed(w, '/snapshots', id, `/snapshots/${id}/retake`);
    },
    older: { comment: 'first' },
    newer: { comment: 'second' },
    shows: { comment: 'second' },
    writesAgain: true,
  },
];

/** Postgres pads an amount to its scale: «300» and «300.00000000» are one. */
function amountIs(value: string): unknown {
  return {
    asymmetricMatch: (other: unknown) =>
      typeof other === 'string' && Number(other) === Number(value),
    toString: () => 'Amount',
    toAsymmetricMatcher: () => `Amount<${value}>`,
    $$typeof: Symbol.for('jest.asymmetricMatcher'),
  };
}
function anyText(): unknown {
  return {
    asymmetricMatch: (other: unknown) => typeof other === 'string' && other !== '',
    toString: () => 'Text',
    toAsymmetricMatcher: () => 'Text',
    $$typeof: Symbol.for('jest.asymmetricMatcher'),
  };
}

/** A record the person can delete, and what somebody else does to it meanwhile (TASK-175). */
export interface Deletion {
  name: string;
  setup(w: World): Promise<{
    /** What is deleted, and with what the app asks for it. */
    method: 'DELETE' | 'PATCH';
    path: string;
    body?: object;
    reads(): Promise<Record<string, unknown> | undefined>;
    /** The change made elsewhere, by an app that sends no version. */
    change(): Promise<Answer>;
  }>;
  /** What the record reads once it was changed. */
  shows: Record<string, unknown>;
  /** The record is the person's own by its address. */
  own?: boolean;
}

/** One of the edits above, whose record is deleted at the same address. */
const deletes = (name: string): Deletion => {
  const edit = EDITS.find((e) => e.name === name)!;
  return {
    name: name.replace(/^P\w+/, 'DELETE').replace(/,.*/, ''),
    shows: edit.shows,
    ...(edit.own ? { own: true } : {}),
    async setup(w) {
      const target = await edit.setup(w);
      const path = target.path(edit.newer);
      return {
        method: 'DELETE',
        path,
        reads: target.reads,
        change: () => w.call(edit.method, path, edit.newer),
      };
    },
  };
};
/** The app deletes these by a stamp, and they keep their rows. */
const stamps = (name: string): Deletion => {
  const whole = deletes(name);
  return {
    ...whole,
    name: `${name}, the stamp of a deletion`,
    async setup(w) {
      const target = await whole.setup(w);
      return {
        ...target,
        method: 'PATCH',
        body: { archivedAt: '2026-10-01T00:00:00.000Z' },
        reads: async () => {
          const row = await target.reads();
          return row?.archivedAt ? undefined : row;
        },
      };
    },
  };
};

export const DELETIONS: Deletion[] = [
  deletes('PATCH /balances/:id'),
  deletes('PATCH /transfers/:id'),
  deletes('PATCH /inflows/:id'),
  deletes('PATCH /accounts/:id, the name'),
  {
    name: 'DELETE /accounts/:id, another balance on it',
    shows: { balance: amountIs('777') },
    async setup(w) {
      const { id } = await account(w, 'Main', '200');
      return {
        method: 'DELETE',
        path: `/accounts/${id}`,
        reads: listed(w, '/accounts', id, '').reads,
        change: () => w.call('POST', `/accounts/${id}/balances`, { amount: '777' }),
      };
    },
  },
  deletes('PATCH /goals/:id'),
  stamps('PATCH /goals/:id'),
  deletes('PATCH /assets/:id'),
  stamps('PATCH /assets/:id'),
  {
    name: 'PATCH /assets/:id, the stamp of a deletion over another valuation',
    shows: { value: amountIs('777') },
    async setup(w) {
      const { id } = await make(w, '/assets', { name: 'Flat', currency: 'USD' });
      const valued = await make(w, `/assets/${id}/valuations`, { value: '200' });
      const { reads } = listed(w, '/assets', id, '');
      return {
        method: 'PATCH',
        path: `/assets/${id}`,
        body: { archivedAt: '2026-10-01T00:00:00.000Z' },
        reads: async () => {
          const row = await reads();
          return row?.archivedAt ? undefined : row;
        },
        change: () => w.call('PATCH', `/valuations/${valued.id}`, { value: '777' }),
      };
    },
  },
  deletes('PATCH /valuations/:id'),
  deletes('PATCH /expenses/:id'),
  deletes('PATCH /budgets/:id'),
  deletes('PATCH /income-sources/:id'),
  {
    name: 'DELETE /rates/manual',
    shows: { value: amountIs('1.2') },
    own: true,
    async setup(w) {
      const rate = { base: 'EUR', date: '2026-09-01' };
      await w.call('PUT', '/rates/manual', { ...rate, value: '1.1' });
      return {
        method: 'DELETE',
        path: `/rates/manual?${new URLSearchParams(rate)}`,
        reads: async () =>
          ((await w.call('GET', '/rates?date=2026-09-01')).body as Row[]).find(
            (r) => r.base === 'EUR' && r.source === 'manual',
          ),
        change: () => w.call('PUT', '/rates/manual', { ...rate, value: '1.2' }),
      };
    },
  },
];

/** What the app says it saw: with the amount, where that is a row of its own. */
export const seenAs = (row: Record<string, unknown> | undefined): string =>
  (row!.versionWithAmount ?? row!.version) as string;
