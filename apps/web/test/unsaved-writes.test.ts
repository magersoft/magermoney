import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MutationCache,
  QueryClient,
  dehydrate,
  hydrate,
  onlineManager,
  type DefaultOptions,
  type DehydratedState,
  type MutationKey,
} from '@tanstack/vue-query';
import {
  persistQueryClientRestore,
  persistQueryClientSave,
  type PersistedClient,
  type Persister,
} from '@tanstack/query-persist-client-core';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { defaultQueryOptions, PERSIST_MAX_AGE, replayOfflineMutations } from '../src/app/query.js';
import { acrossReleases } from '../src/shared/api/across-releases.js';
import type { ApiClient } from '../src/shared/api/client.js';
import {
  ForeignWriteError,
  PARKED_OFFLINE,
  queueStuck,
  sendRegistered,
  UnreplayableWriteError,
} from '../src/shared/api/offline-write.js';
import { pendingId } from '../src/shared/api/pending-ids.js';
import { SessionMutationCache } from '../src/shared/api/session-hold.js';
import {
  dismissUnsaved,
  isWaitedFor,
  retryUnsaved,
  unsavedWrites,
  watchUnsavedWrites,
} from '../src/shared/api/unsaved-writes.js';
import {
  DELETE_BALANCE_KEY,
  EDIT_BALANCE_KEY,
  RECORD_BALANCE_KEY,
  registerAccountMutations,
} from '../src/modules/accounts/offline.js';
import {
  CREATE_INFLOW_KEY,
  registerIncomeMutations,
  UPDATE_INFLOW_KEY,
} from '../src/modules/income/offline.js';
import {
  CREATE_TRANSFER_KEY,
  registerTransferMutations,
} from '../src/modules/transfers/offline.js';
import { SilentWriteError } from '../src/shared/api/write-time.js';
import { SOURCE_ID } from './fixtures/income.js';
import { typedBody } from './fixtures/typed-body.js';

const OWNER = '99999999-9999-4999-8999-999999999999';
const SOMEONE_ELSE = '88888888-8888-4888-8888-888888888888';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ACCOUNT = '33333333-3333-4333-8333-333333333333';
const ENTRY_ID = '44444444-4444-4444-8444-444444444444';
const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';
const TRANSFER_KEY = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

const entryDto = {
  id: ENTRY_ID,
  accountId: ACCOUNT_ID,
  amount: '120',
  recordedAt: '2026-09-11T00:00:00.000Z',
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const accountGone = () => json({ code: 'NOT_FOUND', message: 'Account not found' }, 404);

/**
 * The network as the device has it: with no connection `fetch` rejects before
 * anything reaches the API, and once it is back `answer` is what the server says.
 */
const server = (answer: (path: string, init?: RequestInit) => Response): ApiClient => ({
  fetch: vi.fn(async (path: string, init?: RequestInit) => {
    if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
    return answer(path, init);
  }),
});

const clients: QueryClient[] = [];
/** Mounted, as `VueQueryPlugin` mounts it: an unmounted client never hears the browser come back online. */
const newClient = (
  mutations: DefaultOptions['mutations'] = {},
  mutationCache = new MutationCache(),
) => {
  const client = new QueryClient({
    mutationCache,
    defaultOptions: {
      ...defaultQueryOptions,
      mutations: { ...defaultQueryOptions.mutations, ...mutations },
    },
  });
  client.mount();
  clients.push(client);
  return client;
};
/** Everything the composition root registers, and the watch it starts: a queue spans modules. */
const appClient = (
  api: ApiClient,
  mutations: DefaultOptions['mutations'] = {},
  signedIn: () => string | null = () => OWNER,
  cache?: MutationCache,
) => {
  const qc = newClient(mutations, cache);
  registerAccountMutations(qc, api, signedIn);
  registerTransferMutations(qc, api, signedIn);
  registerIncomeMutations(qc, api, signedIn);
  watchUnsavedWrites(qc, signedIn);
  return qc;
};
/** A write built from the registered defaults, exactly as a screen's mutation is. */
const write = (qc: QueryClient, key: MutationKey, vars: unknown) =>
  qc
    .getMutationCache()
    .build(qc, { mutationKey: key })
    .execute(vars)
    .catch(() => undefined);

async function until(done: () => boolean, what: string): Promise<void> {
  // The retryer sleeps its back-off before it notices there is no network.
  for (let i = 0; i < 400; i++) {
    if (done()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Never happened: ${what}`);
}
const settled = (qc: QueryClient) =>
  until(
    () =>
      qc
        .getMutationCache()
        .getAll()
        .every((m) => m.state.status === 'success' || m.state.status === 'error'),
    'every write settled',
  );
const paused = (qc: QueryClient, count = 1) =>
  until(
    () =>
      qc
        .getMutationCache()
        .getAll()
        .filter((m) => m.state.isPaused).length >= count,
    `${count} writes paused`,
  );

/** The persisted cache, as it went through JSON on its way to IndexedDB. */
const persist = (qc: QueryClient) => JSON.parse(JSON.stringify(dehydrate(qc))) as DehydratedState;

const balanceVars = {
  ownerId: OWNER,
  id: ACCOUNT_ID,
  input: { amount: '120' },
  idempotencyKey: KEY,
};
const editVars = {
  ownerId: OWNER,
  accountId: ACCOUNT_ID,
  entryId: ENTRY_ID,
  input: { amount: '130' },
};
const deleteVars = { ownerId: OWNER, accountId: ACCOUNT_ID, entryId: ENTRY_ID };
const transferVars = {
  ownerId: OWNER,
  input: { fromAccountId: ACCOUNT_ID, toAccountId: OTHER_ACCOUNT, amountSent: '7' },
  idempotencyKey: TRANSFER_KEY,
};
const inflowVars = {
  ownerId: OWNER,
  input: { incomeSourceId: SOURCE_ID, amount: '400' },
  idempotencyKey: KEY,
};

afterEach(() => {
  onlineManager.setOnline(true);
  for (const client of clients.splice(0)) client.unmount();
});

describe('a write parked offline that the server refuses when it finally goes out', () => {
  it('is kept with what it was and why it was refused', async () => {
    const qc = appClient(server(accountGone));
    onlineManager.setOnline(false);
    void write(qc, RECORD_BALANCE_KEY, balanceVars);
    await paused(qc);

    onlineManager.setOnline(true);
    await settled(qc);

    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({
        mutationKey: RECORD_BALANCE_KEY,
        variables: balanceVars,
        status: 404,
        code: 'NOT_FOUND',
        madeAt: expect.any(Number),
      }),
    ]);
  }, 15000);

  it('is not kept when a form was waiting for it: the form says what went wrong', async () => {
    // The same write and the same refusal as above, made with the connection up.
    const qc = appClient(server(accountGone));
    await write(qc, RECORD_BALANCE_KEY, balanceVars);
    await settled(qc);

    expect(qc.getMutationCache().getAll()[0]?.state.status).toBe('error');
    expect(unsavedWrites(qc)).toEqual([]);
  });

  it('is kept when the connection dropped while it waited in the queue behind another write', async () => {
    // The transfer was queued behind the balance with the connection up — its
    // form was waiting. Then the connection went, the sheet closed and said the
    // transfer was kept on the device: from then on nobody waits for it.
    let dropConnection!: () => void;
    let first = true;
    const api: ApiClient = {
      fetch: vi.fn(async (path: string) => {
        if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
        if (first) {
          first = false;
          return new Promise<Response>((_, reject) => {
            dropConnection = () => reject(new TypeError('Failed to fetch'));
          });
        }
        return path.startsWith('/transfers')
          ? json({ code: 'INSUFFICIENT_FUNDS', message: 'Not enough money' }, 400)
          : json(entryDto, 201);
      }),
    };
    const qc = appClient(api);
    void write(qc, RECORD_BALANCE_KEY, balanceVars);
    void write(qc, CREATE_TRANSFER_KEY, transferVars);
    await paused(qc);
    await until(() => typeof dropConnection === 'function', 'the balance went out');

    onlineManager.setOnline(false);
    dropConnection();
    await paused(qc, 2);
    onlineManager.setOnline(true);
    await settled(qc);

    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({
        mutationKey: CREATE_TRANSFER_KEY,
        status: 400,
        code: 'INSUFFICIENT_FUNDS',
      }),
    ]);
  }, 15000);

  it('keeps a correction queued behind a refused create, which has no row to correct', async () => {
    const qc = appClient(
      server((path) =>
        path === '/inflows'
          ? json({ code: 'received_in_future', message: 'Received in the future' }, 400)
          : json([]),
      ),
    );
    onlineManager.setOnline(false);
    void write(qc, CREATE_INFLOW_KEY, inflowVars);
    void write(qc, UPDATE_INFLOW_KEY, {
      ownerId: OWNER,
      id: pendingId(KEY),
      input: { amount: '450' },
      accountIds: [],
    });
    await paused(qc, 2);
    onlineManager.setOnline(true);
    await settled(qc);

    expect(unsavedWrites(qc).map((w) => [w.mutationKey, w.code])).toEqual([
      [CREATE_INFLOW_KEY, 'received_in_future'],
      [UPDATE_INFLOW_KEY, 'unsent_row'],
    ]);
  }, 15000);

  it('is kept as a network failure when the server could not be reached after the connection came back', async () => {
    const qc = appClient(
      { fetch: vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))) },
      { retryDelay: 0 },
    );
    onlineManager.setOnline(false);
    void write(qc, RECORD_BALANCE_KEY, balanceVars);
    await paused(qc);
    onlineManager.setOnline(true);
    await settled(qc);

    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({ mutationKey: RECORD_BALANCE_KEY, status: null, code: 'network' }),
    ]);
  }, 15000);

  it('is not kept when it was a delete answered 404: the row is gone, which is what was asked', async () => {
    const qc = appClient(
      server((_path, init) =>
        init?.method === 'DELETE'
          ? json({ code: 'NOT_FOUND', message: 'Entry not found' }, 404)
          : json([]),
      ),
    );
    onlineManager.setOnline(false);
    void write(qc, DELETE_BALANCE_KEY, deleteVars);
    await paused(qc);
    onlineManager.setOnline(true);
    await settled(qc);

    expect(qc.getMutationCache().getAll()[0]?.state.status).toBe('success');
    expect(unsavedWrites(qc)).toEqual([]);
  }, 15000);

  it('is kept when it was a delete the server refused for another reason', async () => {
    // The positive control for the 404 above: the same delete, a refusal that is one.
    const qc = appClient(
      server((_path, init) =>
        init?.method === 'DELETE'
          ? json({ code: 'entry_not_latest', message: 'Only the newest entry' }, 409)
          : json([]),
      ),
    );
    onlineManager.setOnline(false);
    void write(qc, DELETE_BALANCE_KEY, deleteVars);
    await paused(qc);
    onlineManager.setOnline(true);
    await settled(qc);

    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({ mutationKey: DELETE_BALANCE_KEY, code: 'entry_not_latest' }),
    ]);
  }, 15000);

  it('is not kept when it fails after the person who made it signed out', async () => {
    // Its request was already on its way when the session went and the cache
    // was cleared; the refusal lands in the next person's cache.
    let signedIn: string | null = OWNER;
    let answer: ((response: Response) => void) | undefined;
    const api: ApiClient = {
      fetch: vi.fn(async () => {
        if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
        return new Promise<Response>((resolve) => {
          answer = resolve;
        });
      }),
    };
    const logged = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const qc = appClient(api, {}, () => signedIn);
    onlineManager.setOnline(false);
    void write(qc, RECORD_BALANCE_KEY, balanceVars);
    await paused(qc);
    onlineManager.setOnline(true);
    await until(() => answer !== undefined, 'the balance went out');

    signedIn = null;
    qc.clear();
    answer?.(accountGone());
    await until(() => logged.mock.calls.length > 0, 'the refusal arrived');

    expect(unsavedWrites(qc)).toEqual([]);
    logged.mockRestore();
  }, 15000);

  it('logs its key and the code, never what it carried', async () => {
    const logged = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const qc = appClient(server(accountGone));
    onlineManager.setOnline(false);
    void write(qc, RECORD_BALANCE_KEY, balanceVars);
    await paused(qc);
    onlineManager.setOnline(true);
    await settled(qc);

    expect(logged).toHaveBeenCalledWith(expect.any(String), RECORD_BALANCE_KEY, 'NOT_FOUND');
    expect(JSON.stringify(logged.mock.calls)).not.toContain(balanceVars.input.amount);
    logged.mockRestore();
  }, 15000);
});

describe('a write of the queue the server was silent about', () => {
  /** Silent about the first try, and with `then` for the ones after. */
  const silentOnce = (then: () => Response) => {
    let tries = 0;
    return {
      fetch: vi.fn(async () => {
        tries += 1;
        if (tries === 1) throw new SilentWriteError();
        return then();
      }),
    };
  };

  it('is stored for a restart, and sent again under its key', async () => {
    const api = silentOnce(() => json(entryDto, 201));
    const qc = appClient(api, { retryDelay: 200 });
    void write(qc, RECORD_BALANCE_KEY, balanceVars);
    await until(() => api.fetch.mock.calls.length === 1, 'the first try');
    /* `persistOptions` stores what nobody waits for. */
    expect(qc.getMutationCache().getAll().map(isWaitedFor)).toEqual([false]);

    await settled(qc);
    const keys = (api.fetch.mock.calls as unknown as [string, RequestInit][]).map(([, init]) =>
      new Headers(init.headers).get('idempotency-key'),
    );
    expect(keys).toEqual([KEY, KEY]);
    expect(unsavedWrites(qc)).toEqual([]);
  });

  it('is kept when it is refused in the end: its sheet closed long ago', async () => {
    const qc = appClient(silentOnce(accountGone), { retryDelay: 0 });
    await write(qc, RECORD_BALANCE_KEY, balanceVars);
    await settled(qc);
    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({ mutationKey: RECORD_BALANCE_KEY, code: 'NOT_FOUND' }),
    ]);
  });
});

describe('a write behind one the server is silent about', () => {
  beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: false }));
  afterEach(() => void vi.useRealTimers());
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const second = { ...balanceVars, idempotencyKey: '7f1d1a52-6b7e-4a53-9f43-6f1f0b7f3c11' };

  /** As a sheet sends it: what it is told, and when. */
  function press(qc: QueryClient, vars: unknown) {
    const told = { at: undefined as number | undefined, outcome: undefined as unknown };
    const from = Date.now();
    void sendRegistered(qc, RECORD_BALANCE_KEY, vars).then((outcome) => {
      told.outcome = outcome;
      told.at = Date.now() - from;
    });
    return told;
  }
  const keysOf = (api: { fetch: ReturnType<typeof vi.fn> }) =>
    (api.fetch.mock.calls as [string, RequestInit][]).map(([, init]) =>
      new Headers(init.headers).get('idempotency-key'),
    );
  /** Silent about the first write for good, and answers any other. */
  const silentAbout = (key: string) => ({
    fetch: vi.fn((_path: string, init?: RequestInit) =>
      new Headers(init?.headers).get('idempotency-key') === key
        ? new Promise<Response>((_, reject) =>
            setTimeout(() => reject(new SilentWriteError()), 45_000),
          )
        : Promise.resolve(json(entryDto, 201)),
    ),
  });

  it('is let go of with it, is stored, and goes out after it under its own key', async () => {
    const api = silentAbout(KEY);
    const qc = appClient(api);
    const ahead = press(qc, balanceVars);
    await pass(5000);
    const behind = press(qc, second);
    await pass(39_000);
    expect([ahead.outcome, behind.outcome]).toEqual([undefined, undefined]);
    await pass(2000);
    expect([ahead.outcome, behind.outcome]).toEqual(['parked', 'parked']);
    expect(behind.at).toBeLessThanOrEqual(45_000);
    expect(qc.getMutationCache().getAll().map(isWaitedFor)).toEqual([false, false]);
    expect(queueStuck.value).toBe(true);

    /* The one after them does not wait at all. */
    const last = press(qc, { ...second, idempotencyKey: '1b0c9a6e-2f0d-4a59-8d5b-0a7f3f3f1d22' });
    await pass(1000);
    expect(last.outcome).toBe('parked');

    await pass(200_000);
    expect(keysOf(api)).toEqual([KEY, KEY, KEY, KEY, second.idempotencyKey, expect.any(String)]);
    expect(unsavedWrites(qc)).toEqual([expect.objectContaining({ code: 'network' })]);
    expect(queueStuck.value).toBe(false);
  });

  it('is let go of in time when the one ahead is held by another tab', async () => {
    const api = { fetch: vi.fn(async () => json(entryDto, 201)) };
    const cache = new SessionMutationCache().inTurns(() => false);
    const qc = appClient(api, {}, () => OWNER, cache);
    const told = press(qc, balanceVars);
    await pass(44_000);
    expect(told.outcome).toBeUndefined();
    await pass(1500);
    expect(told.outcome).toBe('parked');
    expect(qc.getMutationCache().getAll().map(isWaitedFor)).toEqual([false]);
    expect(api.fetch).not.toHaveBeenCalled();
  });

  it('is waited for behind one that is only slow', async () => {
    const answers: (() => void)[] = [];
    const api = {
      fetch: vi.fn(
        () => new Promise<Response>((yes) => answers.push(() => yes(json(entryDto, 201)))),
      ),
    };
    const qc = appClient(api);
    press(qc, balanceVars);
    const behind = press(qc, second);
    await pass(30_000);
    answers[0]!();
    await pass(1000);
    expect(behind.outcome).toBeUndefined();
    answers[1]!();
    await pass(1000);
    expect(behind.outcome).toBe('sent');
  });
});

describe('a write restored from IndexedDB that the server refuses', () => {
  it('is kept: nobody on this start made it, so nobody is waiting for it', async () => {
    const previous = appClient(server(accountGone));
    onlineManager.setOnline(false);
    void write(previous, RECORD_BALANCE_KEY, balanceVars);
    await paused(previous);
    const stored = persist(previous);
    onlineManager.setOnline(true);

    const qc = appClient(server(accountGone));
    hydrate(qc, stored);
    await replayOfflineMutations(qc);
    await settled(qc);

    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({
        mutationKey: RECORD_BALANCE_KEY,
        variables: balanceVars,
        code: 'NOT_FOUND',
      }),
    ]);
  }, 15000);

  it('is kept when it came across an app update without its snapshot', async () => {
    const previous = appClient(server(accountGone));
    onlineManager.setOnline(false);
    void write(previous, EDIT_BALANCE_KEY, editVars);
    await paused(previous);
    const stored = persist(previous);
    onlineManager.setOnline(true);
    // What `acrossReleases` does to a write it carries over.
    for (const m of stored.mutations) m.state.context = undefined;

    const qc = appClient(
      server((_path, init) =>
        init?.method === 'PATCH'
          ? json({ code: 'entry_not_latest', message: 'Only the newest entry' }, 409)
          : json([]),
      ),
    );
    hydrate(qc, stored);
    await replayOfflineMutations(qc);
    await settled(qc);

    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({
        mutationKey: EDIT_BALANCE_KEY,
        variables: editVars,
        code: 'entry_not_latest',
      }),
    ]);
  }, 15000);

  it('is neither kept nor shown when it was made by another account', async () => {
    // Its amounts and names are the other person's; the person signed in now
    // can neither send it nor see it. The control is the first test above: the
    // same write, made by the person signed in now, is kept.
    const previous = appClient(server(accountGone), {}, () => SOMEONE_ELSE);
    onlineManager.setOnline(false);
    void write(previous, RECORD_BALANCE_KEY, { ...balanceVars, ownerId: SOMEONE_ELSE });
    await paused(previous);
    const stored = persist(previous);
    onlineManager.setOnline(true);

    const qc = appClient(server(accountGone));
    hydrate(qc, stored);
    await replayOfflineMutations(qc);
    await settled(qc);

    expect(qc.getMutationCache().getAll()[0]?.state.error).toBeInstanceOf(ForeignWriteError);
    expect(unsavedWrites(qc)).toEqual([]);
  }, 15000);

  it('is not kept when this release has no code for it and it was made by another account', async () => {
    // Refused before any code could check whose it is; whose it is still decides.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const RETIRED_KEY = ['accounts', 'retired-write'];
    const previous = appClient(server(accountGone), {}, () => SOMEONE_ELSE);
    // The earlier release had this write in its offline queue.
    previous.setMutationDefaults(RETIRED_KEY, {
      ...PARKED_OFFLINE,
      mutationFn: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    onlineManager.setOnline(false);
    void write(previous, RETIRED_KEY, { ownerId: SOMEONE_ELSE, amount: '777' });
    await paused(previous);
    const stored = persist(previous);
    onlineManager.setOnline(true);

    const qc = appClient(server(accountGone));
    hydrate(qc, stored);
    await replayOfflineMutations(qc);
    await settled(qc);

    expect(qc.getMutationCache().getAll()[0]?.state.error).toBeInstanceOf(UnreplayableWriteError);
    expect(unsavedWrites(qc)).toEqual([]);
    logged.mockRestore();
  }, 15000);

  it('is kept when this release has no code to send it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const RETIRED_KEY = ['accounts', 'retired-write'];
    const previous = appClient(server(accountGone));
    // The earlier release had this write in its offline queue.
    previous.setMutationDefaults(RETIRED_KEY, {
      ...PARKED_OFFLINE,
      mutationFn: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    onlineManager.setOnline(false);
    void write(previous, RETIRED_KEY, { ownerId: OWNER, amount: '777' });
    await paused(previous);
    const stored = persist(previous);
    onlineManager.setOnline(true);

    const qc = appClient(server(accountGone));
    hydrate(qc, stored);
    await replayOfflineMutations(qc);
    await settled(qc);

    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({ mutationKey: RETIRED_KEY, status: null, code: 'unreplayable' }),
    ]);
    logged.mockRestore();
  }, 15000);
});

/** A balance parked offline and refused when it went out: what the list starts with. */
async function refusedBalance(api: ApiClient): Promise<QueryClient> {
  const qc = appClient(api);
  onlineManager.setOnline(false);
  void write(qc, RECORD_BALANCE_KEY, balanceVars);
  await paused(qc);
  onlineManager.setOnline(true);
  await settled(qc);
  expect(unsavedWrites(qc)).toHaveLength(1);
  return qc;
}

describe('sending an unsaved write again', () => {
  it('sends it as it was made, under the same key, and lets it go once it is saved', async () => {
    let refuse = true;
    const api = server(() => (refuse ? accountGone() : json(entryDto, 201)));
    const qc = await refusedBalance(api);
    const [unsaved] = unsavedWrites(qc);
    const posts = () =>
      vi
        .mocked(api.fetch)
        .mock.calls.filter(([, init]) => init?.method === 'POST')
        .map(([path, init]) => [
          path,
          new Headers(init?.headers).get('idempotency-key'),
          typeof init?.body === 'string' ? typedBody(init.body) : init?.body,
        ]);
    const refused = posts().at(-1);
    const before = posts().length;
    refuse = false;

    await expect(retryUnsaved(qc, unsaved!.id)).resolves.toBe('sent');

    expect(posts()).toHaveLength(before + 1);
    expect(posts().at(-1)).toEqual(refused);
    expect(refused?.[1]).toBe(KEY);
    expect(unsavedWrites(qc)).toEqual([]);
  }, 15000);

  it('keeps it in its place, with the new reason, when it is refused again', async () => {
    let answer = accountGone;
    const qc = await refusedBalance(server(() => answer()));
    onlineManager.setOnline(false);
    void write(qc, EDIT_BALANCE_KEY, editVars);
    await paused(qc);
    onlineManager.setOnline(true);
    await settled(qc);
    const [first, second] = unsavedWrites(qc);
    answer = () => json({ code: 'recorded_before_previous', message: 'Too early' }, 409);

    await expect(retryUnsaved(qc, first!.id)).rejects.toThrow();

    expect(unsavedWrites(qc)).toEqual([
      {
        ...first,
        revision: expect.any(String),
        code: 'recorded_before_previous',
        status: 409,
        refusedAt: expect.any(Number),
      },
      second,
    ]);
  }, 15000);

  it('lets it go when it is parked again, and keeps it again if that is refused', async () => {
    const qc = await refusedBalance(server(accountGone));
    const [unsaved] = unsavedWrites(qc);

    onlineManager.setOnline(false);
    await expect(retryUnsaved(qc, unsaved!.id)).resolves.toBe('parked');
    expect(unsavedWrites(qc)).toEqual([]);

    onlineManager.setOnline(true);
    await settled(qc);
    expect(unsavedWrites(qc)).toEqual([
      { ...unsaved, revision: expect.any(String), refusedAt: expect.any(Number) },
    ]);
  }, 15000);
});

describe('dismissing an unsaved write', () => {
  it('forgets that one and keeps the rest', async () => {
    const qc = await refusedBalance(server(accountGone));
    onlineManager.setOnline(false);
    void write(qc, EDIT_BALANCE_KEY, editVars);
    await paused(qc);
    onlineManager.setOnline(true);
    await settled(qc);
    const [first, second] = unsavedWrites(qc);

    dismissUnsaved(qc, first!.id);

    expect(unsavedWrites(qc)).toEqual([second]);
  }, 15000);
});

describe('the list of unsaved writes', () => {
  it('crosses an app update, as the parked writes do', async () => {
    // It is the only copy of what the person did, like a parked write; a
    // cached answer from the previous release is dropped, this is not.
    const qc = await refusedBalance(server(accountGone));
    let stored: PersistedClient | undefined;
    const indexedDb: Persister = {
      persistClient: async (client) => {
        stored = JSON.parse(JSON.stringify(client)) as PersistedClient;
      },
      restoreClient: async () => stored,
      removeClient: async () => {
        stored = undefined;
      },
    };
    await persistQueryClientSave({
      queryClient: qc,
      persister: indexedDb,
      buster: 'previous-release',
    });

    const next = newClient();
    await persistQueryClientRestore({
      queryClient: next,
      persister: acrossReleases(indexedDb, { release: 'this-release', maxAge: PERSIST_MAX_AGE }),
      buster: 'this-release',
    });

    expect(unsavedWrites(next)).toEqual(unsavedWrites(qc));
  }, 15000);
});

describe('what the composition root registers', () => {
  it('keeps the writes restored on a start: the watch is on before the cache comes back', async () => {
    const previous = appClient(server(accountGone));
    onlineManager.setOnline(false);
    void write(previous, RECORD_BALANCE_KEY, balanceVars);
    await paused(previous);
    const stored = persist(previous);
    onlineManager.setOnline(true);

    const qc = newClient();
    registerOfflineWrites(qc, server(accountGone), () => OWNER);
    hydrate(qc, stored);
    await replayOfflineMutations(qc);
    await settled(qc);

    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({ mutationKey: RECORD_BALANCE_KEY, code: 'NOT_FOUND' }),
    ]);
  }, 15000);
});
