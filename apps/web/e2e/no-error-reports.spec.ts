import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures/local';
import { previewDirectory } from './support/environment';

/** Built without `VITE_SENTRY_DSN`, the app is as it was before the reports (ADR 0032). */
test('without an address of the error service nothing of it is in the app', async ({
  page,
  context,
  person,
  environment,
}) => {
  const assets = join(import.meta.dirname, '..', previewDirectory(), 'assets');
  const files = readdirSync(assets);
  expect(files.filter((name) => name.startsWith('after-start'))).toEqual([]);
  for (const name of files.filter((name) => name.endsWith('.js')))
    expect(/sentry/i.test(readFileSync(join(assets, name), 'utf8')), name).toBe(false);

  const elsewhere: string[] = [];
  const errors: string[] = [];
  context.on('request', (request) => {
    const { origin, protocol } = new URL(request.url());
    if (protocol.startsWith('http') && !Object.values(environment).includes(origin))
      elsewhere.push(origin);
  });
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));

  await person.createAccount('First');
  await page.goto('/sign-in');
  // Left while it loads, Safari cuts its files off and the app says so in the console.
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
  await person.openSession(page);
  await page.goto('/');
  for (const [tab, screen] of [
    ['accounts', 'accounts-list'],
    ['plan', 'plan-tabs'],
    ['goals', 'savings-tabs'],
    ['home', 'capital-total'],
  ] as const) {
    await page.getByTestId('tab-' + tab).click();
    await expect(page.getByTestId(screen)).toBeVisible();
  }
  expect(errors).toEqual([]);

  // And a failure is told where it always was: in the console, once, and nowhere else.
  await page.evaluate(() => {
    Intl.NumberFormat.prototype.formatToParts = () => {
      throw new RangeError('made to fail');
    };
  });
  await page.getByTestId('tab-accounts').click();
  await expect.poll(() => errors.length).toBeGreaterThan(0);
  // Longer than what reports it would wait before it loads.
  await page.waitForTimeout(3_000);
  expect(errors.every((text) => text.includes('made to fail'))).toBe(true);
  expect(elsewhere).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('mm:told'))).toBeNull();
});
