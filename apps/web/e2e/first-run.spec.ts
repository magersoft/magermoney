import type { Page } from '@playwright/test';
import type { AccountDto, ProfileDto } from '@magermoney/contracts';
import { expect, test, type Person } from './fixtures/local';
import { closed, lockScreen, PIN } from './support/device-lock';
import { DOUBLE_TAP_MS, tapsApart } from './support/double-tap';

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
/*
 * A tap on the screen that has just come up is the second one of a double tap
 * and is let go, so between two screens a person's pause is needed.
 */
async function press(page: Page, id: string | RegExp, inside?: 'button') {
  await page.waitForTimeout(400);
  const it = page.getByTestId(id);
  await (inside ? it.getByRole(inside) : it).click();
}
const home = (page: Page) => expect(page.getByTestId('home-hide-amounts')).toBeVisible();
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
  await press(page, 'step-next');
  await expect(page).toHaveURL(at('accounts'));
  await page.goBack();
  await expect(page).toHaveURL(at('currencies'));
  await page.goBack();
  await staysHome(page);
  expect(await finishedAt(person)).toBeNull();

  // The next start asks again, and an address of a step alone is not a run.
  await page.goto('/start/goal');
  await expect(page).toHaveURL(at('currencies'));
  await press(page, 'first-run-skip');
  await staysHome(page);
  expect(await finishedAt(person)).not.toBeNull();
  await page.goto('/start/goal');
  await staysHome(page);
});

test('a double tap is one step, and one on the button that saves opens nothing after it', async ({
  page,
  person,
}) => {
  test.slow();
  await open(page, person);
  await press(page, 'step-next');
  await expect(page).toHaveURL(at('accounts'));
  await page.waitForTimeout(400);
  const apart = await tapsApart(page);
  const pointAt = async (id: string) => {
    const box = (await page.getByTestId(id).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  };
  const tap = async () => {
    await page.mouse.down();
    await page.mouse.up();
  };
  const twice = async () => {
    await pointAt('step-without');
    await tap();
    /* The next screen is under the finger, and nothing else goes to the page in between. */
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const look = () =>
            location.pathname.endsWith('/income') ? resolve() : requestAnimationFrame(look);
          look();
        }),
    );
    await tap();
    const gap = await apart();
    await page.waitForTimeout(600);
    return gap;
  };
  let gap = await twice();
  /* Taps further apart may be two steps, and rightly: back to where they began. */
  for (let more = 0; more < 19 && gap >= DOUBLE_TAP_MS; more++) {
    for (const step of at('goal').test(page.url()) ? ['income', 'accounts'] : ['accounts']) {
      await page.goBack();
      await expect(page).toHaveURL(at(step));
    }
    await page.waitForTimeout(400);
    gap = await twice();
  }
  expect(gap).toBeLessThan(DOUBLE_TAP_MS);
  await expect(page).toHaveURL(at('income'));
  await page.goBack();

  await press(page, 'step-add');
  await page.locator('[data-testid="form-name"] input').fill('Карта');
  await page.locator('[data-testid="form-bank"] input').fill('Wise');
  await press(page, 'form-country', 'button');
  await page.getByRole('combobox', { name: 'Страна или код' }).fill('Португалия');
  await page.getByRole('option', { name: 'Португалия' }).click();
  await pointAt('form-submit');
  // An impatient finger, until the list has come up and a little longer. Where «Создать» was,
  // «Закончить» is now, and it would end the whole run.
  const row = page.getByTestId('first-run-accounts-list').getByRole('link');
  /* Asked for on the side: a question between two taps would make them two on a busy machine. */
  let shown = false;
  void row.waitFor().then(
    () => (shown = true),
    () => undefined,
  );
  for (let after = 0; after < 5; after += Number(shown)) {
    await tap();
    await page.waitForTimeout(40);
  }
  await expect(page.getByTestId('first-run-skip')).toBeVisible();
  await page.waitForTimeout(600);
  await expect(page).toHaveURL(at('accounts'));
  await expect(row.locator('[data-slot=account-kind-mark]')).toHaveAttribute(
    'style',
    /--mm-card-hue:\s*134\.56/,
  );
  expect((await accountsOf(person)).map((a) => a.name)).toEqual(['Карта']);
});

test('taps slower than a double one are each a step, though the finger is down for long', async ({
  page,
  person,
}) => {
  await open(page, person);
  await press(page, 'step-next');
  await expect(page).toHaveURL(at('accounts'));
  await page.waitForTimeout(400);
  const box = (await page.getByTestId('step-without').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const apart = await tapsApart(page);
  for (const step of ['income', 'goal']) {
    await page.waitForTimeout(210);
    await page.mouse.down();
    await page.waitForTimeout(185);
    await page.mouse.up();
    await expect(page).toHaveURL(at(step), { timeout: 1000 });
  }
  expect(await apart()).toBeGreaterThanOrEqual(DOUBLE_TAP_MS);
});

test('Back from Home leads to where the person came from', async ({ page, person }) => {
  await open(page, person, '/settings');
  await page.getByTestId('settings-first-run').click();
  await press(page, 'step-next');
  for (let i = 0; i < 4; i++) await press(page, 'step-without');
  await press(page, 'first-run-finish');
  await staysHome(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByTestId('settings-first-run')).toBeVisible();
});

test('the last step offers a PIN: it can be left alone, or set, and the run goes on where it was', async ({
  page,
  person,
}) => {
  await open(page, person);
  // Three times through all the questions, at a person's pace.
  test.slow();
  const toTheEnd = async () => {
    await press(page, 'step-next');
    for (let i = 0; i < 4; i++) await press(page, 'step-without');
    await expect(page).toHaveURL(at('ready'));
  };
  const fields = page.getByTestId('pin-setup').locator('[data-slot="pin-field"] input');
  await toTheEnd();
  await press(page, 'pin-offer-open');
  await expect(fields).toHaveCount(2);
  await page.getByTestId('pin-offer-close').click();
  await expect(page.getByTestId('pin-offer-open')).toBeFocused();
  await press(page, 'first-run-finish');
  await staysHome(page);
  await expect(lockScreen(page)).toHaveCount(0);

  // Now with it, from Settings and by keyboard.
  await page.goto('/settings');
  await page.getByTestId('settings-first-run').click();
  await toTheEnd();
  await page.getByTestId('pin-offer-open').press('Enter');
  await fields.first().focus();
  await page.keyboard.type(PIN);
  await expect(fields.nth(1)).toBeFocused();
  await page.keyboard.type(PIN);
  await page.keyboard.press('Enter');
  await closed(page);
  await expect(page.getByTestId('first-run')).toHaveCount(0);
  await lockScreen(page).locator('[data-slot="pin-field"] input').fill(PIN);
  await expect(page.getByTestId('pin-offer-done')).toBeFocused();
  await expect(page).toHaveURL(at('ready'));
  await expect(page.getByTestId('pin-offer')).toHaveCount(0);
  await press(page, 'first-run-finish');
  await staysHome(page);

  // Who has one is not offered another.
  await page.goBack();
  await page.getByTestId('settings-first-run').click();
  await toTheEnd();
  await expect(page.getByTestId('first-run-finish')).toBeVisible();
  await expect(page.getByTestId('pin-offer')).toHaveCount(0);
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
    await page.getByTestId('dash-accounts-empty').locator('p').click();
    await expect.poll(() => answered).toBe(true);
    await staysHome(page);
  });

  test('a word about the end that comes late does not touch a form begun since', async ({
    page,
    person,
  }) => {
    test.slow();
    await open(page, person);
    await press(page, 'step-next');
    await page.context().route('**/me/onboarding', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      await route.continue();
    });
    const answered = page.waitForResponse('**/me/onboarding');
    await press(page, 'first-run-skip');
    await press(page, 'step-add');
    const name = page.locator('[data-testid="form-name"] input');
    await name.fill('Карта');
    await answered;
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/\/start\/accounts\/new$/);
    await expect(page.getByTestId('form-stay')).toHaveCount(0);
    await expect(page.getByText('Вернуться к первым шагам')).toHaveCount(0);
    await expect(name).toHaveValue('Карта');
  });
});

test('without a connection the end is not claimed, and home is open all the same', async ({
  page,
  person,
  whileOffline,
}) => {
  await open(page, person);
  await expect(page).toHaveURL(at('currencies'));
  await press(page, 'step-next');
  await whileOffline(async () => {
    await expect(page.getByTestId('first-run-offline')).toBeVisible();
    await press(page, 'first-run-skip');
    await expect(page.getByTestId('first-run-unconfirmed')).toBeVisible();
    await expect(page).toHaveURL(at('accounts'));
    // Gone on with it: the word that it failed does not follow.
    await press(page, 'step-without');
    await expect(page).toHaveURL(at('income'));
    await expect(page.getByTestId('first-run-unconfirmed')).toHaveCount(0);
    await press(page, 'first-run-skip');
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
  // Twice through the run, at a person's pace.
  test.slow();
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
    await press(page, 'step-next');
    await expect(page.getByTestId(`entry-${account.id}`)).toContainText('Kept account');
    await expect(page.getByTestId('first-run-picture')).toBeVisible();
    // One time to the end, the other out of the middle.
    if (i === 0) {
      await press(page, 'step-next');
      for (const step of ['income', 'goal', 'budget']) {
        await expect(page).toHaveURL(at(step));
        await press(page, 'step-without');
      }
      await expect(page.getByTestId('first-run-summary')).toContainText('Kept account');
      await press(page, 'first-run-finish');
    } else await press(page, 'first-run-skip');
    await staysHome(page);
  }
  expect(await accountsOf(person)).toEqual(before);
  expect(await finishedAt(person)).toBe(ended);
});

test('every question takes its answer, one record each, and Back meets each question once', async ({
  page,
  person,
}) => {
  await open(page, person);
  await press(page, 'step-next');
  await press(page, 'step-add');
  await expect(page).toHaveURL(/\/start\/accounts\/new$/);
  await expect(page.locator('main h1')).toBeFocused();
  await page.locator('[data-testid="form-name"] input').fill('Карта');
  await page.locator('[data-testid="form-bank"] input').fill('Банк');
  await press(page, 'form-country', 'button');
  await page.getByRole('combobox', { name: 'Страна или код' }).fill('Португалия');
  await page.getByRole('option', { name: 'Португалия' }).click();
  await page.locator('[data-testid="form-opening"] input').fill('2450');
  // Enter in a field is the button, and the question is back with the answer in it.
  await page.locator('[data-testid="form-name"] input').press('Enter');
  await expect(page).toHaveURL(at('accounts'));
  await expect(page.getByTestId('first-run-accounts-list')).toContainText('Карта');
  await expect(page.getByTestId('first-run-picture')).toContainText('2 450');
  await page.goBack();
  await expect(page).toHaveURL(at('currencies'));
  await press(page, 'step-next');
  await press(page, 'step-next');

  await press(page, 'step-add');
  await page.locator('[data-testid="source-name"] input').fill('Работа');
  await page.locator('[data-testid="source-gross"] input').fill('3000');
  await press(page, 'form-submit');
  await expect(page).toHaveURL(at('income'));
  await expect(page.getByTestId('first-run-income-list')).toContainText('Работа');
  await press(page, 'step-next');

  await press(page, 'step-add');
  await page.locator('[data-testid="goal-name"] input').fill('Отпуск');
  await page.locator('[data-testid="goal-target"] input').fill('1500');
  await expect(page.getByTestId('quick-add')).toHaveCount(0);
  await press(page, 'goal-accounts', 'button');
  await page.getByTestId('goal-accounts-sheet').getByRole('checkbox', { name: /Карта/ }).check();
  await page.getByTestId('goal-accounts-done').click();
  await expect(page.getByTestId('goal-accounts')).toContainText('Карта');
  await press(page, 'form-submit');
  await expect(page).toHaveURL(at('goal'));
  await expect(page.getByTestId('first-run-goal-list')).toContainText('Отпуск');
  await expect(page.getByTestId('goal-funding')).toHaveCount(0);
  await press(page, 'step-next');
  await expect(page).toHaveURL(at('budget'));
  await press(page, 'step-without');

  await expect(page.getByTestId('first-run-summary')).toContainText('Работа');
  await press(page, 'first-run-finish');
  await staysHome(page);
  for (const [path, name] of [
    ['/accounts', 'Карта'],
    ['/income-sources', 'Работа'],
    ['/goals', 'Отпуск'],
  ] as const) {
    const list = (await (await person.api('GET', path)).json()) as { name: string }[];
    expect(list.map((r) => r.name)).toEqual([name]);
  }
  const [card] = (await (await person.api('GET', '/accounts')).json()) as { goalId: string }[];
  const [goal] = (await (await person.api('GET', '/goals')).json()) as { id: string }[];
  expect(card!.goalId).toBe(goal!.id);
});

test('a connection lost over a form keeps what is typed, and a reload over it goes Home', async ({
  page,
  person,
  whileOffline,
}) => {
  const account = await person.createAccount('Kept account');
  await open(page, person, '/settings');
  await page.getByTestId('settings-first-run').click();
  await press(page, 'step-next');
  await press(page, 'step-next');
  await press(page, 'step-without');
  await press(page, 'step-add');
  const name = page.locator('[data-testid="goal-name"] input');
  await name.fill('Отпуск');
  await whileOffline(async () => {
    await expect(page.getByTestId('form-submit')).toBeDisabled();
    await expect(name).toHaveValue('Отпуск');
    await page.goBack();
    await page.getByTestId('form-stay').click();
    await expect(name).toHaveValue('Отпуск');
    // The question gives the cursor back; what is typed before that goes where it goes.
    await expect(name).toBeFocused();
  });
  await page.locator('[data-testid="goal-target"] input').fill('1500');
  await press(page, 'form-submit');
  await expect(page).toHaveURL(at('goal'));
  // The answer is written, so a reload has nothing to ask again and nothing to write again.
  await page.reload();
  await staysHome(page);
  const goals = (await (await person.api('GET', '/goals')).json()) as { name: string }[];
  expect(goals.map((g) => g.name)).toEqual(['Отпуск']);

  // The address of a form alone is not a run, and whoever has data is not asked.
  await page.goto(`/start/accounts/${account.id}/edit`);
  await staysHome(page);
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
  await press(other, 'step-next');
  await press(page, 'first-run-skip');
  await staysHome(page);
  const ended = await finishedAt(person);

  await expect(other).toHaveURL(at('accounts'));
  await press(other, 'first-run-skip');
  await staysHome(other);
  expect(await finishedAt(person)).toBe(ended);
});

test('fits a small phone with text twice as large, in either language', async ({
  page,
  person,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page, person);
  await expect(page).toHaveURL(at('currencies'));
  for (const id of ['segment-ru', 'segment-en', 'first-run-skip']) {
    const { width, height } = (await page.getByTestId(id).boundingBox())!;
    expect(Math.min(width, height), id).toBeGreaterThanOrEqual(44);
  }
  await expect(page.getByTestId('quick-add')).toHaveCount(0);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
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
    await press(page, /^step-(next|without)$/);
  }
});
