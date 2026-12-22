import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

/**
 * The month close end to end (phase 5, spec §11): a person whose history
 * ends with a month from the sheet closes last month, and sees it in Итоги
 * and on the Home tile.
 *
 * The server closes by its own clock, so the months are counted from today:
 * the sheet's month is the one before last, and last month is the one there
 * is to close. A first close has nothing before it and no Saved, which is why
 * the sheet's month is seeded — the way the import leaves it, as totals only.
 *
 * Signs in the way `smoke.spec.ts` does: a magic link made server-side, the
 * session written under the key supabase-js reads.
 */

// Overridable so a run against a database shared with other work keeps its users apart.
const EMAIL_PREFIX = process.env.E2E_EMAIL_PREFIX ?? 'e2e-';
const EMAIL_DOMAIN = process.env.E2E_EMAIL_DOMAIN ?? '@magermoney.test';

const NOMINATIVE = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
];
const PREPOSITIONAL = [
  'январе',
  'феврале',
  'марте',
  'апреле',
  'мае',
  'июне',
  'июле',
  'августе',
  'сентябре',
  'октябре',
  'ноябре',
  'декабре',
];

/** The first day of the month `back` months before this one, as the server's UTC calendar has it. */
function monthBack(back: number) {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
  const year = d.getUTCFullYear();
  const index = d.getUTCMonth();
  const key = `${year}-${String(index + 1).padStart(2, '0')}`;
  return { key, firstDay: `${key}-01`, index };
}

async function signIn(page: Page, session: unknown) {
  const storageKey = `sb-${new URL(process.env.E2E_SUPABASE_URL!).hostname.split('.')[0]}-auth-token`;
  await page.goto('/sign-in');
  await page.evaluate(([k, v]: [string, string]) => localStorage.setItem(k, v), [
    storageKey,
    JSON.stringify(session),
  ] as [string, string]);
}

test('closes last month and sees it in Итоги and on Home', async ({ page }) => {
  const admin = createClient(
    process.env.E2E_SUPABASE_URL!,
    process.env.E2E_SUPABASE_SERVICE_ROLE_KEY!,
  );
  // Unique per run: parallel runs in one millisecond would otherwise ask for the same address.
  const email = `${EMAIL_PREFIX}close-${Date.now()}-${crypto.randomUUID().slice(0, 8)}${EMAIL_DOMAIN}`;
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (createError) throw createError;
  const userId = created.user!.id;

  try {
    const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
    const anon = createClient(process.env.E2E_SUPABASE_URL!, process.env.E2E_SUPABASE_ANON_KEY!);
    const { data: signedIn } = await anon.auth.verifyOtp({
      token_hash: link.properties!.hashed_token,
      type: 'magiclink',
    });
    const session = signedIn.session!;

    const api = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`${process.env.E2E_API_URL}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${session.access_token}`,
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(res.ok, `${method} ${path} answered ${res.status}`).toBe(true);
    };
    // The profile is made on the first request; USD keeps the figures free of a conversion.
    await api('GET', '/me');
    await api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD', 'EUR'] });
    await api('POST', '/accounts', {
      name: 'Main',
      bank: 'Main',
      country: 'PT',
      currency: 'USD',
      kind: 'bank_account',
      openingBalance: { amount: '10000' },
    });

    // The sheet's last month, as the import writes it: totals only, $9 000.
    const sheet = monthBack(2);
    const sheetId = crypto.randomUUID();
    const { error: snapshotError } = await admin.from('snapshots').insert({
      id: sheetId,
      user_id: userId,
      month: sheet.firstDay,
      kind: 'legacy',
      taken_on: null,
    });
    if (snapshotError) throw snapshotError;
    const { error: totalsError } = await admin.from('snapshot_totals').insert(
      [
        ['USD', '9000'],
        ['EUR', '8100'],
        ['RUB', '810000'],
      ].map(([currency, amount]) => ({ snapshot_id: sheetId, user_id: userId, currency, amount })),
    );
    if (totalsError) throw totalsError;

    const last = monthBack(1);
    await signIn(page, session);

    // Итоги offers last month's close in the bar.
    await page.goto('/goals?tab=results');
    const close = page.getByTestId('results-close');
    await expect(close).toHaveText(`Закрыть ${NOMINATIVE[last.index]}`);
    await close.click();

    await expect(page).toHaveURL(/\/close/);
    await page.getByTestId('close-next').click();
    await page.getByTestId('close-submit').click();

    // The close lands on the month: $10 000 now against the sheet's $9 000.
    await expect(page).toHaveURL(new RegExp(`/results/${last.key}$`));
    await expect(page.getByTestId('month-saved')).toContainText('1 000,00');

    // Итоги lists it first, with nothing left to close.
    await page.goto('/goals?tab=results');
    const newest = page.getByTestId('results-month').first();
    await expect(newest.getByTestId('results-month-name')).toHaveText(
      NOMINATIVE[last.index]!.replace(/^./, (c) => c.toUpperCase()),
    );
    await expect(newest).toContainText('1 000,00');
    await expect(page.getByTestId('results-close')).toHaveCount(0);

    // Home's second tile is what the month put aside.
    await page.goto('/');
    const tile = page.getByTestId('dash-stat-saved');
    await expect(tile).toContainText(`Отложено в ${PREPOSITIONAL[last.index]}`);
    await expect(tile).toContainText('1 000,00');
  } finally {
    await admin.auth.admin.deleteUser(userId);
  }
});
