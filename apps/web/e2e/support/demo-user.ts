import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { SystemClock } from '@magermoney/domain';
import { demoData, type AccountKey, type GoalKey, type SourceKey } from './demo-data';

/**
 * Makes, opens and removes an invented person on the LOCAL stack, for reviews,
 * screenshots and end-to-end runs. Run it from `apps/web`:
 *
 *   bun --env-file=<file> e2e/support/demo-user.ts create            the full account
 *   bun --env-file=<file> e2e/support/demo-user.ts create --empty    a person with nothing yet
 *   bun --env-file=<file> e2e/support/demo-user.ts session <run>   a fresh session for one made earlier
 *   bun --env-file=<file> e2e/support/demo-user.ts delete <run>
 *
 * It needs the same variables as the e2e specs: `E2E_SUPABASE_URL`,
 * `E2E_SUPABASE_ANON_KEY`, `E2E_SUPABASE_SERVICE_ROLE_KEY` (all from
 * `supabase status -o env`) and `E2E_API_URL`. `E2E_BASE_URL` is the web app
 * the session is written for, `E2E_EMAIL_PREFIX` keeps one agent's people
 * apart from another's. Keep the printed run name to renew or delete a user.
 * Each run has a private temporary directory outside the checkout.
 *
 * What the person does by hand goes through the API, so its rules hold. The
 * closed months, their rates and the connected currencies are written straight
 * to the database: the server closes only by its own clock, and connecting a
 * currency through the API asks a rate provider and changes the rates everyone
 * on this stack shares.
 */

const EMAIL_DOMAIN = '@magermoney.test';
const EMAIL_PREFIX = process.env.E2E_EMAIL_PREFIX ?? 'demo-';
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

class DemoError extends Error {}

export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new DemoError(`${name} is not set`);
  return value;
}

/** All three endpoints must stay on the local stack. */
export function localUrl(name: string, fallback?: string): URL {
  const raw = process.env[name] ?? fallback ?? required(name);
  const url = URL.parse(raw);
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    !LOCAL_HOSTS.has(url.hostname) ||
    url.username ||
    url.password
  )
    throw new DemoError(`${name} must point at the local stack`);
  return url;
}

const webOrigin = () => localUrl('E2E_BASE_URL', 'http://localhost:5173').origin;

const localFetch: typeof fetch = async (input, init) => {
  try {
    return await fetch(input, { ...init, redirect: 'error' });
  } catch {
    throw new DemoError('Could not reach the local stack');
  }
};

export const client = (keyName: string) =>
  createClient(localUrl('E2E_SUPABASE_URL').href, required(keyName), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: localFetch },
  });

export async function signIn(admin: SupabaseClient, id: string, email: string): Promise<Session> {
  const { data: link, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  if (error || link.user.id !== id) throw new DemoError('Could not create a sign-in link');
  const anon = client('E2E_SUPABASE_ANON_KEY');
  const { data, error: refused } = await anon.auth.verifyOtp({
    token_hash: link.properties.hashed_token,
    type: 'magiclink',
  });
  if (refused || data.session?.user.id !== id)
    throw new DemoError('Could not open the demo session');
  return data.session;
}

/** What `browser.newContext({ storageState })` takes: the app opens already signed in. */
export function storageState(session: Session) {
  const project = localUrl('E2E_SUPABASE_URL').hostname.split('.')[0];
  return {
    cookies: [],
    origins: [
      {
        origin: webOrigin(),
        localStorage: [{ name: `sb-${project}-auth-token`, value: JSON.stringify(session) }],
      },
    ],
  };
}

async function insert(
  admin: SupabaseClient,
  table: string,
  rows: Record<string, unknown>[],
): Promise<void> {
  const { error } = await admin.from(table).insert(rows);
  if (error) throw new DemoError(`Could not seed ${table}`);
}

export async function fillDemo(admin: SupabaseClient, session: Session): Promise<void> {
  const userId = session.user.id;
  const data = demoData(new SystemClock().today());
  const api = async <T = { id: string }>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> => {
    const res = await localFetch(new URL(path, localUrl('E2E_API_URL')), {
      method,
      headers: {
        authorization: `Bearer ${session.access_token}`,
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) throw new DemoError(`Could not seed ${path.split('/')[1]} (HTTP ${res.status})`);
    return (await res.json()) as T;
  };
  const noon = (day: string) => `${day}T09:00:00.000Z`;

  await api('GET', '/me');
  await insert(
    admin,
    'user_currencies',
    data.currencies.map((code) => ({ user_id: userId, code })),
  );
  await api('PATCH', '/me', data.profile);
  // The rates of the closes, as the person's own: the shared ones start later than the history does.
  await insert(
    admin,
    'rates',
    [{ day: data.closes[0]!.firstDay, rates: data.closes[0]!.rates }]
      .concat(data.closes.map((c) => ({ day: c.takenOn, rates: c.rates })))
      .flatMap(({ day, rates }) =>
        Object.entries(rates).map(([base, value]) => ({
          base,
          value,
          date: day,
          source: 'manual',
          user_id: userId,
        })),
      ),
  );

  const goals = new Map<GoalKey, string>();
  for (const g of data.goals) goals.set(g.key, (await api('POST', '/goals', g.input)).id);

  const accounts = new Map<AccountKey, string>();
  for (const { key, goal, input } of data.accounts) {
    const first = data.closes[0]!;
    const { id } = await api('POST', '/accounts', {
      ...input,
      openingBalance: { amount: first.balances[key], recordedAt: noon(first.takenOn) },
    });
    accounts.set(key, id);
    if (goal) await api('PATCH', `/accounts/${id}`, { goalId: goals.get(goal)! });
    for (const close of data.closes.slice(1))
      await api('POST', `/accounts/${id}/balances`, {
        amount: close.balances[key],
        recordedAt: noon(close.takenOn),
      });
  }

  const sources = new Map<SourceKey, string>();
  for (const { key, account, input } of data.sources)
    sources.set(
      key,
      (
        await api('POST', '/income-sources', {
          ...input,
          ...(account ? { defaultAccountId: accounts.get(account)! } : {}),
        })
      ).id,
    );
  for (const { source, ...inflow } of data.inflows)
    await api('POST', '/inflows', { ...inflow, incomeSourceId: sources.get(source)! });

  for (const input of data.expenses) await api('POST', '/expenses', input);
  for (const input of data.budgets) await api('POST', '/budgets', input);

  const asset = await api('POST', '/assets', data.asset.input);
  for (const v of data.asset.valuations) await api('POST', `/assets/${asset.id}/valuations`, v);

  for (const e of data.recent) {
    if (e.kind === 'balance')
      await api('POST', `/accounts/${accounts.get(e.account)!}/balances`, {
        amount: e.amount,
        recordedAt: noon(e.on),
      });
    else if (e.kind === 'transfer')
      await api('POST', '/transfers', {
        fromAccountId: accounts.get(e.from)!,
        toAccountId: accounts.get(e.to)!,
        amountSent: e.sent,
        amountReceived: e.received,
        occurredAt: noon(e.on),
        note: e.note ?? null,
      });
    else
      await api('POST', '/inflows', {
        incomeSourceId: sources.get(e.source)!,
        amount: e.amount,
        receivedOn: e.on,
        accountId: accounts.get(e.account)!,
        creditedAmount: e.credited,
        note: e.note ?? null,
      });
  }

  const months = [
    ...data.legacy.map((l) => ({ ...l, id: crypto.randomUUID(), kind: 'legacy' as const })),
    ...data.closes.map((c) => ({ ...c, id: crypto.randomUUID(), kind: 'closed' as const })),
  ];
  await insert(
    admin,
    'snapshots',
    months.map((m) => ({
      id: m.id,
      user_id: userId,
      month: m.firstDay,
      kind: m.kind,
      taken_on: m.takenOn,
      planned_outgo_usd: m.kind === 'closed' ? m.plannedOutgoUsd : null,
      comment: m.kind === 'closed' ? m.comment : null,
    })),
  );
  const closed = months.filter((m) => m.kind === 'closed');
  await insert(
    admin,
    'snapshot_totals',
    months
      .filter((m) => m.kind === 'legacy')
      .flatMap((m) =>
        m.totals.map(([currency, amount]) => ({
          snapshot_id: m.id,
          user_id: userId,
          currency,
          amount,
        })),
      ),
  );
  await insert(
    admin,
    'snapshot_balances',
    closed.flatMap((m) =>
      data.accounts.map(({ key, input }) => ({
        snapshot_id: m.id,
        user_id: userId,
        account_id: accounts.get(key)!,
        amount: m.balances[key],
        currency: input.currency,
      })),
    ),
  );
  await insert(
    admin,
    'snapshot_rates',
    closed.flatMap((m) =>
      Object.entries(m.rates).map(([base, value]) => ({
        snapshot_id: m.id,
        user_id: userId,
        base,
        value_in_usd: value,
      })),
    ),
  );
}

// A fixed OS temp root keeps state outside git even if TMPDIR points into a checkout.
const runPrefix = '/tmp/magermoney-demo-';
const runPattern = /^magermoney-demo-[a-zA-Z0-9]{6}$/;
const trackedRunPrefix = '/tmp/magermoney-e2e-';
const trackedRunPattern = /^magermoney-e2e-[a-zA-Z0-9]{6}$/;
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function runDirectory(run: string): string {
  if (!runPattern.test(run)) throw new DemoError('Invalid local run directory');
  const dir = join('/tmp', run);
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat?.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
    throw new DemoError('Demo run directory is missing or unsafe');
  return dir;
}

function writeUserRecord(dir: string, id: string, pid?: number) {
  const pending = join(dir, 'user.pending');
  try {
    writeFileSync(pending, JSON.stringify({ id, stack: localUrl('E2E_SUPABASE_URL').href, pid }), {
      flag: 'wx',
      mode: 0o600,
    });
    renameSync(pending, join(dir, 'user.json'));
  } finally {
    rmSync(pending, { force: true });
  }
}

function readUserRecord(dir: string): { id: string; stack: string; pid?: number } {
  const file = openSync(
    join(dir, 'user.json'),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(file);
    if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
      throw new DemoError('Demo user file is unsafe');
    const { id, stack, pid } = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof id !== 'string' || !uuidPattern.test(id) || typeof stack !== 'string')
      throw new DemoError('Invalid local user record');
    return { id, stack, pid };
  } finally {
    closeSync(file);
  }
}

function savedUserId(dir: string) {
  const { id, stack } = readUserRecord(dir);
  if (stack !== localUrl('E2E_SUPABASE_URL').href)
    throw new DemoError('Demo user file does not match the local stack');
  return id;
}

function processIsGone(pid: number) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

export async function recoverTrackedLocalUsers(admin: SupabaseClient) {
  const currentStack = localUrl('E2E_SUPABASE_URL').href;
  for (const run of readdirSync('/tmp').filter((name) => trackedRunPattern.test(name))) {
    // Another runner may remove its own directory as we read it.
    const stat = lstatSync(join('/tmp', run), { throwIfNoEntry: false });
    if (!stat?.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
      continue;

    const dir = join('/tmp', run);
    let record: ReturnType<typeof readUserRecord>;
    try {
      record = readUserRecord(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    const { id, stack, pid } = record;
    if (
      stack !== currentStack ||
      !pid ||
      !Number.isSafeInteger(pid) ||
      pid <= 0 ||
      !processIsGone(pid)
    )
      continue;
    await deleteLocalUser(admin, id);
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function createTrackedLocalUser(admin: SupabaseClient, prefix: string) {
  const dir = mkdtempSync(trackedRunPrefix);
  let user: Awaited<ReturnType<typeof createLocalUser>> | undefined;
  try {
    // A kill between server-side creation and this record can still leave a user.
    user = await createLocalUser(admin, prefix);
    writeUserRecord(dir, user.id, process.pid);
  } catch (error) {
    if (user) await deleteLocalUser(admin, user.id);
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }

  return {
    user,
    cleanup: async () => {
      await deleteLocalUser(admin, savedUserId(dir));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function saveState(dir: string, session: Session): void {
  const file = join(dir, 'storage-state.json');
  const pending = join(dir, crypto.randomUUID());
  try {
    writeFileSync(pending, JSON.stringify(storageState(session)), { flag: 'wx', mode: 0o600 });
    renameSync(pending, file);
  } finally {
    rmSync(pending, { force: true });
  }
  console.log(`Run: ${basename(dir)}`);
  console.log(`Playwright storage state: ${file}`);
}

export async function createLocalUser(admin: SupabaseClient, prefix: string) {
  const email = `${prefix}${crypto.randomUUID()}${EMAIL_DOMAIN}`;
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error || !data.user) throw new DemoError('Could not create the demo user');
  return { id: data.user.id, email };
}

export async function deleteLocalUser(admin: SupabaseClient, id: string) {
  const { error } = await admin.auth.admin.deleteUser(id);
  if (error && error.status !== 404) throw new DemoError('Could not delete the demo user');
}

async function createDemoUser(admin: SupabaseClient, empty: boolean): Promise<void> {
  required('E2E_SUPABASE_ANON_KEY');
  if (!empty) localUrl('E2E_API_URL');
  const dir = mkdtempSync(runPrefix);
  let id: string | undefined;
  try {
    const user = await createLocalUser(admin, EMAIL_PREFIX);
    id = user.id;
    writeUserRecord(dir, id);
    const session = await signIn(admin, id, user.email);
    if (!empty) await fillDemo(admin, session);
    saveState(dir, session);
  } catch (error) {
    if (id) {
      const { error: refused } = await admin.auth.admin.deleteUser(id);
      if (refused && refused.status !== 404) {
        console.error(`Could not clean up the demo user. Retry delete with run ${basename(dir)}.`);
        throw error;
      }
    }
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

async function main([command, argument, ...extra]: string[]): Promise<void> {
  if (
    extra.length ||
    (command === 'create'
      ? argument !== undefined && argument !== '--empty'
      : !argument || (command !== 'session' && command !== 'delete'))
  )
    throw new DemoError('Usage: demo-user.ts create [--empty] | session <run> | delete <run>');

  webOrigin();
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  if (command === 'create') {
    await createDemoUser(admin, argument === '--empty');
    return;
  }

  const dir = runDirectory(argument!);
  const id = savedUserId(dir);
  if (command === 'session') {
    const { data, error } = await admin.auth.admin.getUserById(id);
    if (error || data.user.id !== id || !data.user.email)
      throw new DemoError('Could not find the saved demo user');
    saveState(dir, await signIn(admin, id, data.user.email));
    return;
  }

  await deleteLocalUser(admin, id);
  rmSync(dir, { recursive: true, force: true });
  console.log('Demo run deleted');
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof DemoError ? error.message : 'Demo user operation failed');
    process.exitCode = 1;
  }
}
