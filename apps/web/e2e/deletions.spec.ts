import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * A deletion of a record that was changed since the person saw it (TASK-175, ADR 0031),
 * in Chromium and WebKit against the real API. It said 200, it was 777 on another device,
 * and the 777 went without a word. What counts is what is left in the database.
 */

test.describe.configure({ timeout: 60_000 });
test.use({ serviceWorkers: 'block' });

const json = async <T>(answer: Promise<Response>) => (await (await answer).json()) as T;
type Row = Record<string, unknown> & { id: string };

interface Subject {
  what: string;
  /** The part of every test id of its question. */
  id: string;
  /** Money that came or went carries its sign in the question too (TASK-177). */
  sign?: '+' | '−';
  /** Makes it with 200 in it, and says where it is deleted. */
  make: (person: Person) => Promise<{
    at: string;
    /** Opens what the «delete» is on. */
    open?: (page: Page) => Promise<void>;
    /** Somebody else: it says 777 now. */
    change: () => Promise<unknown>;
    /** What is left of it: its amount, or nothing. */
    left: () => Promise<string | undefined>;
  }>;
  remove?: (page: Page) => Promise<void>;
}
const amountOf = (rows: Row[], id: string, field: string) => {
  const row = rows.find((r) => r.id === id && !r.archivedAt);
  return row ? String(Number(row[field])) : undefined;
};
/** Reads the list the record is in, as the API has it now. */
const reads = (person: Person, list: string, id: string, field: string) => async () =>
  amountOf(await json<Row[]>(person.api('GET', list)), id, field);

const source = {
  name: 'Work',
  grossAmount: '200',
  currency: 'USD',
  taxRate: '0',
  commissionRate: '0',
  payDays: [],
  isPrimary: false,
  activeFrom: '2026-01-01',
};

const SUBJECTS: Subject[] = [
  {
    what: 'a balance',
    id: 'balance-delete',
    async make(person) {
      const { id: account } = await person.createAccount('Alpha');
      const { id } = await json<Row>(
        person.api('POST', `/accounts/${account}/balances`, { amount: '200' }),
      );
      const list = `/accounts/${account}/balances`;
      return {
        at: `/accounts/${account}`,
        open: (page) => page.getByTestId(`balance-entry-${id}`).click(),
        change: () => person.api('PATCH', `/balances/${id}`, { amount: '777' }),
        left: reads(person, list, id, 'amount'),
      };
    },
  },
  {
    what: 'a transfer',
    id: 'transfer-delete',
    async make(person) {
      const from = await person.createAccount('Alpha');
      const to = await person.createAccount('Beta');
      await person.api('POST', `/accounts/${from.id}/balances`, { amount: '1000' });
      const { id } = await json<Row>(
        person.api('POST', '/transfers', {
          fromAccountId: from.id,
          toAccountId: to.id,
          amountSent: '200',
        }),
      );
      return {
        at: '/transfers',
        open: (page) => page.getByTestId(`transfer-${id}`).click(),
        change: () =>
          person.api('PATCH', `/transfers/${id}`, { amountSent: '777', amountReceived: '777' }),
        left: reads(person, '/transfers', id, 'amountSent'),
      };
    },
  },
  {
    what: 'an inflow',
    id: 'inflow-delete',
    sign: '+',
    async make(person) {
      const account = await person.createAccount('Alpha');
      const work = await json<Row>(person.api('POST', '/income-sources', source));
      const { id } = await json<Row>(
        person.api('POST', '/inflows', {
          incomeSourceId: work.id,
          amount: '200',
          accountId: account.id,
        }),
      );
      return {
        at: `/plan/income/${work.id}`,
        open: (page) => page.getByTestId(`inflow-row-${id}`).click(),
        change: () => person.api('PATCH', `/inflows/${id}`, { amount: '777' }),
        left: reads(person, `/inflows?sourceId=${work.id}`, id, 'amount'),
      };
    },
  },
  {
    what: 'an expense',
    id: 'expense-delete',
    sign: '−',
    async make(person) {
      const { id } = await json<Row>(
        person.api('POST', '/expenses', {
          name: 'Internet',
          categoryName: 'Home',
          amount: '200',
          currency: 'USD',
          period: 'monthly',
          activeFrom: '2026-01-01',
        }),
      );
      return {
        at: `/plan/expenses/${id}/edit`,
        change: () => person.api('PATCH', `/expenses/${id}`, { amount: '777' }),
        left: reads(person, '/expenses', id, 'amount'),
      };
    },
  },
  {
    what: 'a budget',
    id: 'budget-delete',
    async make(person) {
      const { id } = await json<Row>(
        person.api('POST', '/budgets', {
          name: 'Food',
          monthlyLimit: '200',
          currency: 'USD',
          activeFrom: '2026-01-01',
        }),
      );
      return {
        at: `/plan/budgets/${id}/edit`,
        change: () => person.api('PATCH', `/budgets/${id}`, { monthlyLimit: '777' }),
        left: reads(person, '/budgets', id, 'monthlyLimit'),
      };
    },
  },
  {
    what: 'an income source',
    id: 'source-delete',
    sign: '+',
    async make(person) {
      const { id } = await json<Row>(person.api('POST', '/income-sources', source));
      return {
        at: `/plan/income/${id}`,
        change: () => person.api('PATCH', `/income-sources/${id}`, { grossAmount: '777' }),
        left: reads(person, '/income-sources', id, 'grossAmount'),
      };
    },
  },
  {
    what: 'a goal',
    id: 'goal-delete',
    async make(person) {
      const { id } = await json<Row>(
        person.api('POST', '/goals', { name: 'Trip', targetAmount: '200', currency: 'USD' }),
      );
      return {
        at: `/goals/${id}`,
        change: () => person.api('PATCH', `/goals/${id}`, { targetAmount: '777' }),
        left: reads(person, '/goals', id, 'targetAmount'),
      };
    },
  },
  {
    /* Its worth is a row of its own, and the asset itself was not touched. */
    what: 'an asset with a new valuation',
    id: 'asset-delete',
    async make(person) {
      const { id } = await json<Row>(
        person.api('POST', '/assets', { name: 'Garage', currency: 'USD', countsInTotal: true }),
      );
      const value = (value: string, valuedOn: string) =>
        person.api('POST', `/assets/${id}/valuations`, { value, valuedOn });
      await value('200', '2026-01-01');
      return {
        at: `/assets/${id}`,
        change: () => value('777', '2026-02-01'),
        left: reads(person, '/assets', id, 'value'),
      };
    },
  },
  {
    what: 'a valuation',
    id: 'valuation-remove',
    async make(person) {
      const asset = await json<Row>(
        person.api('POST', '/assets', { name: 'Garage', currency: 'USD', countsInTotal: true }),
      );
      const list = `/assets/${asset.id}/valuations`;
      const { id } = await json<Row>(
        person.api('POST', list, { value: '200', valuedOn: '2026-01-01' }),
      );
      return {
        at: `/assets/${asset.id}`,
        change: () => person.api('PATCH', `/valuations/${id}`, { value: '777' }),
        left: reads(person, list, id, 'value'),
      };
    },
    remove: (page) => page.locator('[data-testid^="valuation-remove-"]').click(),
  },
  {
    /* So is the balance of an account. */
    what: 'an account with a new balance',
    id: 'account-delete',
    async make(person) {
      const { id } = await person.createAccount('Alpha');
      const write = (amount: string) => person.api('POST', `/accounts/${id}/balances`, { amount });
      await write('200');
      return {
        at: `/accounts/${id}`,
        change: () => write('777'),
        left: reads(person, '/accounts', id, 'balance'),
      };
    },
    async remove(page) {
      await page.getByTestId('account-menu').click();
      await page.getByRole('menuitem').last().click();
    },
  },
];
const balance = SUBJECTS[0]!;

async function enter(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
}
/** As far as the question, over 200. */
async function ask(page: Page, subject: Subject, made: Awaited<ReturnType<Subject['make']>>) {
  await made.open?.(page);
  await (subject.remove?.(page) ?? page.getByTestId(subject.id).click());
  await expect(page.getByTestId(`${subject.id}-question`)).toBeVisible();
  await expect(page.getByTestId('delete-record')).toContainText('200');
}
const confirm = (page: Page, { id }: Subject) => page.getByTestId(`${id}-confirm`).click();
/** Every deletion the page has sent, by how it was answered. */
function deletions(page: Page) {
  const sent: number[] = [];
  page.on('response', (answer) => {
    const request = answer.request();
    const archives =
      request.method() === 'PATCH' && /"archivedAt":"/.test(request.postData() ?? '');
    if (request.method() === 'DELETE' || archives) sent.push(answer.status());
  });
  return sent;
}

for (const subject of SUBJECTS)
  test(`${subject.what} that says 777 now is not deleted by an answer about 200`, async ({
    page,
    person,
  }) => {
    const made = await subject.make(person);
    await enter(page, person);
    await page.goto(made.at);
    const sent = deletions(page);
    const question = page.getByTestId(`${subject.id}-question`);
    await ask(page, subject, made);
    await expect(page.getByTestId('delete-changed')).toHaveCount(0);
    await made.change();
    await confirm(page, subject);

    // The same question, over what is there now.
    await expect(page.getByTestId('delete-changed')).toBeVisible();
    await expect(page.getByTestId('delete-record')).toContainText('777');
    await expect(page.getByTestId('delete-was').first()).toContainText('200');
    const said = (await question.innerText()).replace(/\s/g, '');
    for (const amount of ['777', '200'])
      expect(/[+−]/.exec(said.slice(0, said.indexOf(amount)).slice(-3))?.[0]).toBe(subject.sign);
    expect(await made.left()).toBe('777');
    expect(sent).toEqual([409]);

    // «Cancel» keeps it, and a new press asks about 777 from the start.
    await page.getByTestId(`${subject.id}-cancel`).click();
    await expect(question).toHaveCount(0);
    expect(await made.left()).toBe('777');
    await (subject.remove?.(page) ?? page.getByTestId(subject.id).click());
    await expect(page.getByTestId('delete-record')).toContainText('777');
    await expect(page.getByTestId('delete-changed')).toHaveCount(0);
    await confirm(page, subject);
    await expect(question).toHaveCount(0);
    await expect.poll(made.left).toBe(undefined);
    /* The row is gone before the page has heard of it. */
    await expect.poll(() => sent.length).toBe(2);
    expect(sent.at(-1)).toBeLessThan(300);
  });

test('a goal is not deleted by an answer that knew of no account of its own', async ({
  page,
  person,
}) => {
  const { id } = await json<Row>(
    person.api('POST', '/goals', { name: 'Trip', targetAmount: '200', currency: 'USD' }),
  );
  const { id: account } = await person.createAccount('Alpha');
  const row = async (list: string, id: string) =>
    (await json<Row[]>(person.api('GET', list))).find((r) => r.id === id);
  await enter(page, person);
  await page.goto(`/goals/${id}`);
  const sent = deletions(page);
  await page.getByTestId('goal-delete').click();
  const question = page.getByTestId('goal-delete-question');
  await expect(question).toContainText('Счетов у цели нет');
  expect((await person.api('PATCH', `/accounts/${account}`, { goalId: id })).status).toBe(200);
  await page.getByTestId('goal-delete-confirm').click();

  await expect(page.getByTestId('delete-changed')).toBeVisible();
  await expect(question).toContainText('1 счёт');
  await expect(question).not.toContainText('Счетов у цели нет');
  expect((await row('/goals', id))?.archivedAt).toBeNull();
  expect((await row('/accounts', account))?.goalId).toBe(id);
  expect(sent).toEqual([409]);

  await page.getByTestId('goal-delete-confirm').click();
  await expect(page).toHaveURL(/\/goals$/);
  expect((await row('/goals', id))?.archivedAt).toBeTruthy();
  expect((await row('/accounts', account))?.goalId).toBeNull();
  expect(sent).toEqual([409, 200]);
});

test('a second press after the question deletes what it has shown', async ({ page, person }) => {
  const made = await balance.make(person);
  await enter(page, person);
  await page.goto(made.at);
  await ask(page, balance, made);
  await made.change();
  await confirm(page, balance);
  await expect(page.getByTestId('delete-changed')).toBeVisible();
  await confirm(page, balance);
  await expect(page.getByTestId('balance-delete')).toHaveCount(0);
  expect(await made.left()).toBe(undefined);
});

for (const subject of [balance, SUBJECTS[3]!])
  test(`${subject.what} is deleted with one question, also when the answer was lost`, async ({
    page,
    person,
    environment,
  }) => {
    const made = await subject.make(person);
    await enter(page, person);
    await page.goto(made.at);
    const answers: number[] = [];
    await page.route(`${environment.api}/**`, async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      const response = await route.fetch();
      answers.push(response.status());
      if (answers.length === 1) return route.abort('connectionreset');
      return route.fulfill({ response });
    });
    await ask(page, subject, made);
    await confirm(page, subject);
    await expect(page.getByTestId(subject.id)).toHaveCount(0, { timeout: 20_000 });
    expect(answers).toEqual([204, 404]);
    expect(await made.left()).toBe(undefined);
    await expect(page.getByTestId(`${subject.id}-question`)).toHaveCount(0);
    await expect(page.getByTestId('unsaved-notice')).toHaveCount(0);
  });

for (const answer of ['retry', 'dismiss'] as const)
  test(`a deletion that waited without a network asks before it takes 777: ${answer}`, async ({
    page,
    person,
    whileOffline,
  }) => {
    const made = await balance.make(person);
    await enter(page, person);
    await page.goto(made.at);
    await expect(page.locator('button[data-testid^="balance-entry-"]').first()).toBeVisible();
    await whileOffline(async () => {
      await ask(page, balance, made);
      await confirm(page, balance);
      await expect(page.getByTestId('balance-delete')).toHaveCount(0);
      await made.change();
    });
    await page.getByTestId('unsaved-notice').click({ timeout: 20_000 });
    await expect(page.getByTestId('changed-now')).toContainText('777');
    await expect(page.getByTestId('changed-mine')).toContainText('200');
    expect(await made.left()).toBe('777');
    await page.locator(`[data-testid^="unsaved-${answer}-"]`).click();
    await expect(page.locator('[data-testid^="unsaved-row-"]')).toHaveCount(0);
    await expect.poll(made.left).toBe(answer === 'retry' ? undefined : '777');
  });

test('a deletion that waited without a network goes out when nothing has changed', async ({
  page,
  person,
  whileOffline,
}) => {
  const made = await balance.make(person);
  await enter(page, person);
  await page.goto(made.at);
  await expect(page.locator('button[data-testid^="balance-entry-"]').first()).toBeVisible();
  await whileOffline(async () => {
    await ask(page, balance, made);
    await confirm(page, balance);
    await expect(page.getByTestId('balance-delete')).toHaveCount(0);
  });
  await expect.poll(made.left, { timeout: 20_000 }).toBe(undefined);
  await expect(page.getByTestId('unsaved-notice')).toHaveCount(0);
});

test('the question over a changed amount says neither of them while amounts are hidden', async ({
  page,
  person,
  otherTab,
}) => {
  const made = await balance.make(person);
  await enter(page, person);
  await page.goto(made.at);
  const other = await otherTab('/');
  const eye = other.getByTestId('home-hide-amounts');
  await expect(eye).toHaveAttribute('aria-pressed', 'false');
  await page.bringToFront();
  await ask(page, balance, made);
  await made.change();
  await confirm(page, balance);
  await expect(page.getByTestId('delete-changed')).toBeVisible();
  await eye.click();
  const question = page.getByTestId('balance-delete-question');
  await expect(question).toContainText('••••');
  await expect(question).not.toContainText(/777|200/);
  await confirm(page, balance);
  await page
    .getByTestId('reveal-amounts')
    .getByRole('button', { name: 'Оставить скрытыми', exact: true })
    .click();
  expect(await made.left()).toBe('777');
});

/** What the app got before the API knew of versions. */
test('with an API that has no versions a deletion goes out as it used to', async ({
  page,
  person,
  environment,
}) => {
  const made = await balance.make(person);
  await enter(page, person);
  const headers: (string | undefined)[] = [];
  await page.route(`${environment.api}/**`, async (route) => {
    const request = route.request();
    if (request.method() === 'DELETE') headers.push(request.headers()['record-version']);
    if (request.method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    if (!/json/.test(response.headers()['content-type'] ?? '')) return route.fulfill({ response });
    const accounts = new URL(request.url()).pathname === '/accounts';
    const body = JSON.stringify(await response.json(), (key, value: unknown) => {
      if (key === 'version' || key === 'versionWithAmount') return undefined;
      // The old API had no Spends. Their balance references cannot exist without a version.
      if (accounts && ['hasSpends', 'current', 'stated'].includes(key)) return undefined;
      return value;
    });
    await route.fulfill({ response, body });
  });
  await page.goto(made.at);
  await ask(page, balance, made);
  await confirm(page, balance);
  await expect(page.getByTestId('balance-delete')).toHaveCount(0);
  await expect.poll(made.left).toBe(undefined);
  expect(headers).toEqual([undefined]);
});

for (const locale of ['ru', 'en'])
  test(`an old essential flag never asks for another confirmation in ${locale}`, async ({
    page,
    person,
  }) => {
    await person.api('GET', '/me');
    await person.api('PATCH', '/me', { locale });
    const expense = SUBJECTS.find((s) => s.id === 'expense-delete')!;
    const made = await expense.make(person);
    const path = '/expenses/' + made.at.split('/').at(-2);
    await enter(page, person);
    await page.goto(made.at);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    const sent = deletions(page);
    await ask(page, expense, made);
    await person.api('PATCH', path, { isEssential: true, amount: '777' });
    await confirm(page, expense);
    await expect(page.getByTestId('delete-changed')).toBeVisible();
    await expect(page.getByTestId('delete-record')).toContainText('777');
    await expect(page.getByTestId('delete-was')).toHaveCount(1);
    await expect(page.getByTestId('delete-was')).toContainText('200');
    await expect(page.getByTestId('expense-delete-question')).not.toContainText('isEssential');
    expect(sent).toEqual([409]);

    // The question now names the new amount. The old client touches only its flag.
    await person.api('PATCH', path, { isEssential: false });
    await confirm(page, expense);
    await expect(page.getByTestId('expense-delete-question')).toHaveCount(0);
    await expect.poll(made.left).toBeUndefined();
    expect(sent).toEqual([409, 409, 204]);
  });
