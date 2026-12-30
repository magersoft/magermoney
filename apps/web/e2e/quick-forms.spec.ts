import { DOUBLE_TAP_MS } from './support/double-tap';
import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { withKeyboard } from './support/phone-keyboard';

/**
 * What the "+" opens (TASK-137), in Chromium and WebKit: a balance written down
 * in four taps, the cursor and the keys that come with it, one rule for an empty
 * press, and a small phone on which nothing is cut or lies under the button.
 */

const KINDS = ['balance', 'spend', 'transfer', 'inflow'] as const;
const sheetOf = (page: Page) => page.locator('[data-slot="quick-action-sheet"]');
const amountOf = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const confirmOf = (page: Page) => page.locator('[data-slot="quick-action-confirm"]');

async function enter(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await expect(page.getByTestId('home-hide-amounts')).toBeVisible();
}
const plus = (page: Page) => page.getByTestId('quick-add').click();
async function kind(page: Page, name: (typeof KINDS)[number]) {
  await page.getByTestId(`segment-${name}`).click();
  await expect(page.getByTestId(`${name}-form`)).toBeVisible();
  if (name === 'spend') await page.waitForTimeout(DOUBLE_TAP_MS + 50);
}
/** Every write the page sends to the API. */
function writesOf(page: Page, environment: { api: string }) {
  const writes: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (
      url.origin === new URL(environment.api).origin &&
      !['GET', 'OPTIONS'].includes(request.method())
    )
      writes.push(`${request.method()} ${url.pathname}`);
  });
  return writes;
}

/** What an account looks like when its balance was last written some days ago. */
async function writtenDaysAgo(person: Person, name: string, days: number) {
  const recordedAt = new Date(Date.now() - days * 86_400_000).toISOString();
  const answer = await person.api('POST', '/accounts', {
    name,
    bank: 'Quick test provider',
    country: 'PT',
    currency: 'USD',
    kind: 'bank_account',
    openingBalance: { amount: '734.29', recordedAt },
  });
  return (await answer.json()) as { id: string; name: string };
}

/* The writes are counted on the page, and a worker's requests do not pass through it. */
test.use({ serviceWorkers: 'block' });

test('a balance is written from a cold start in four taps, including Save', async ({
  page,
  person,
  environment,
}) => {
  const [first] = [await person.createAccount('First'), await person.createAccount('Second')];
  await enter(page, person);
  const writes = writesOf(page, environment);
  await page.evaluate(() => {
    const seen = window as unknown as { taps: number };
    seen.taps = 0;
    document.addEventListener('pointerdown', () => (seen.taps += 1), true);
  });

  await plus(page);
  await expect(sheetOf(page).getByRole('heading', { name: 'Обновить остаток' })).toBeFocused();
  await expect(amountOf(page)).toHaveCount(0);
  await page.getByTestId(`balance-pick-${first.id}`).click();
  await expect(amountOf(page)).toHaveAttribute('inputmode', 'decimal');
  await expect(amountOf(page)).not.toBeFocused();
  await amountOf(page).click();
  await page.keyboard.type('810,5');
  await confirmOf(page).click();
  await expect(sheetOf(page)).toBeHidden();

  expect(writes).toEqual([`POST /accounts/${first.id}/balances`]);
  const taps = await page.evaluate(() => (window as unknown as { taps: number }).taps);
  expect(taps).toBe(4);
  const saved = (await (await person.api('GET', '/accounts')).json()) as {
    id: string;
    balance: string;
  }[];
  expect(saved.find((a) => a.id === first.id)?.balance).toMatch(/^810\.50*$/);
});

test('a round of balances always has the next account at the top, and a transfer does not count', async ({
  page,
  person,
}) => {
  const daily = await writtenDaysAgo(person, 'Daily', 1);
  const autumn = await writtenDaysAgo(person, 'Autumn', 90);
  const month = await writtenDaysAgo(person, 'Month', 30);
  await enter(page, person);
  const names = () =>
    sheetOf(page)
      .getByRole('option')
      .evaluateAll((rows) => rows.map((row) => /[A-Za-z]+/.exec(row.textContent ?? '')?.[0]));
  await plus(page);
  await expect(sheetOf(page).getByRole('option')).toHaveCount(3);
  expect(await names()).toEqual(['Daily', 'Autumn', 'Month']);

  await page.getByTestId(`balance-pick-${daily.id}`).click();
  await amountOf(page).click();
  await page.keyboard.type('700');
  await confirmOf(page).click();
  await expect(sheetOf(page)).toBeHidden();
  await person.api('POST', '/transfers', {
    fromAccountId: autumn.id,
    toAccountId: month.id,
    amountSent: '10',
  });
  await page.reload();
  await expect(page.getByTestId('capital-total')).toBeVisible();
  await plus(page);
  await expect(page.getByTestId(`balance-pick-${autumn.id}`)).toContainText('724');
  expect(await names()).toEqual(['Month', 'Autumn', 'Daily']);
});

test('amounts shown for the sheet are typed into at once', async ({ page, person }) => {
  await person.createAccount('Only');
  await enter(page, person);
  await page.getByTestId('home-hide-amounts').click();
  await plus(page);
  await page.locator('[data-slot="quick-action-amount"] [data-slot="hidden-field"]').click();
  await page.getByTestId('reveal-amounts').getByRole('button', { name: 'Показать' }).click();
  await expect(amountOf(page)).toBeFocused();
  await page.keyboard.type('25');
  await expect(amountOf(page)).toHaveValue('25');
});

test('the cursor goes along when the kind is changed, and back when it is closed', async ({
  page,
  person,
}) => {
  await person.createAccount('Only');
  await enter(page, person);
  await page.getByTestId('quick-add').focus();
  await page.keyboard.press('Enter');
  for (const name of ['transfer', 'inflow', 'spend', 'balance'] as const) {
    await kind(page, name);
    if (name === 'spend') await expect(amountOf(page)).not.toBeFocused();
    else await expect(amountOf(page)).toBeFocused();
  }
  await page.getByTestId('segment-balance').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('segment-spend')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheetOf(page)).toBeHidden();
  await expect(page.getByTestId('quick-add')).toBeFocused();
});

test('an empty press marks every field that is needed and sends nothing, in all four', async ({
  page,
  person,
  environment,
}) => {
  await person.createAccount('First');
  await person.createAccount('Second');
  await person.api('POST', '/income-sources', {
    name: 'Work',
    grossAmount: '0',
    currency: 'USD',
    taxRate: '0',
    commissionRate: '0',
    payDays: [],
    isPrimary: false,
    activeFrom: '2026-01-01',
  });
  await enter(page, person);
  const writes = writesOf(page, environment);
  await plus(page);
  for (const [name, missing] of [
    ['balance', 1],
    ['transfer', 3],
    ['inflow', 1],
    ['spend', 2],
  ] as const) {
    await kind(page, name);
    await confirmOf(page).click();
    await expect(sheetOf(page).locator('[aria-invalid="true"]')).toHaveCount(missing);
    if (name === 'balance') await expect(amountOf(page)).toHaveCount(0);
    else await expect(amountOf(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(sheetOf(page).locator('[aria-invalid="true"]').first()).toBeFocused();
  }
  expect(writes).toEqual([]);
});

/** The accounts are asked for and not answered until `release`. */
async function accountsLate(page: Page, environment: { api: string }) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`${environment.api}/accounts`, async (route) => {
    await held;
    await route.continue();
  });
  return release;
}
const LATE = 'Счета ещё не загрузились';

test('an inflow changed before the accounts are here waits for them and stays on its account', async ({
  page,
  person,
  environment,
}) => {
  const account = await person.createAccount('Alpha');
  const source = await (
    await person.api('POST', '/income-sources', {
      name: 'Test source',
      grossAmount: '0',
      currency: 'USD',
      taxRate: '0',
      commissionRate: '0',
      payDays: [],
      isPrimary: false,
      activeFrom: '2026-01-01',
    })
  ).json();
  const inflow = await (
    await person.api('POST', '/inflows', {
      incomeSourceId: source.id,
      amount: '50',
      accountId: account.id,
    })
  ).json();
  const saved = async () => (await person.api('GET', `/inflows?sourceId=${source.id}`)).json();
  const release = await accountsLate(page, environment);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/plan/income/${source.id}`);
  await page.getByTestId(`inflow-row-${inflow.id}`).click();
  await expect(confirmOf(page)).toBeEnabled();
  await amountOf(page).fill('60');
  await expect(confirmOf(page)).toBeDisabled();
  await expect(sheetOf(page)).toContainText(LATE);
  release();
  await expect(sheetOf(page)).not.toContainText(LATE);
  await confirmOf(page).click();
  await expect(sheetOf(page)).toBeHidden();
  const [row] = await saved();
  expect([Number(row.amount), row.accountId]).toEqual([60, account.id]);
});

test('a transfer changed before the accounts are here keeps what arrived in the other currency', async ({
  page,
  person,
  environment,
}) => {
  const from = await person.createAccount('Alpha');
  const to = await (
    await person.api('POST', '/accounts', {
      name: 'Beta',
      bank: 'Quick test provider',
      country: 'PT',
      currency: 'EUR',
      kind: 'bank_account',
    })
  ).json();
  const transfer = await (
    await person.api('POST', '/transfers', {
      fromAccountId: from.id,
      toAccountId: to.id,
      amountSent: '110',
      amountReceived: '100',
    })
  ).json();
  const release = await accountsLate(page, environment);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/transfers');
  await page.getByTestId(`transfer-${transfer.id}`).click();
  await amountOf(page).fill('120');
  await expect(confirmOf(page)).toBeDisabled();
  await expect(sheetOf(page)).toContainText(LATE);
  release();
  await expect(sheetOf(page)).not.toContainText(LATE);
  await confirmOf(page).click();
  await expect(sheetOf(page)).toBeHidden();
  const [row] = await (await person.api('GET', '/transfers')).json();
  expect([Number(row.amountSent), Number(row.amountReceived)]).toEqual([120, 100]);
});

/**
 * The list saved on the device is here at once and knows only the first account;
 * the fresh one is held until `release`. Whatever is made in between was made on
 * another device.
 */
async function overOldAccounts(page: Page, person: Person, environment: { api: string }) {
  await person.createAccount('Alpha');
  await enter(page, person);
  await expect(page.getByTestId('dash-accounts')).toContainText('Alpha');
  // The next visit is minutes later: what is saved is shown, and everything is asked for again.
  await page.addInitScript(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 120_000;
  });
  return {
    account: async (name: string, currency: string) => {
      const answer = await person.api('POST', '/accounts', {
        name,
        bank: 'Quick test provider',
        country: 'PT',
        currency,
        kind: 'bank_account',
        openingBalance: { amount: '1000' },
      });
      return (await answer.json()) as { id: string };
    },
    source: async (defaultAccountId: string | null) => {
      const answer = await person.api('POST', '/income-sources', {
        name: 'Test source',
        grossAmount: '0',
        currency: 'USD',
        taxRate: '0',
        commissionRate: '0',
        payDays: [],
        isPrimary: false,
        activeFrom: '2026-01-01',
        defaultAccountId,
      });
      return (await answer.json()) as { id: string };
    },
    balance: async (id: string) => {
      const list = await (await person.api('GET', '/accounts')).json();
      return Number(list.find((a: { id: string }) => a.id === id).balance);
    },
    hold: () => accountsLate(page, environment),
  };
}
/** The old list is what the sheet has: without this the scenario would say nothing of it. */
const knowsOnlyAlpha = async (page: Page, field: string) => {
  const options = page.getByTestId(field).locator('option');
  await expect(options.filter({ hasText: 'Alpha' })).toHaveCount(1);
  await expect(options.filter({ hasText: 'Fresh' })).toHaveCount(0);
};

test('an inflow on an account the saved list does not know stays on it', async ({
  page,
  person,
  environment,
}) => {
  const old = await overOldAccounts(page, person, environment);
  const account = await old.account('Fresh', 'USD');
  const source = await old.source(null);
  const inflow = await (
    await person.api('POST', '/inflows', {
      incomeSourceId: source.id,
      amount: '500',
      accountId: account.id,
    })
  ).json();
  const release = await old.hold();
  await page.goto(`/plan/income/${source.id}`);
  await page.getByTestId(`inflow-row-${inflow.id}`).click();
  await knowsOnlyAlpha(page, 'inflow-account');
  await amountOf(page).fill('600');
  await expect(confirmOf(page)).toBeDisabled();
  await expect(sheetOf(page)).toContainText(LATE);
  release();
  await confirmOf(page).click();
  await expect(sheetOf(page)).toBeHidden();
  const [row] = await (await person.api('GET', `/inflows?sourceId=${source.id}`)).json();
  expect([Number(row.amount), row.accountId]).toEqual([600, account.id]);
  expect(await old.balance(account.id)).toBe(1600);
});

test('a transfer between accounts the saved list does not know keeps what arrived', async ({
  page,
  person,
  environment,
}) => {
  const old = await overOldAccounts(page, person, environment);
  const from = await old.account('Fresh dollars', 'USD');
  const to = await old.account('Fresh euros', 'EUR');
  const transfer = await (
    await person.api('POST', '/transfers', {
      fromAccountId: from.id,
      toAccountId: to.id,
      amountSent: '110',
      amountReceived: '95',
    })
  ).json();
  const release = await old.hold();
  await page.goto('/transfers');
  await page.getByTestId(`transfer-${transfer.id}`).click();
  await knowsOnlyAlpha(page, 'transfer-from');
  await amountOf(page).fill('120');
  await expect(confirmOf(page)).toBeDisabled();
  release();
  await confirmOf(page).click();
  await expect(sheetOf(page)).toBeHidden();
  const [row] = await (await person.api('GET', '/transfers')).json();
  expect([Number(row.amountSent), Number(row.amountReceived)]).toEqual([120, 95]);
  expect([await old.balance(from.id), await old.balance(to.id)]).toEqual([880, 1095]);
});

test('a refused offline credit is corrected as separate income without the old account', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Everyday');
  const source = await (
    await person.api('POST', '/income-sources', {
      name: 'Work',
      grossAmount: '50',
      currency: 'USD',
      defaultAccountId: account.id,
    })
  ).json();
  await enter(page, person);
  await plus(page);
  await kind(page, 'inflow');
  await expect(page.getByTestId('inflow-account').locator('select')).toHaveValue(account.id);
  await amountOf(page).fill('77');
  await page.context().setOffline(true);
  await confirmOf(page).click();
  await expect(sheetOf(page)).toBeHidden();
  await person.api('PATCH', `/income-sources/${source.id}`, {
    separate: true,
    defaultAccountId: null,
  });
  await page.context().setOffline(false);
  await page.getByTestId('unsaved-notice').click();
  await expect(page.getByTestId('unsaved-sheet')).toContainText('Этот доход учитывается отдельно');
  await page.locator('[data-testid^="unsaved-fix-"]').click();
  await expect(page.getByTestId('inflow-source').locator('option:checked')).toHaveText(
    /Work.*Отдельно/,
  );
  await expect(page.getByTestId('inflow-account')).toHaveCount(0);
  await expect(amountOf(page)).toHaveValue('77');
  await confirmOf(page).click();
  await expect(sheetOf(page)).toBeHidden();
  await expect(page.getByTestId('unsaved-notice')).toHaveCount(0);
  const rows = await (await person.api('GET', '/inflows')).json();
  expect(rows).toMatchObject([{ incomeSourceId: source.id, accountId: null }]);
  expect(Number(rows[0].amount)).toBe(77);
});

for (const hasOwn of [true, false])
  test(`the plus records separate income with a personal source present: ${hasOwn}`, async ({
    page,
    person,
  }) => {
    const make = async (name: string, separate: boolean) =>
      (
        await (
          await person.api('POST', '/income-sources', {
            name,
            grossAmount: '50',
            currency: 'EUR',
            separate,
            payDays: [new Date().getDate()],
          })
        ).json()
      ).id as string;
    const separate = await make('A studio', true);
    const own = hasOwn ? await make('Work', false) : null;
    await enter(page, person);
    await plus(page);
    await kind(page, 'inflow');
    const source = page.getByTestId('inflow-source').locator('select');
    await expect(source).toHaveValue(own ?? separate);
    if (own) {
      await expect(page.getByTestId('inflow-payout')).toBeVisible();
      await source.selectOption(separate);
    }
    await expect(source.locator('option:checked')).toHaveText(/A studio.*Отдельно/);
    await expect(page.getByTestId('inflow-payout')).toHaveCount(0);
    await expect(page.getByTestId('inflow-account')).toHaveCount(0);
    await amountOf(page).fill('77');
    await confirmOf(page).click();
    await expect(sheetOf(page)).toBeHidden();
    const rows = await (await person.api('GET', '/inflows')).json();
    expect(rows).toMatchObject([{ incomeSourceId: separate, accountId: null }]);
  });

for (const by of ['the source', 'the "+"'] as const)
  test(`a new inflow from ${by} goes to the account the saved list does not know`, async ({
    page,
    person,
    environment,
  }) => {
    const old = await overOldAccounts(page, person, environment);
    const account = await old.account('Fresh', 'USD');
    const source = await old.source(account.id);
    const release = await old.hold();
    if (by === 'the source') {
      await page.goto(`/plan/income/${source.id}`);
      await page.getByTestId('source-record-inflow').click();
    } else {
      await page.goto('/');
      await plus(page);
      await kind(page, 'inflow');
      await expect(page.getByTestId('inflow-source').locator('select')).toHaveValue(source.id);
    }
    await knowsOnlyAlpha(page, 'inflow-account');
    await amountOf(page).fill('500');
    await expect(confirmOf(page)).toBeDisabled();
    await expect(sheetOf(page)).toContainText(LATE);
    release();
    await expect(page.getByTestId('inflow-account').locator('select')).toHaveValue(account.id);
    await confirmOf(page).click();
    await expect(sheetOf(page)).toBeHidden();
    const [row] = await (await person.api('GET', `/inflows?sourceId=${source.id}`)).json();
    expect([Number(row.amount), row.accountId]).toEqual([500, account.id]);
    expect(await old.balance(account.id)).toBe(1500);
  });

test('accounts that failed to load are asked for again from the sheet, and nothing typed is lost', async ({
  page,
  person,
  environment,
}) => {
  const old = await overOldAccounts(page, person, environment);
  const account = await old.account('Fresh', 'USD');
  const source = await old.source(account.id);
  let broken = true;
  await page.route(`${environment.api}/accounts`, (route) =>
    broken
      ? route.fulfill({
          status: 500,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: '{"code":"internal","message":""}',
        })
      : route.continue(),
  );
  await page.goto(`/plan/income/${source.id}`);
  await page.getByTestId('source-record-inflow').click();
  await amountOf(page).fill('500');
  const again = sheetOf(page).getByRole('button', { name: 'Повторить' });
  await expect(again).toBeVisible();
  broken = false;
  await again.click();
  await expect(confirmOf(page)).toBeEnabled();
  await expect(amountOf(page)).toHaveValue('500');
  await confirmOf(page).click();
  await expect(sheetOf(page)).toBeHidden();
  const [row] = await (await person.api('GET', `/inflows?sourceId=${source.id}`)).json();
  expect(row.accountId).toBe(account.id);
});

test('whoever comes to write a dinner down is told where it goes before anything is saved', async ({
  page,
  person,
}) => {
  await person.createAccount('Only');
  await enter(page, person);
  await plus(page);
  await expect(page.getByTestId('segment-spend')).toHaveText('Трата');
  await kind(page, 'spend');
  await expect(page.getByRole('dialog', { name: 'Трата' })).toBeVisible();
  await expect(confirmOf(page)).toHaveText('Записать');
  await kind(page, 'balance');
  await page.keyboard.type('700');
  await confirmOf(page).click();
  await expect(sheetOf(page)).toBeHidden();
  expect(await (await person.api('GET', '/expenses')).json()).toEqual([]);
});

for (const [width, height, keys] of [
  [320, 568, 230],
  [390, 844, 336],
] as const)
  test(`on ${width}px nothing is cut or under the button, and the keyboard reaches the last field`, async ({
    page,
    browserName,
    person,
  }) => {
    test.slow();
    /* Safari's own Tab skips buttons; with Option it goes through all of them. */
    const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    await page.setViewportSize({ width, height });
    await withKeyboard(page, keys);
    for (const name of ['Everyday', 'Savings', 'Travel', 'Cash', 'Rainy day'])
      await person.createAccount(name);
    await enter(page, person);
    await plus(page);

    for (const name of KINDS) {
      /* The balance opens on the title. Start at the first control in each form. */
      if (name !== 'balance') await kind(page, name);
      /* It is measured once it stands: on its way up the edges move by parts of a pixel. */
      await expect(sheetOf(page)).toHaveCSS('transform', /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
      /* No word of the kinds is shortened. */
      const cut = await page
        .getByRole('radiogroup')
        .getByRole('radio')
        .evaluateAll(
          (radios) =>
            radios.filter((radio) =>
              [radio, ...radio.querySelectorAll('*')].some(
                (e) =>
                  e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline',
              ),
            ).length,
        );
      expect(cut).toBe(0);

      /* Wherever the fields are scrolled to, they end where the button's block begins. */
      const under = await sheetOf(page).evaluate((sheet) => {
        const body = sheet.querySelector('[data-slot="quick-action-body"]')!;
        const footer = sheet.querySelector('[data-slot="quick-action-footer"]')!;
        const box = footer.getBoundingClientRect();
        const found: string[] = [];
        const opened = body.scrollTop;
        for (const share of [0, 0.35, 0.7, 1]) {
          body.scrollTop = share * body.scrollHeight;
          for (let y = box.top + 1; y < box.bottom; y += 6)
            for (let x = 4; x < innerWidth; x += 24) {
              const at = document.elementFromPoint(x, y);
              if (at && !footer.contains(at)) found.push(`${x},${y} ${at.tagName}`);
            }
        }
        body.scrollTop = opened;
        return { found, gap: Math.round(box.top - body.getBoundingClientRect().bottom) };
      });
      expect(under.found).toEqual([]);
      expect(under.gap).toBe(0);

      if (name === 'balance') {
        await page.getByRole('listbox').press('Enter');
        await expect(amountOf(page)).toBeFocused();
      }
      const first =
        name === 'balance'
          ? page.getByTestId('balance-account')
          : name === 'transfer'
            ? page.getByTestId('transfer-from').locator('select')
            : amountOf(page);
      await first.focus();
      await expect(first).toBeFocused();
      const passed: (string | undefined)[] = [];
      for (let step = 0; step < 60; step++) {
        const at = await page.evaluate(async () => {
          const active = document.activeElement as HTMLElement;
          const what = active.closest('[data-testid]')?.getAttribute('data-testid') ?? undefined;
          const sheet = active.closest('[data-slot="quick-action-sheet"]')!;
          const footer = sheet.querySelector('[data-slot="quick-action-footer"]')!;
          const body = sheet.querySelector('[data-slot="quick-action-body"]')!;
          if (active.closest('[data-slot="quick-action-confirm"]') || footer.contains(active))
            return { done: true, seen: true, what };
          if (active.closest('[data-slot="spend-nav"]')) return { done: false, seen: true, what };
          const stands = () => {
            const box = active.getBoundingClientRect();
            const room = body.getBoundingClientRect();
            /* A list taller than the room cannot stand in it whole: its start or its end has to. */
            return box.height <= room.height
              ? box.top >= room.top - 1 && box.bottom <= footer.getBoundingClientRect().top + 1
              : box.top < room.bottom && box.bottom > room.top;
          };
          /* The keyboard and the scroll that answers it take a few frames. */
          for (const until = Date.now() + 3000; !stands() && Date.now() < until;)
            await new Promise((done) => setTimeout(done, 30));
          return { done: false, seen: stands(), what };
        });
        if (at.done) break;
        expect(at.seen, `${name}: ${at.what}`).toBe(true);
        passed.push(at.what);
        await page.keyboard.press(tab);
      }
      await expect(confirmOf(page)).toBeFocused();
      expect(passed.length).toBeGreaterThan(3);
    }
  });

/** The language is the person's own, and the text twice as large from before the sheet is there. */
async function largeText(page: Page, person: Person, locale: 'ru' | 'en') {
  await person.api('PATCH', '/me', { locale });
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.style.fontSize = '200%';
    });
  });
  await enter(page, person);
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
}
/** How far the sheet can be moved sideways, and what is written in the amount past its edge. */
const sideways = (page: Page) =>
  sheetOf(page).evaluate((sheet) => {
    const over = (e: Element) => e.scrollWidth - e.clientWidth;
    const shell = sheet.querySelector('[data-slot="quick-action-amount"]')!;
    return {
      sheet: over(sheet.querySelector('[data-slot="quick-action-body"]')!),
      field: over(shell),
      digits: over(shell.querySelector('input')!),
    };
  });
const FITS = { sheet: 0, field: 0, digits: 0 };

for (const [width, height] of [
  [320, 568],
  [390, 844],
] as const)
  test(`choosing an account shows it and the amount together at 200% on ${width}px`, async ({
    page,
    person,
  }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await person.createAccount('First');
    const daily = await person.createAccount('На каждый день');
    await largeText(page, person, 'ru');
    await plus(page);
    await page.getByTestId(`balance-pick-${daily.id}`).click();

    await expect(page.getByTestId('balance-account')).toBeInViewport({ ratio: 1 });
    await expect(sheetOf(page).locator('[data-slot="quick-action-amount"]')).toBeInViewport({
      ratio: 1,
    });
    await expect(amountOf(page)).not.toBeFocused();
    await expect(confirmOf(page)).toBeInViewport({ ratio: 1 });
  });

for (const locale of ['ru', 'en'] as const)
  test(`with the text twice as large the whole amount is in sight on 320px, ${locale}`, async ({
    page,
    person,
  }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await person.createAccount('First');
    const second = await person.createAccount('Second');
    await largeText(page, person, locale);
    await plus(page);
    for (const name of KINDS) {
      if (name !== 'balance') await kind(page, name);
      if (name === 'balance') await page.getByTestId(`balance-pick-${second.id}`).click();
      expect(await sideways(page), `${name}, empty`).toEqual(FITS);
      if (name === 'transfer')
        await page.getByTestId('transfer-from').locator('select').selectOption(second.id);
      for (const typed of ['810,5', '1234567,89']) {
        await amountOf(page).fill(typed);
        expect(await sideways(page), `${name}, ${typed}`).toEqual(FITS);
      }
    }
  });

test('with the text twice as large the sign stays with its number, and a long name is whole', async ({
  page,
  person,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await person.createAccount('First');
  const long = await person.createAccount('На каждый день, зарплатный в Тбилиси');
  await largeText(page, person, 'ru');
  await plus(page);
  await page.getByTestId(`balance-pick-${long.id}`).click();
  await amountOf(page).fill('702,79');
  const change = page.getByTestId('balance-change');
  await expect(change).toHaveText(/^−\$\s31,50$/);
  /* One box a line: two would mean that the minus was left behind on the line above. */
  expect(await change.evaluate((e) => e.getClientRects().length)).toBe(1);
  const name = page.getByTestId('balance-account').locator('[data-slot="field-row-value"]');
  await expect(name).toHaveText(long.name);
  expect(await name.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
});

for (const [width, height, keys, least] of [
  [320, 568, 230, 1],
  [390, 844, 336, 2],
] as const)
  test(`on ${width}px choose among at least ${least} accounts before bringing up the keyboard`, async ({
    browser,
    person,
  }) => {
    /* It is a finger that has the keys. */
    const context = await browser.newContext({
      viewport: { width, height },
      hasTouch: true,
      serviceWorkers: 'block',
      baseURL: process.env.E2E_BASE_URL!,
    });
    const page = await context.newPage();
    await withKeyboard(page, keys);
    for (const name of ['Everyday', 'Savings', 'Travel', 'Cash', 'Rainy day'])
      await person.createAccount(name);
    await enter(page, person);
    await plus(page);
    /* Playwright scrolls to what it is about to tap, and a sheet still coming up is off the screen for it. */
    await expect(sheetOf(page)).toHaveCSS('transform', /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
    await expect(amountOf(page)).toHaveCount(0);
    await expect(sheetOf(page)).toHaveCSS('bottom', '0px');
    const seen = () =>
      sheetOf(page).evaluate((sheet) => {
        const room = sheet
          .querySelector('[data-slot="quick-action-body"]')!
          .getBoundingClientRect();
        const box = (e: Element) => e.getBoundingClientRect();
        const list = box(sheet.querySelector('[role="listbox"]')!);
        const whole = (e: Element) => {
          const row = box(e);
          return (
            row.top >= Math.max(room.top, list.top) - 1 &&
            row.bottom <= Math.min(room.bottom, list.bottom) + 1 &&
            row.height >= 56 &&
            e.contains(document.elementFromPoint(row.x + row.width / 2, row.y + row.height / 2))
          );
        };
        return {
          rows: [...sheet.querySelectorAll('[role="option"]')].filter(whole).length,
          /* The room was not made by taking away what has to be reached: the kinds, the way out. */
          rest: ['[role="radio"][aria-checked="true"]', '[data-slot="quick-action-close"]'].filter(
            (part) => {
              const at = box(sheet.querySelector(part)!);
              return at.top < room.top || at.bottom > room.bottom || at.height < 36;
            },
          ),
        };
      });
    await expect.poll(async () => (await seen()).rows).toBeGreaterThanOrEqual(least);
    await expect.poll(async () => (await seen()).rest).toEqual([]);

    await sheetOf(page).getByRole('option').first().tap();
    await amountOf(page).tap();
    await expect(sheetOf(page)).toHaveCSS('bottom', `${keys}px`);

    /* All four are in sight in their row beside the way out. */
    for (const name of ['inflow', 'spend', 'transfer', 'balance'] as const) {
      await kind(page, name);
      if (name === 'spend') await amountOf(page).tap();
      await expect(amountOf(page)).toBeFocused();
      await expect(sheetOf(page)).toHaveCSS('bottom', `${keys}px`);
      await expect(amountOf(page)).toBeInViewport({ ratio: 1 });
      await expect(confirmOf(page)).toBeInViewport({ ratio: 1 });
      await expect
        .poll(async () => {
          const button = (await confirmOf(page).boundingBox())!;
          const input = (await amountOf(page).boundingBox())!;
          return name === 'spend'
            ? button.y + button.height <= input.y && input.y + input.height <= height - keys
            : input.y + input.height <= button.y && button.y + button.height <= height - keys;
        }, name)
        .toBe(true);
      const beyond = () =>
        page.getByRole('radiogroup').evaluate((group) => {
          const at = group.querySelector('[aria-checked="true"]')!.getBoundingClientRect();
          const room = group.getBoundingClientRect();
          return Math.max(room.left - at.left, at.right - room.right, 0);
        });
      await expect.poll(beyond, name).toBeLessThanOrEqual(1);
    }
    await context.close();
  });

test('after the primary ends the plus records personal income without changing the source', async ({
  page,
  person,
}) => {
  const base = { grossAmount: '50', currency: 'EUR' };
  await person.api('POST', '/income-sources', {
    ...base,
    name: 'Past job',
    isPrimary: true,
    activeFrom: '2024-01-01',
    activeTo: '2024-12-31',
  });
  await person.api('POST', '/income-sources', { ...base, name: 'A studio', separate: true });
  const own = await (await person.api('POST', '/income-sources', { ...base, name: 'Work' })).json();
  await enter(page, person);
  await plus(page);
  await kind(page, 'inflow');
  await expect(page.getByTestId('inflow-source').locator('select')).toHaveValue(own.id);
  await amountOf(page).fill('77');
  await confirmOf(page).click();
  await expect(sheetOf(page)).toBeHidden();
  const rows = await (await person.api('GET', '/inflows')).json();
  expect(rows).toMatchObject([{ incomeSourceId: own.id }]);
});

for (const op of ['balance', 'inflow', 'transfer'] as const)
  test(
    'a journal sheet leaves with its answer before the lists return: ' + op,
    async ({ page, person, environment }) => {
      const a = await writtenDaysAgo(person, 'First', 2);
      const b = await writtenDaysAgo(person, 'Second', 2);
      await person.api('POST', '/income-sources', {
        name: 'Work',
        grossAmount: '50',
        currency: 'USD',
        defaultAccountId: a.id,
      });
      await page.goto('/sign-in');
      await person.openSession(page);
      await page.goto('/accounts');
      const row = (id: string) =>
        page.getByTestId('account-row-' + id).getByTestId('account-row-own');
      await expect(row(a.id)).toContainText('734,29');
      await plus(page);
      if (op === 'balance') await page.getByTestId('balance-pick-' + a.id).click();
      else await kind(page, op);
      if (op === 'transfer') {
        await page.getByTestId('transfer-from').locator('select').selectOption(a.id);
        await page.getByTestId('transfer-to').locator('select').selectOption(b.id);
      }
      if (op === 'inflow')
        await expect(page.getByTestId('inflow-account').locator('select')).toHaveValue(a.id);
      await amountOf(page).fill(op === 'balance' ? '800' : '11');
      const hold = Promise.withResolvers<void>();
      let written = false,
        reading = false;
      await page.route(environment.api + '/**', async (route) => {
        const method = route.request().method();
        if (method === 'POST') {
          const res = await route.fetch();
          written = res.ok();
          return route.fulfill({ response: res });
        }
        if (written && method === 'GET' && route.request().url().endsWith('/accounts')) {
          reading = true;
          await hold.promise;
        }
        return route.continue();
      });
      try {
        await confirmOf(page).click();
        await expect.poll(() => reading).toBe(true);
        await expect(sheetOf(page)).toBeHidden({ timeout: 2000 });
        await expect(row(a.id)).toContainText(
          op === 'balance' ? '800,00' : op === 'inflow' ? '745,29' : '723,29',
        );
        if (op === 'transfer') await expect(row(b.id)).toContainText('745,29');
        // Let the guard against a second tap on Save pass before reopening "+".
        await page.waitForTimeout(DOUBLE_TAP_MS + 50);
        await plus(page);
        await kind(page, 'spend');
        const account = page.getByTestId('spend-account').locator('select');
        await account.selectOption(a.id);
        await amountOf(page).fill('18');
        if (op === 'balance') {
          // A manual entry already has a local id which the journal resolves.
          await page.getByTestId('spend-question').getByRole('radio').last().check();
          await expect(confirmOf(page)).toBeEnabled();
          await confirmOf(page).click();
        } else {
          await expect(confirmOf(page)).toBeDisabled({ timeout: 1000 });
          await expect(confirmOf(page)).toHaveAccessibleDescription('Обновляем остаток');
          await account.selectOption(b.id);
          if (op === 'transfer') await expect(confirmOf(page)).toBeDisabled();
          else await expect(confirmOf(page)).toBeEnabled();
          await account.selectOption(a.id);
        }
      } finally {
        hold.resolve();
      }
      if (op !== 'balance') {
        await expect(confirmOf(page)).toBeEnabled();
        await confirmOf(page).click();
      }
      await expect(sheetOf(page)).toBeHidden();
      await expect(row(a.id)).toContainText(
        op === 'balance' ? '782,00' : op === 'inflow' ? '727,29' : '705,29',
      );
      const { items } = await (await person.api('GET', '/spends')).json();
      expect(items).toMatchObject([{ accountId: a.id, way: 'debit' }]);
    },
  );
