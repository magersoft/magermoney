import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

/**
 * Signs in by generating a magic link server-side (no inbox needed), then
 * drives the UI.
 *
 * The session is handed to the app by writing it under the exact
 * localStorage key `@supabase/supabase-js` computes for its default storage
 * adapter: `sb-${new URL(url).hostname.split('.')[0]}-auth-token` (see
 * `SupabaseClient` construction) — note `hostname`, not `host`: for a URL
 * with a port the hostname excludes it, so `http://127.0.0.1:54321` yields
 * `sb-127-auth-token`. Confirmed against the running app: after completing a
 * real magic-link sign-in through Inbucket at http://127.0.0.1:54324, the
 * app itself wrote its session under `sb-127-auth-token` in localStorage.
 */
/**
 * A freshly deployed staging has no rates until the daily cron first runs, and
 * the home screen has nothing to convert without them. Seeding is the same job
 * the cron triggers, so this exercises the real path rather than inserting rows.
 */
async function seedRates(): Promise<void> {
  const secret = process.env.E2E_CRON_SECRET;
  const api = process.env.E2E_API_URL;
  if (!secret || !api) {
    console.log('E2E_CRON_SECRET or E2E_API_URL is unset; running against whatever rates exist.');
    return;
  }
  const res = await fetch(`${api}/jobs/rates?kind=fiat`, {
    headers: { authorization: `Bearer ${secret}` },
  });
  if (!res.ok) throw new Error(`Seeding rates failed: ${res.status} ${res.statusText}`);
}

// Overridable so a run against a database shared with other work can keep its
// users (and the stale-user sweep below) inside a namespace of its own.
const EMAIL_PREFIX = process.env.E2E_EMAIL_PREFIX ?? 'e2e-';
const EMAIL_DOMAIN = '@magermoney.test';
const STALE_AFTER_MS = 60 * 60 * 1000;

test.beforeAll(seedRates);

test('sign in, see home, switch currency', async ({ page }) => {
  const admin = createClient(
    process.env.E2E_SUPABASE_URL!,
    process.env.E2E_SUPABASE_SERVICE_ROLE_KEY!,
  );

  // Deletes any `<EMAIL_PREFIX>*@magermoney.test` user older than an hour. Guards
  // against a run that crashed between `createUser` and its own cleanup —
  // against staging, this test runs on every PR, so a leaked user per crash
  // would otherwise grow `auth.users` without bound.
  const cutoff = Date.now() - STALE_AFTER_MS;
  for (let page2 = 1; ; page2++) {
    const { data: listed, error } = await admin.auth.admin.listUsers({
      page: page2,
      perPage: 200,
    });
    if (error) throw error;
    const stale = listed.users.filter(
      (u) =>
        u.email?.startsWith(EMAIL_PREFIX) &&
        u.email.endsWith(EMAIL_DOMAIN) &&
        new Date(u.created_at).getTime() < cutoff,
    );
    await Promise.all(stale.map((u) => admin.auth.admin.deleteUser(u.id)));
    if (listed.users.length < 200) break;
  }

  const email = `${EMAIL_PREFIX}${Date.now()}${EMAIL_DOMAIN}`;
  const { data: created } = await admin.auth.admin.createUser({ email, email_confirm: true });
  const userId = created.user!.id;

  try {
    const { data } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
    // The installed @supabase/auth-js names this field `hashed_token`, not the
    // `token_hash` the brief assumed — confirmed against `GoTrueAdminApi`'s own
    // JSDoc example. `verifyOtp`'s parameter is still called `token_hash`; it is
    // only the response field that differs.
    const token_hash = data.properties!.hashed_token;
    const anon = createClient(process.env.E2E_SUPABASE_URL!, process.env.E2E_SUPABASE_ANON_KEY!);
    const { data: s } = await anon.auth.verifyOtp({ token_hash, type: 'magiclink' });

    const storageKey = `sb-${new URL(process.env.E2E_SUPABASE_URL!).hostname.split('.')[0]}-auth-token`;

    // The <select> options of this app are labelled "<name> · <balance>
    // <currency>" (accounts) or by the source name (inflows), so an option is
    // matched as a substring rather than an exact label; the installed
    // @playwright/test types accept only a string label, not RegExp, so the
    // matching option is found via its text and selected by value.
    const selectByText = async (select: ReturnType<typeof page.getByTestId>, name: string) => {
      const value = await select.locator('option', { hasText: name }).getAttribute('value');
      await select.selectOption(value!);
    };

    await page.goto('/sign-in');
    await page.evaluate(([k, v]: [string, string]) => localStorage.setItem(k, v), [
      storageKey,
      JSON.stringify(s.session),
    ] as [string, string]);
    await page.goto('/');
    await expect(page.getByTestId('capital-total')).toBeVisible();

    // New profiles default to EUR (spec §1); switch to USD so the totals
    // checked below can be compared against the accounts' own currency
    // without a conversion in the way. The final step switches back to EUR.
    await page.getByTestId('currency-switch').getByRole('button', { name: 'USD' }).click();

    // Create two accounts through the form.
    for (const [name, , opening] of [
      ['Alfa', 'USD', '100'],
      ['Beta', 'USD', '0'],
    ] as const) {
      await page.goto('/accounts/new');
      await page.getByTestId('form-name').fill(name);
      await page.getByTestId('form-bank').fill(name);
      // The country is a combobox: tap the row that says «Страна», search, pick.
      // The row is found by its visible words rather than its accessible name,
      // which is currently reka-ui's default «Show popup».
      const country = page.getByRole('button').filter({ hasText: 'Страна' });
      await country.click();
      await page.getByRole('combobox', { name: 'Страна или код' }).fill('Россия');
      await page.getByRole('option', { name: 'Россия' }).click();
      await expect(country).toContainText('Россия');
      await page.getByTestId('form-opening').fill(opening);
      await page.getByTestId('form-submit').click();
      await expect(page.getByTestId('account-name')).toHaveText(name);
    }

    // Record a balance on Beta from its detail page. The balance is the amount
    // on the account's card, formatted the Russian way: «$10,00», and a group
    // separator that Playwright's whitespace normalisation reads as a space.
    const accountCard = page.getByTestId('account-card');
    await page.getByTestId('account-record').click();
    const balance = page.getByTestId('balance-form');
    await balance.locator('[data-slot="quick-action-amount"] input').fill('10');
    await balance.locator('[data-slot="quick-action-confirm"]').click();
    await expect(balance).toBeHidden();
    await expect(accountCard).toContainText('$10,00');

    // Transfer 40 from Alfa to Beta; the total stays 110, Beta shows 50.
    await page.getByTestId('account-transfer').click();
    const transfer = page.getByTestId('transfer-form');
    await selectByText(transfer.getByTestId('transfer-from').locator('select'), 'Alfa');
    await selectByText(transfer.getByTestId('transfer-to').locator('select'), 'Beta');
    await transfer.locator('[data-slot="quick-action-amount"] input').fill('40');
    await transfer.locator('[data-slot="quick-action-confirm"]').click();
    await expect(transfer).toBeHidden();
    await expect(accountCard).toContainText('$50,00');
    await page.goto('/');
    await expect(page.getByTestId('capital-total')).toContainText('110');

    // Phase 3: an income source, then an inflow credited to Beta.
    await page.goto('/plan/income/new');
    const source = page.getByTestId('source-form');
    await source.getByRole('textbox', { name: 'Название', exact: true }).fill('Job');
    await source.locator('[data-slot="quick-action-amount"] input').fill('3000');
    const sourceCurrency = source.getByRole('button', { name: 'Валюта', exact: true });
    await sourceCurrency.click();
    await page.getByRole('combobox', { name: 'Название или код' }).fill('USD');
    await page.getByRole('option', { name: 'Доллар США' }).click();
    await expect(sourceCurrency).toContainText('USD');
    await source.locator('[data-slot="quick-action-confirm"]').click();
    // A saved source opens its own screen. `/plan` alone would already match the
    // form's URL and let the next `goto` cut the save off.
    await expect(page).toHaveURL(/\/plan\/income\/[0-9a-f-]{36}$/);

    // An inflow is written from the «+» sheet, in its «Поступление» segment.
    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Основная навигация' })
      .getByRole('button', { name: 'Добавить' })
      .click();
    await page
      .getByRole('radiogroup', { name: 'Что записываем' })
      .getByRole('radio', { name: 'Поступление' })
      .click();
    const inflow = page.getByTestId('inflow-form');
    await selectByText(inflow.getByTestId('inflow-source').locator('select'), 'Job');
    await inflow.locator('[data-slot="quick-action-amount"] input').fill('1000');
    await selectByText(inflow.getByTestId('inflow-account').locator('select'), 'Beta');
    await inflow.locator('[data-slot="quick-action-confirm"]').click();
    // Home updates optimistically. A full navigation while the sheet is still
    // saving can unload the page before the credit even reaches the API.
    await expect(inflow).toBeHidden();

    // Home counts it as this month's income, and total capital grew by the credit: 110 -> 1110.
    await expect(page.getByTestId('dash-stat-income')).toContainText('$1 000,00');
    await expect(page.getByTestId('capital-total')).toContainText('$1 110,00');

    // And the Account's own balance grew: Beta held 50.
    // The accounts list groups by provider, and this account's bank is its own
    // name, so an exact-text match finds the group heading — which is not a
    // link. The row itself is matched by role: its accessible name is the whole
    // lockup ("USD Beta Счёт … 1 050,00 $ USD"), so 'Beta' is a substring of the
    // Beta row's name and of no other row's.
    await page.goto('/accounts');
    await page.getByRole('link', { name: 'Beta' }).first().click();
    await expect(accountCard).toContainText('$1 050,00');
    await page.goto('/');

    // The display currency switch still converts everything.
    await page.getByTestId('currency-switch').getByRole('button', { name: 'EUR' }).click();
    await expect(page.getByTestId('capital-total')).toContainText('€');
  } finally {
    await admin.auth.admin.deleteUser(userId);
  }
});
