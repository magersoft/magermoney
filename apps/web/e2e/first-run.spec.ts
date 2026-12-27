import type { Page } from '@playwright/test';
import type { AccountDto, ProfileDto } from '@magermoney/contracts';
import { expect, test, type Person } from './fixtures/local';

/** TASK-122: the first run against the real API, with a person who has nothing yet. */
const STEPS = ['currencies', 'accounts', 'income', 'goal', 'budget'] as const;
const at = (step: string) => new RegExp(`/start/${step}$`);
const finishedAt = async (person: Person) =>
  ((await (await person.api('GET', '/me')).json()) as ProfileDto).onboardingCompletedAt;
const accountsOf = async (person: Person) =>
  (await (await person.api('GET', '/accounts')).json()) as AccountDto[];

async function open(page: Page, person: Person, path = '/') {
  await person.api('GET', '/me');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(path);
}
const home = (page: Page) => expect(page.getByTestId('capital-total')).toBeVisible();
/** Home has had its answer, and stayed. */
async function staysHome(page: Page) {
  await home(page);
  await page.waitForTimeout(1500);
  await expect(page).toHaveURL(/\/$/);
}

test('a person with nothing is met by the questions, walks them by keyboard and is not asked again', async ({
  page,
  person,
  browserName,
}) => {
  // Safari walks over links with Tab only while Option is held.
  const next = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  await open(page, person);
  await expect(page).toHaveURL(at('currencies'));
  await expect(page.getByTestId('first-run-progress')).toHaveText('Шаг 1 из 5');
  for (const [i, step] of STEPS.entries()) {
    await expect(page).toHaveURL(at(step));
    if (i > 0) {
      // The reader starts from the question, not from the top of the document.
      await expect(page.locator('main h1')).toBeFocused();
      await page.getByTestId('step-add').focus();
      await page.keyboard.press(next);
      await expect(page.getByTestId('step-without')).toBeFocused();
    } else await page.getByTestId('step-next').focus();
    await page.keyboard.press('Enter');
  }
  await expect(page).toHaveURL(at('ready'));
  expect(await finishedAt(person)).toBeNull();
  await page.getByTestId('first-run-finish').focus();
  await page.keyboard.press('Enter');
  await staysHome(page);
  expect(await finishedAt(person)).not.toBeNull();

  await page.reload();
  await staysHome(page);
});

test('Back leads out through the same questions, and nothing is written down by leaving', async ({
  page,
  person,
}) => {
  await open(page, person);
  await expect(page).toHaveURL(at('currencies'));
  await page.getByTestId('step-next').click();
  await expect(page).toHaveURL(at('accounts'));
  await page.goBack();
  await expect(page).toHaveURL(at('currencies'));
  await page.goBack();
  await staysHome(page);
  expect(await finishedAt(person)).toBeNull();

  // The next start asks again, and an address of a step alone is not a run.
  await page.goto('/start/goal');
  await expect(page).toHaveURL(at('currencies'));
  await page.getByTestId('first-run-skip').click();
  await staysHome(page);
  expect(await finishedAt(person)).not.toBeNull();
  await page.goto('/start/goal');
  await staysHome(page);
});

test('a link to another screen opens that screen', async ({ page, person }) => {
  await open(page, person, '/accounts');
  await expect(page.locator('main h1')).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page).toHaveURL(/\/accounts$/);
});

test.describe('with the answer held back', () => {
  // WebKit sends a request past `route` while a worker controls the page.
  test.use({ serviceWorkers: 'block' });

  test('the first press on Home beats a late answer', async ({ page, person }) => {
    await person.api('GET', '/me');
    await page.goto('/sign-in');
    await person.openSession(page);
    let answered = false;
    await page.context().route('**/me/onboarding', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await route.continue();
      answered = true;
    });
    await page.goto('/');
    await home(page);
    await page.getByTestId('capital-total').click();
    await expect.poll(() => answered).toBe(true);
    await staysHome(page);
  });
});

test('without a connection the end is not claimed, and home is open all the same', async ({
  page,
  person,
  whileOffline,
}) => {
  await open(page, person);
  await expect(page).toHaveURL(at('currencies'));
  await page.getByTestId('step-next').click();
  await whileOffline(async () => {
    await expect(page.getByTestId('first-run-offline')).toBeVisible();
    await page.getByTestId('first-run-skip').click();
    await expect(page.getByTestId('first-run-unconfirmed')).toBeVisible();
    await expect(page).toHaveURL(at('accounts'));
    await page.getByTestId('first-run-home').click();
    await expect(page).toHaveURL(/\/$/);
  });
  await staysHome(page);
  expect(await finishedAt(person)).toBeNull();
});

test('Settings open it over what is there: nothing is doubled, cleared or asked by itself', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Kept account');
  await open(page, person);
  await staysHome(page);
  const before = await accountsOf(person);
  const ended = await finishedAt(person);
  expect(ended).not.toBeNull();

  for (let i = 0; i < 2; i++) {
    await page.goto('/settings');
    await page.getByTestId('settings-first-run').click();
    await expect(page).toHaveURL(at('currencies'));
    await page.getByTestId('step-next').click();
    await expect(page.getByTestId(`entry-${account.id}`)).toContainText('Kept account');
    await expect(page.getByTestId('first-run-picture')).toBeVisible();
    // One time to the end, the other out of the middle.
    if (i === 0) {
      await page.getByTestId('step-next').click();
      for (const step of ['income', 'goal', 'budget']) {
        await expect(page).toHaveURL(at(step));
        await page.getByTestId('step-without').click();
      }
      await expect(page.getByTestId('first-run-summary')).toContainText('Kept account');
      await page.getByTestId('first-run-finish').click();
    } else await page.getByTestId('first-run-skip').click();
    await staysHome(page);
  }
  expect(await accountsOf(person)).toEqual(before);
  expect(await finishedAt(person)).toBe(ended);
});

test('the other tab learns of the end, and its own open question still ends well', async ({
  page,
  person,
  otherTab,
}) => {
  await open(page, person);
  await expect(page).toHaveURL(at('currencies'));
  const other = await otherTab('/');
  await expect(other).toHaveURL(at('currencies'));
  await other.getByTestId('step-next').click();
  await page.getByTestId('first-run-skip').click();
  await staysHome(page);
  const ended = await finishedAt(person);

  await expect(other).toHaveURL(at('accounts'));
  await other.getByTestId('first-run-skip').click();
  await staysHome(other);
  expect(await finishedAt(person)).toBe(ended);
});

test('fits a small phone with text twice as large, in either language', async ({
  page,
  person,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() =>
    addEventListener('DOMContentLoaded', () => (document.documentElement.style.fontSize = '200%')),
  );
  await open(page, person);
  await expect(page).toHaveURL(at('currencies'));
  await page.getByTestId('segment-en').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByTestId('segment-ru').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  for (const step of [...STEPS, 'ready']) {
    await expect(page).toHaveURL(at(step));
    await expect(page.locator('main h1')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      step,
    ).toBeLessThanOrEqual(0);
    if (step === 'ready') break;
    // The way on can be reached past the tab bar.
    const on = page.getByTestId(/^step-(next|without)$/);
    await on.click();
  }
});
