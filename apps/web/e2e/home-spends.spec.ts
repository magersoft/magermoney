import type { AccountDto, SpendDto } from '@magermoney/contracts';
import { expect, test, type Person } from './fixtures/local';
import { client } from './support/demo-user';
import { monthBack } from './support/sheet-months';

/**
 * F4 and F4а of docs/design/budget-spending.md, from the first Spend to «free»: a Spend
 * is corrected on the server, the Account follows it or stands, and Home reads both. The
 * rules are tested in `packages/domain` on a model of an Account; this is the real one.
 */
const inDays = (days: number) => {
  const at = new Date();
  at.setDate(at.getDate() + days);
  at.setHours(12, 0, 0, 0);
  return at;
};
const dayOf = (at: Date) => {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
};

/** Closed three days ago with $2 000 on the card; $640 of rent were due the day after, and $960 are for food. */
async function closed(person: Person, api: string) {
  const send = async <T>(method: string, path: string, body: object, headers: object = {}) => {
    const res = await fetch(api + path, {
      method,
      headers: {
        authorization: `Bearer ${(await person.session()).access_token}`,
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
    });
    expect(res.ok, `${method} ${path}: ${res.status}`).toBe(true);
    return (await res.json()) as T;
  };
  await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
  const before = inDays(-5).toISOString();
  const card = await person.createAccount('Everyday', before);
  const other = await person.createAccount('Aside', before);
  await person.api('POST', '/budgets', {
    name: 'Food',
    monthlyLimit: '960',
    currency: 'USD',
    activeFrom: '2024-01-01',
  });
  await person.api('POST', '/expenses', {
    name: 'Rent',
    categoryName: 'Home',
    amount: '640',
    currency: 'USD',
    period: 'monthly',
    billingDay: inDays(-2).getDate(),
    activeFrom: '2024-01-01',
  });

  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const id = crypto.randomUUID();
  const insert = async (table: string, row: object) => {
    const { error } = await admin.from(table).insert({ ...row, user_id: person.id });
    if (error) throw new Error('Could not seed ' + table);
  };
  await insert('snapshots', {
    id,
    month: monthBack(1).firstDay,
    kind: 'closed',
    taken_on: dayOf(inDays(-3)),
    created_at: inDays(-3).toISOString(),
    planned_outgo_usd: '1600',
  });
  for (const [account, amount] of [
    [card.id, '2000'],
    [other.id, '300'],
  ] as const) {
    await insert('snapshot_balances', {
      snapshot_id: id,
      account_id: account,
      amount,
      currency: 'USD',
    });
    await person.api('POST', `/accounts/${account}/balances`, {
      amount,
      recordedAt: inDays(-1).toISOString(),
    });
  }

  const seen = async () => {
    const accounts = (await (await person.api('GET', '/accounts')).json()) as AccountDto[];
    const { balance, current, stated } = accounts.find((a) => a.id === card.id)!;
    const ref = (entry: typeof current) => entry && { id: entry.id, version: entry.version };
    return { balance, seen: { current: ref(current), stated: ref(stated) } };
  };
  return {
    spend: async (amount: string) =>
      send<SpendDto>(
        'POST',
        '/spends',
        {
          way: 'debit',
          accountId: card.id,
          amount,
          currency: 'USD',
          spentOn: dayOf(new Date()),
          seen: (await seen()).seen,
        },
        { 'idempotency-key': crypto.randomUUID() },
      ),
    correct: async ({ id: spend, version }: SpendDto, amount: string) =>
      send(
        'PATCH',
        `/spends/${spend}`,
        { amount, seen: (await seen()).seen },
        { 'record-version': version },
      ),
    write: (amount: string) => person.api('POST', `/accounts/${card.id}/balances`, { amount }),
    balance: async () => Number((await seen()).balance),
  };
}

for (const { how, between, after, card, gone, free } of [
  { how: 'F4, with no balance by hand', card: 1250, gone: '750', free: '210' },
  {
    how: 'F4, with a right balance in between',
    between: '1260',
    card: 1250,
    gone: '750',
    free: '210',
  },
  {
    how: 'F4, with a right balance after both',
    after: '1250',
    card: 1250,
    gone: '750',
    free: '210',
  },
  {
    how: 'F4а, with the old balance confirmed',
    after: '1890',
    card: 1890,
    gone: '110',
    free: '850',
  },
])
  test(`$100 corrected to $740 and another $10 do not pay the rent: ${how}`, async ({
    page,
    person,
    environment,
  }) => {
    const account = await closed(person, environment.api);
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto('/');
    await expect(page.getByTestId('vessel-headline')).toContainText('960');

    /* In between it is the balance that would be right once the first is corrected. */
    const first = await account.spend('100');
    if (between) await account.write(between);
    await account.spend('10');
    if (after) await account.write(after);
    await account.correct(first, '740');
    expect(await account.balance()).toBe(card);

    await page.reload();
    const vessel = page.getByTestId('dash-vessel');
    await expect(vessel.getByTestId('vessel-headline')).toContainText(free);
    await expect(vessel.getByTestId('vessel-gone')).toContainText(gone);
    await expect(vessel).not.toHaveAttribute('data-reason');
  });

test.describe('while the list of Spends is not coming', () => {
  /* What is taken away here must not be answered by a worker instead. */
  test.use({ serviceWorkers: 'block' });

  test('says that the numbers are read anew, and gives none by a list the server refuses', async ({
    page,
    person,
    environment,
  }) => {
    const account = await closed(person, environment.api);
    const first = await account.spend('100');
    await account.write('1260');
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto('/');
    const vessel = page.getByTestId('dash-vessel');
    const free = vessel.getByTestId('vessel-headline');
    const retry = vessel.getByRole('button', { name: 'Повторить' });
    await expect(free).toContainText('860');

    /* In the balance already: nothing of the Account is new, only the list is. */
    await account.correct(first, '740');
    expect(await account.balance()).toBe(1260);
    const lists = /\/spends\?/;
    await page.route(lists, (route) => route.fulfill({ status: 500, body: '{}' }));
    await page.reload();
    await expect(vessel).toHaveAttribute('data-reason', 'spends-not-loaded');
    await expect(free).not.toContainText('860');
    await page.unroute(lists);
    await retry.click();
    await expect(free).toContainText('220');

    /* A newer balance, and its list hangs: at once a word of it, and after 12 s a way out. */
    await account.write('1200');
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route(lists, async (route) => {
      await held;
      await route.continue();
    });
    /* After the first frame, as over a network: before it Home has nothing old to show. */
    await page.route(/\/accounts$/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    await page.waitForTimeout(1500); // The device keeps the answers of the last second a second later.
    await page.reload();
    await expect(page.getByTestId('connection')).toContainText('Обновляем…', { timeout: 3000 });
    await expect(vessel.getByTestId('vessel-gone')).toContainText('740');
    await expect(retry).toBeVisible({ timeout: 15_000 });
    answer();
    await expect(vessel).not.toHaveAttribute('data-reason');
    await expect(vessel.getByTestId('vessel-gone')).toContainText('800');
  });
});
