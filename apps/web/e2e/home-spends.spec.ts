import { expect, test, type Person } from './fixtures/local';
import { closedAt, inDays, otherPhone } from './support/spends';
import { DOUBLE_TAP_MS } from './support/double-tap';

/**
 * F4 and F4а of docs/design/budget-spending.md, from the first Spend to «free»: a Spend
 * is corrected on the server, the Account follows it or stands, and Home reads both. The
 * rules are tested in `packages/domain` on a model of an Account; this is the real one.
 */
/** Closed three days ago with $2 000 on the card; $640 of rent were due the day after, and $960 are for food. */
async function closed(person: Person, api: string) {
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

  await closedAt(
    person,
    inDays(-3),
    [
      { account: card.id, amount: '2000', currency: 'USD' },
      { account: other.id, amount: '300', currency: 'USD' },
    ],
    { planned_outgo_usd: '1600' },
  );
  const phone = otherPhone(person, api, card.id);
  await phone.write('2000', inDays(-1));
  await otherPhone(person, api, other.id).write('300', inDays(-1));
  return phone;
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
    await account.correct(first, { amount: '740' });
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

  test('a confirmed purchase survives both failed reads and a restart without freeing money', async ({
    page,
    person,
    environment,
    whileOffline,
  }) => {
    const ledger = await closed(person, environment.api);
    const first = await ledger.spend('100');
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto('/');
    const free = page.getByTestId('vessel-headline');
    await expect(free).toContainText('860');
    await page.getByTestId('quick-add').click();
    await page.getByTestId('segment-spend').click();
    await expect(page.getByTestId('spend-account').locator('select')).toHaveValue(first.accountId);
    await page.locator('[data-slot=quick-action-amount] input').fill('18');
    await page.waitForTimeout(DOUBLE_TAP_MS + 50);
    const reads = /\/(accounts$|spends\?)/;
    const failed = new Set<string>();
    const failReads = () =>
      page.route(reads, (route) => {
        const url = new URL(route.request().url());
        if (url.searchParams.get('limit') === '1') return route.continue();
        failed.add(url.pathname);
        return route.fulfill({ status: 503, json: { code: 'test', message: 'Unavailable' } });
      });
    const check = () =>
      page.evaluate(() => {
        const watch = () => {
          if (document.querySelector('[data-testid=vessel-headline]')?.textContent?.includes('860'))
            document.documentElement.dataset.tooMuch = 'yes';
        };
        new MutationObserver(watch).observe(document.documentElement, {
          subtree: true,
          characterData: true,
          childList: true,
        });
        watch();
      });
    await whileOffline(async () => {
      await page.locator('[data-slot=quick-action-confirm]').click();
      await expect(page.getByTestId('spend-form')).toBeHidden();
      await expect(free).toContainText('842');
      await check();
      await failReads();
    });
    await expect.poll(() => failed.size, { timeout: 15000 }).toBe(2);
    await expect.poll(() => ledger.balance()).toBe(1882);
    await expect(page.locator('html')).not.toHaveAttribute('data-too-much', 'yes');
    failed.clear();
    await page.reload();
    await check();
    await expect.poll(() => failed.size, { timeout: 15000 }).toBe(2);
    await expect(page.locator('html')).not.toHaveAttribute('data-too-much', 'yes');
    await page.unroute(reads);
    await page.reload();
    await expect(free).toContainText('842');
    await expect(page.getByTestId('vessel-gone')).toContainText('118');
    expect((await (await person.api('GET', '/spends')).json()).items).toHaveLength(2);
  });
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
    await account.correct(first, { amount: '740' });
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
