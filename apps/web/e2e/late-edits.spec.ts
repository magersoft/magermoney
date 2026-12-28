import type { Page, Route } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * An edit that reaches the server after a newer one (TASK-172, ADR 0031), in
 * Chromium and WebKit against the real API: it changes nothing, and the person is
 * asked, with both values in front of them. What counts is the rows of the database.
 * One made over the person's own silent edit is in `long-writes.spec.ts`.
 */

test.describe.configure({ timeout: 60_000 });
test.use({ serviceWorkers: 'block' });

const field = (page: Page, id: string) => page.locator(`[data-testid="${id}"] input`);
const amount = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const question = (page: Page) => page.getByTestId('changed-elsewhere');

interface Subject {
  what: string;
  /** The person's first change, and the newer one. */
  first: string;
  second: string;
  button: string;
  /** What is there to change, and its address in the API. */
  make: (person: Person) => Promise<{ at: string; path: string }>;
  fill: (page: Page, at: string, value: string) => Promise<void>;
  read: (person: Person, path: string) => Promise<string>;
  body: (value: string) => object;
}
const json = async <T>(answer: Promise<Response>) => (await (await answer).json()) as T;

const balance: Subject = {
  what: 'a balance',
  first: '200',
  second: '300',
  button: '[data-slot="quick-action-confirm"]',
  async make(person) {
    const { id } = await person.createAccount('Alpha');
    const [entry] = await json<{ id: string }[]>(person.api('GET', `/accounts/${id}/balances`));
    return { at: `/accounts/${id}`, path: `/balances/${entry!.id}` };
  },
  async fill(page, at, value) {
    if (new URL(page.url()).pathname !== at) await page.goto(at);
    await page.locator('button[data-testid^="balance-entry-"]').click();
    await amount(page).fill(value);
  },
  async read(person, path) {
    const [account] = await json<{ id: string }[]>(person.api('GET', '/accounts'));
    const rows = await json<{ id: string; amount: string }[]>(
      person.api('GET', `/accounts/${account!.id}/balances`),
    );
    return String(Number(rows.find((row) => path.endsWith(row.id))!.amount));
  },
  body: (value) => ({ amount: value }),
};
const goal: Subject = {
  what: 'the sum of a goal',
  first: '600',
  second: '700',
  button: '[data-testid="form-submit"]',
  async make(person) {
    const { id } = await json<{ id: string }>(
      person.api('POST', '/goals', { name: 'Alpha', targetAmount: '500', currency: 'USD' }),
    );
    return { at: `/goals/${id}/edit`, path: `/goals/${id}` };
  },
  async fill(page, at, value) {
    if (new URL(page.url()).pathname !== at) await page.goto(at);
    await field(page, 'goal-target').fill(value);
  },
  async read(person, path) {
    const goals = await json<{ id: string; targetAmount: string }[]>(person.api('GET', '/goals'));
    return String(Number(goals.find((row) => path.endsWith(row.id))!.targetAmount));
  },
  body: (value) => ({ targetAmount: value }),
};
const name: Subject = {
  what: 'the name of an account',
  first: 'First',
  second: 'Second',
  button: '[data-testid="form-submit"]',
  async make(person) {
    const { id } = await person.createAccount('Alpha');
    return { at: `/accounts/${id}/edit`, path: `/accounts/${id}` };
  },
  async fill(page, at, value) {
    if (new URL(page.url()).pathname !== at) await page.goto(at);
    await field(page, 'form-name').fill(value);
  },
  async read(person) {
    const [account] = await json<{ name: string }[]>(person.api('GET', '/accounts'));
    return account!.name;
  },
  body: (value) => ({ name: value }),
};

async function enter(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
}

/** The first change is kept on its way to the server until it is let go; the rest pass. */
async function onTheWay(page: Page, url: string) {
  let go = () => {};
  const gate = new Promise<void>((resolve) => (go = resolve));
  const answers: number[] = [];
  let sent = 0;
  await page.route(url, async (route: Route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    sent += 1;
    if (sent === 1) await gate;
    const response = await route.fetch();
    answers.push(response.status());
    await route.fulfill({ response }).catch(() => undefined);
  });
  return { left: () => expect.poll(() => sent).toBe(1), arrive: () => go(), answers };
}

for (const subject of [balance, goal, name]) {
  test(`${subject.what}: a change that comes after a newer one leaves it, and is asked about`, async ({
    page,
    person,
    browser,
    environment,
  }) => {
    const { at, path } = await subject.make(person);
    await enter(page, person);
    await subject.fill(page, at, subject.first);
    const wire = await onTheWay(page, environment.api + path);
    await page.locator(subject.button).click();
    await wire.left();

    // Another device: the windows of one take turns, and never overtake each other (ADR 0018).
    const device = await browser.newContext({ serviceWorkers: 'block' });
    try {
      const other = await device.newPage();
      await enter(other, person);
      await subject.fill(other, at, subject.second);
      await other.locator(subject.button).click();
      await expect.poll(() => subject.read(person, path)).toBe(subject.second);
    } finally {
      await device.close();
    }

    wire.arrive();
    await expect(question(page)).toBeVisible();
    expect(wire.answers).toEqual([409]);
    await expect(page.getByTestId('changed-now')).toContainText(subject.second);
    await expect(page.getByTestId('changed-mine')).toContainText(subject.first);
    expect(await subject.read(person, path)).toBe(subject.second);

    // Back in the form nothing that was typed is gone, and nothing is written.
    await page.getByTestId('changed-back').click();
    await expect(question(page)).toHaveCount(0);
    await expect(page.locator(subject.button)).toBeEnabled();
    expect(await subject.read(person, path)).toBe(subject.second);
  });

  for (const which of ['save-mine', 'keep-theirs'] as const)
    test(`${subject.what}: changed on another device, and the answer is «${which}»`, async ({
      page,
      person,
    }) => {
      const { at, path } = await subject.make(person);
      await enter(page, person);
      await subject.fill(page, at, subject.first);
      await person.api('PATCH', path, subject.body(subject.second));
      await page.locator(subject.button).click();
      await expect(question(page)).toBeVisible();
      expect(await subject.read(person, path)).toBe(subject.second);
      await page.getByTestId(`changed-${which}`).click();
      await expect(question(page)).toHaveCount(0);
      await expect(page.locator(subject.button)).toHaveCount(0);
      const kept = which === 'save-mine' ? subject.first : subject.second;
      await expect.poll(() => subject.read(person, path)).toBe(kept);
    });
}

/* A goal is deleted by a stamp and stays in the database, a balance is deleted for good. */
for (const [subject, how] of [
  [goal, ['PATCH', { archivedAt: '2026-12-01T00:00:00.000Z' }]],
  [balance, ['DELETE', undefined]],
] as const)
  test(`${subject.what}, deleted elsewhere: the change says that it is gone`, async ({
    page,
    person,
  }) => {
    const { at, path } = await subject.make(person);
    await enter(page, person);
    await subject.fill(page, at, subject.first);
    expect((await person.api(how[0], path, how[1])).status).toBeLessThan(300);
    await page.locator(subject.button).click();
    await expect(page.getByText('Эту запись удалили, сохранить изменения уже нельзя.')).toHaveCount(
      1,
    );
    await expect(question(page)).toHaveCount(0);
    await expect(page.getByText(/Попробуйте ещё раз/)).toHaveCount(0);
  });

test('an asset deleted elsewhere takes no worth, and the sheet says why', async ({
  page,
  person,
}) => {
  const { id } = await json<{ id: string }>(
    person.api('POST', '/assets', { name: 'Alpha', currency: 'USD' }),
  );
  await enter(page, person);
  await page.goto(`/assets/${id}`);
  await page.getByTestId('asset-revalue').click();
  await amount(page).fill('777');
  await person.api('PATCH', `/assets/${id}`, { archivedAt: '2026-12-01T00:00:00.000Z' });
  await page.locator('[data-slot="quick-action-confirm"]').click();
  await expect(page.getByText('Этот актив уже удалили, записать оценку нельзя.')).toBeVisible();
  const [asset] = await json<{ value: string | null }[]>(person.api('GET', '/assets'));
  expect(asset!.value).toBeNull();
});

test('changes made one after another without a network all arrive, in their order', async ({
  page,
  person,
  whileOffline,
}) => {
  const { at, path } = await balance.make(person);
  await enter(page, person);
  await page.goto(at);
  const row = page.locator('button[data-testid^="balance-entry-"]');
  await expect(row).toBeVisible();
  const sent: string[] = [];
  page.on('response', (answer) => {
    if (answer.request().method() !== 'PATCH' || !answer.url().endsWith(path)) return;
    const { amount: value } = answer.request().postDataJSON() as { amount: string };
    sent.push(`${Number(value)} ${answer.status()}`);
  });
  await whileOffline(async () => {
    for (const value of ['200', '250', '300']) {
      await balance.fill(page, at, value);
      await page.locator(balance.button).click();
      await expect(page.locator(balance.button)).toHaveCount(0);
      await expect(row).toContainText(value);
    }
  });
  await expect.poll(() => sent, { timeout: 20_000 }).toEqual(['200 200', '250 200', '300 200']);
  expect(await balance.read(person, path)).toBe('300');
  await expect(page.getByTestId('unsaved-notice')).toHaveCount(0);
});

for (const mine of [true, false])
  test(`a change made without a network over a newer one waits for an answer: ${mine ? 'mine' : 'the present one'}`, async ({
    page,
    person,
    whileOffline,
  }) => {
    const { at, path } = await balance.make(person);
    await enter(page, person);
    await page.goto(at);
    await expect(page.locator('button[data-testid^="balance-entry-"]')).toBeVisible();
    await whileOffline(async () => {
      await balance.fill(page, at, '200');
      await page.locator(balance.button).click();
      await expect(page.locator(balance.button)).toHaveCount(0);
      await person.api('PATCH', path, balance.body('300'));
    });
    await page.getByTestId('unsaved-notice').click({ timeout: 20_000 });
    await expect(page.getByTestId('changed-now')).toContainText('300');
    await expect(page.getByTestId('changed-mine')).toContainText('200');
    expect(await balance.read(person, path)).toBe('300');
    await page.locator(`[data-testid^="unsaved-${mine ? 'retry' : 'dismiss'}-"]`).click();
    await expect(page.locator('[data-testid^="unsaved-row-"]')).toHaveCount(0);
    await expect.poll(() => balance.read(person, path)).toBe(mine ? '200' : '300');
  });
