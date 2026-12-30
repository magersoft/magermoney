import { test, expect } from './fixtures/local';
import { client } from './support/demo-user';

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

/** The first day of the month `back` months before this one, as the server's UTC calendar has it. */
function monthBack(back: number) {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
  const year = d.getUTCFullYear();
  const index = d.getUTCMonth();
  const key = `${year}-${String(index + 1).padStart(2, '0')}`;
  return { key, firstDay: `${key}-01`, index };
}

test('closes last month and sees it in Итоги and on Home', async ({
  page,
  person,
  browserName,
}) => {
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const { id: userId, api } = person;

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
  await page.goto('/sign-in');
  await person.openSession(page);

  // Итоги offers last month's close in the bar.
  await page.goto('/goals?tab=results');
  const close = page.getByTestId('results-close');
  await expect(close).toHaveText(`Закрыть ${NOMINATIVE[last.index]}`);
  await close.click();

  await expect(page).toHaveURL(/\/close/);
  await page.getByTestId('close-next').click();
  // A phone four times slower than this machine, and a person who reads before pressing:
  // then the save of the old list is due just when the new one arrives (TASK-115).
  // WebKit runs the same close and reload checks without Chromium's CPU emulation.
  const slow = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  await slow?.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await expect(page.getByTestId('close-submit')).toBeEnabled();
  await page.waitForTimeout(3000);
  await page.getByTestId('close-submit').click();

  // The close lands on the month: $10 000 now against the sheet's $9 000.
  await expect(page).toHaveURL(new RegExp(`/results/${last.key}$`));
  await expect(page.getByTestId('month-saved')).toContainText('1 000,00');

  // Итоги lists it first, with nothing left to close.
  // By a reload in the same second: the device must not answer with the list it had before.
  await page.goto('/goals?tab=results');
  const newest = page.getByTestId('results-month').first();
  await expect(newest.getByTestId('results-month-name')).toHaveText(
    NOMINATIVE[last.index]!.replace(/^./, (c) => c.toUpperCase()),
  );
  await expect(newest).toContainText('1 000,00');
  await expect(page.getByTestId('results-close')).toHaveCount(0);

  // Home has the month's change among the last ones: the sheet kept no rates to tell savings from.
  await page.goto('/');
  await slow?.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const saved = page.getByTestId('dash-saved');
  await expect(saved).toContainText(`Изменение за ${NOMINATIVE[last.index]}`);
  await expect(page.getByTestId('dash-saved-amount')).toContainText(/1\s000(?!,)/);
});
