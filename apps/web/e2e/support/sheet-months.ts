import type { Page } from '@playwright/test';
import { expect, type Person } from '../fixtures/local';
import { client } from './demo-user';

/**
 * A person with thirteen months from the sheet, counted back from today so
 * a walk over them is the same in any month of the year: they always reach
 * into the year before.
 */
const NAMES = [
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
export const capital = (name: string) => name.replace(/^./, (c) => c.toUpperCase());
export const monthBack = (back: number, now = new Date()) => {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
  const key = d.toISOString().slice(0, 7);
  return { key, firstDay: `${key}-01`, name: NAMES[d.getUTCMonth()]! };
};

/** `last` is how many months ago the latest one is: 1 leaves nothing to close, 2 leaves one. */
export async function openWithMonths(
  page: Page,
  person: Person,
  last: 1 | 2,
  reportingCurrencies = ['USD'],
  now = new Date(),
) {
  await person.createAccount('Results account');
  await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies });
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const months = Array.from({ length: 13 }, (_, i) => ({ ...monthBack(last + i, now), at: i }));
  const rows = months.map((m) => ({ ...m, id: crypto.randomUUID() }));
  const { error } = await admin.from('snapshots').insert(
    rows.map((m) => ({
      id: m.id,
      user_id: person.id,
      month: m.firstDay,
      kind: 'legacy',
      taken_on: null,
    })),
  );
  if (error) throw new Error('Could not seed snapshots');
  /* A steady hundred a month, and the third month back stands out with a thousand. */
  const { error: totals } = await admin.from('snapshot_totals').insert(
    rows.map((m) => ({
      snapshot_id: m.id,
      user_id: person.id,
      currency: 'USD',
      amount: String(5000 - m.at * 100 - (m.at > 2 ? 900 : 0)),
    })),
  );
  if (totals) throw new Error('Could not seed totals');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await expect(page.getByTestId('dash-since')).toContainText('Изменение');
}
