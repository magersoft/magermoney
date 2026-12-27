import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { SystemClock } from '@magermoney/domain';
import { demoData, type AccountKey, type GoalKey, type SourceKey } from './demo-data';

/**
 * Makes, opens and removes an invented person on the LOCAL stack, for reviews,
 * screenshots and end-to-end runs. Run it from `apps/web`:
 *
 *   bun --env-file=<file> e2e/support/demo-user.ts create            the full account
 *   bun --env-file=<file> e2e/support/demo-user.ts create --empty    a person with nothing yet
 *   bun --env-file=<file> e2e/support/demo-user.ts session <email>   a fresh session for one made earlier
 *   bun --env-file=<file> e2e/support/demo-user.ts delete <email>
 *
 * It needs the same variables as the e2e specs: `E2E_SUPABASE_URL`,
 * `E2E_SUPABASE_ANON_KEY`, `E2E_SUPABASE_SERVICE_ROLE_KEY` (all from
 * `supabase status -o env`) and `E2E_API_URL`. `E2E_BASE_URL` is the web app
 * the session is written for, `E2E_EMAIL_PREFIX` keeps one agent's people
 * apart from another's.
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

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** Invented months must never reach a real database, whatever the environment says. */
function localUrl(name: string): string {
  const url = required(name);
  if (!LOCAL_HOSTS.has(new URL(url).hostname))
    throw new Error(`${name} must point at the local stack`);
  return url;
}

const webOrigin = () => new URL(process.env.E2E_BASE_URL ?? 'http://localhost:5173').origin;

const adminClient = () =>
  createClient(localUrl('E2E_SUPABASE_URL'), required('E2E_SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });

/** Refuses anyone this script did not make: the stack is shared with other work. */
function assertDemoEmail(email: string): void {
  if (!email.startsWith(EMAIL_PREFIX) || !email.endsWith(EMAIL_DOMAIN))
    throw new Error(`Only ${EMAIL_PREFIX}*${EMAIL_DOMAIN} belongs to this script`);
}

async function signIn(admin: SupabaseClient, email: string): Promise<Session> {
  const { data: link, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  if (error) throw error;
  const anon = createClient(localUrl('E2E_SUPABASE_URL'), required('E2E_SUPABASE_ANON_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error: refused } = await anon.auth.verifyOtp({
    token_hash: link.properties.hashed_token,
    type: 'magiclink',
  });
  if (refused) throw refused;
  return data.session!;
}

/** What `browser.newContext({ storageState })` takes: the app opens already signed in. */
export function storageState(session: Session) {
  const project = new URL(localUrl('E2E_SUPABASE_URL')).hostname.split('.')[0];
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

export async function demoSession(email: string): Promise<Session> {
  assertDemoEmail(email);
  return signIn(adminClient(), email);
}

async function insert(
  admin: SupabaseClient,
  table: string,
  rows: Record<string, unknown>[],
): Promise<void> {
  const { error } = await admin.from(table).insert(rows);
  if (error) throw new Error(`${table}: ${error.message}`);
}

async function fill(admin: SupabaseClient, session: Session): Promise<void> {
  const userId = session.user.id;
  const data = demoData(new SystemClock().today());
  const api = async <T = { id: string }>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> => {
    const res = await fetch(`${localUrl('E2E_API_URL')}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${session.access_token}`,
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${await res.text()}`);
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

export interface DemoUser {
  id: string;
  email: string;
  session: Session;
}

/** A new person, filled unless `empty`. A failure half-way leaves nobody behind. */
export async function createDemoUser(options: { empty?: boolean } = {}): Promise<DemoUser> {
  const admin = adminClient();
  const email = `${EMAIL_PREFIX}${Date.now()}-${crypto.randomUUID().slice(0, 8)}${EMAIL_DOMAIN}`;
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error) throw error;
  const { id } = data.user;
  try {
    const session = await signIn(admin, email);
    if (!options.empty) await fill(admin, session);
    return { id, email, session };
  } catch (cause) {
    await admin.auth.admin.deleteUser(id);
    throw cause;
  }
}

/** Removes the person and, by cascade, everything they own. False when there is no such person. */
export async function deleteDemoUser(email: string): Promise<boolean> {
  assertDemoEmail(email);
  const admin = adminClient();
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const user = data.users.find((u) => u.email === email);
    if (user) {
      const { error: refused } = await admin.auth.admin.deleteUser(user.id);
      if (refused) throw refused;
      return true;
    }
    if (data.users.length < 200) return false;
  }
}

const stateFile = (email: string) =>
  join(tmpdir(), 'magermoney-demo', `${email.split('@')[0]}.json`);

/** The session goes to a file only its owner can read, never to the terminal. */
function saveState(email: string, session: Session): string {
  const file = stateFile(email);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(storageState(session)), { mode: 0o600 });
  return file;
}

function explain(email: string, file: string): void {
  console.log(`email:          ${email}`);
  console.log(`storage state:  ${file}`);
  console.log(`  Playwright:   browser.newContext({ storageState: '<that file>' })`);
  console.log(`  by hand:      ask for a link at ${webOrigin()}/sign-in with this email and`);
  console.log(`                open it from the local mailbox at http://127.0.0.1:54324`);
  console.log(`delete:         bun --env-file=<file> e2e/support/demo-user.ts delete ${email}`);
}

if (import.meta.main) {
  const [command, argument] = process.argv.slice(2);
  if (command === 'create') {
    const user = await createDemoUser({ empty: argument === '--empty' });
    explain(user.email, saveState(user.email, user.session));
  } else if (command === 'session' && argument) {
    explain(argument, saveState(argument, await demoSession(argument)));
  } else if (command === 'delete' && argument) {
    const gone = await deleteDemoUser(argument);
    rmSync(stateFile(argument), { force: true });
    console.log(gone ? `deleted ${argument}` : `no such user: ${argument}`);
    if (!gone) process.exitCode = 1;
  } else {
    console.error('usage: demo-user.ts create [--empty] | session <email> | delete <email>');
    process.exitCode = 1;
  }
}
