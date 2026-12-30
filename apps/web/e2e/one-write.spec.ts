import type { Page, Route } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { pageClock } from './support/page-clock';

/**
 * What the critic of TASK-204 has shown: which answer is the newest, that one record is
 * written by one thing at a time, and that whoever only hears the app hears each try. The
 * server is held by hand, in Chromium and WebKit, against the real API.
 */

test.describe.configure({ mode: 'parallel', timeout: 60_000 });
test.use({ serviceWorkers: 'block' });

const field = (page: Page, id: string) => page.locator(`[data-testid="${id}"] input`);
const enter = async (page: Page, person: Person, at: string) => {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(at);
};
const budget = async (person: Person) => {
  const answer = await person.api('POST', '/budgets', {
    name: 'Before',
    monthlyLimit: '500',
    currency: 'EUR',
    activeFrom: '2026-01-01',
  });
  return (await answer.json()) as { id: string };
};
const fillBudget = async (page: Page) => {
  await field(page, 'budget-name').fill('Before');
  await field(page, 'budget-limit').fill('500');
  await expect(page.getByTestId('budget-currency')).toContainText('EUR');
};

/** Holds the requests of one method to one address, each until it is let go. */
async function hold(page: Page, url: string, method: string) {
  const held: ((given?: Parameters<Route['fulfill']>[0]) => Promise<void>)[] = [];
  let holding = true;
  let sent = 0;
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    sent += 1;
    if (!holding) return route.fallback();
    await new Promise<void>((done) =>
      held.push(async (given) => {
        await (given ? route.fulfill(given) : route.continue()).catch(() => undefined);
        done();
      }),
    );
  });
  return {
    sent: () => sent,
    waiting: () => held.length,
    /** The first one that waits: the real answer, or what it is given. */
    next: (given?: Parameters<Route['fulfill']>[0]) => held.shift()!(given),
    free: async () => {
      holding = false;
      for (const go of held.splice(0)) await go();
    },
  };
}

/** Everything that came into the live line, each time that it did. */
async function hear(page: Page) {
  await page.evaluate(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    const line = document.querySelector('[data-slot="announcer"]')!;
    new MutationObserver(() => {
      const words = line.textContent!.trim();
      if (words) heard.push(words);
    }).observe(line, { subtree: true, characterData: true, childList: true });
  });
  return () => page.evaluate(() => (window as unknown as { heard: string[] }).heard);
}

/** Every notice that was put up, whether it is still there or not. */
async function noticesOf(page: Page) {
  await page.evaluate(() => {
    const notices = new Set<Element>();
    Object.assign(window, { notices });
    new MutationObserver(() => {
      for (const one of document.querySelectorAll('[data-sonner-toast]')) notices.add(one);
    }).observe(document.body, { subtree: true, childList: true });
  });
  return () =>
    page.evaluate(() =>
      [...(window as unknown as { notices: Set<Element> }).notices].map((one) => one.textContent),
    );
}

test('a repeat that is answered as the first try was shows what the record is now', async ({
  page,
  person,
  environment,
}) => {
  await enter(page, person, '/plan/budgets/new');
  await fillBudget(page);
  const url = `${environment.api}/budgets`;
  const lists = await hold(page, url, 'GET');
  let tries = 0;
  let replayed: string | undefined;
  await page.route(url, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    tries += 1;
    const answer = await route.fetch();
    if (tries > 1) {
      replayed = answer.headers()['idempotent-replayed'];
      return route.fulfill({ response: answer });
    }
    /* It is written, the answer is lost, and another device changes it before the repeat. */
    const { id, version } = (await answer.json()) as { id: string; version: string };
    const patch = await person.api('PATCH', `/budgets/${id}`, {
      name: 'After',
      monthlyLimit: '900',
      version,
    });
    expect(patch.ok).toBe(true);
    await route.abort('failed');
  });
  await page.evaluate(() => {
    const shown: string[] = [];
    Object.assign(window, { shown });
    new MutationObserver(() => {
      if (document.querySelector('main')?.textContent?.includes('Before')) shown.push('Before');
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  const save = page.getByTestId('form-submit');
  await save.click();
  await expect.poll(() => replayed, { timeout: 20_000 }).toBe('true');
  await expect.poll(() => lists.waiting()).toBeGreaterThan(0);
  /* The list is not here yet, so the form is, and it says that it is at work. */
  await page.waitForTimeout(500);
  await expect(save).toHaveAttribute('aria-busy', 'true');
  await lists.free();
  await expect(save).toHaveCount(0);
  await expect(page.locator('main')).toContainText('After');
  await expect(page.locator('main')).toContainText('900');
  expect(await page.evaluate(() => (window as unknown as { shown: string[] }).shown)).toEqual([]);
  expect(tries).toBe(2);
});

/** The first try is written and its answer lost; what `meanwhile` does comes before the repeat. */
async function loseFirst(page: Page, url: string, meanwhile: (id: string) => Promise<unknown>) {
  const replayed: string[] = [];
  let tries = 0;
  await page.route(url, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    tries += 1;
    const answer = await route.fetch();
    if (tries > 1) {
      replayed.push(answer.headers()['idempotent-replayed'] ?? 'false');
      return route.fulfill({ response: answer });
    }
    await meanwhile(((await answer.json()) as { id: string }).id);
    await route.abort('failed');
  });
  return { replayed, tries: () => tries };
}
/**
 * What a person can see and hear of a notice, frame by frame on the clock of the frames,
 * which `pageClock` leaves alone: how long it could be read, whether it faded once it was
 * there, how many there were, and how often its words were put into the page.
 */
async function watchNotice(page: Page, words: string, promise: string) {
  await page.evaluate(
    ([words, promise]) => {
      const seen = { clear: 0, faded: false, notices: 0, told: 0 };
      Object.assign(window, { seen });
      const known = new Set<Element>();
      let last = 0;
      const look = (now: number) => {
        const notice = [...document.querySelectorAll('[data-sonner-toast]')].find((one) =>
          one.textContent?.includes(words!),
        );
        if (notice) {
          known.add(notice);
          seen.notices = known.size;
          const clear =
            Number(getComputedStyle(notice).opacity) >= 0.8 &&
            notice.getBoundingClientRect().top >= 0;
          if (clear && last) seen.clear += now - last;
          if (!clear && seen.clear) seen.faded = true;
          last = clear ? now : 0;
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
      new MutationObserver((changes) => {
        for (const { type, target, addedNodes } of changes)
          for (const node of type === 'characterData' ? [target] : addedNodes)
            if (node.textContent?.includes(words!)) seen.told += 1;
            else if (node.textContent?.includes(promise!)) seen.told += 1;
      }).observe(
        document.querySelector('[aria-live="polite"]:has([data-sonner-toaster])') ?? document.body,
        {
          subtree: true,
          childList: true,
          characterData: true,
        },
      );
    },
    [words, promise],
  );
  type Seen = { clear: number; faded: boolean; notices: number; told: number };
  return () => page.evaluate(() => ({ ...(window as unknown as { seen: Seen }).seen }));
}
/** The list with one limit in it is on the device, and the form is opened over it. */
const overList = async (page: Page, person: Person) => {
  await person.api('POST', '/budgets', {
    name: 'Other',
    monthlyLimit: '100',
    currency: 'EUR',
    activeFrom: '2026-01-01',
  });
  await enter(page, person, '/plan?tab=budgets');
  await expect(page.locator('main')).toContainText('Other');
  const total = (await page.getByTestId('budgets-left').textContent())!;
  expect(total).toContain('100');
  await page.getByTestId('plan-add').click();
  await fillBudget(page);
  /* «Создать» stands where «Добавить» was, and a tap right after the change is let go. */
  await page.waitForTimeout(700);
  return total;
};

test('a repeat is in no list and in no total while the list cannot be read', async ({
  page,
  person,
  environment,
}) => {
  const total = await overList(page, person);
  const url = `${environment.api}/budgets`;
  let broken = true;
  await page.route(url, (route) =>
    broken && route.request().method() === 'GET'
      ? route.fulfill({ status: 500, json: { code: 'internal', message: 'no' } })
      : route.fallback(),
  );
  /* Another device deletes the record before the repeat is answered. */
  const post = await loseFirst(page, url, async (id) => {
    expect((await person.api('DELETE', `/budgets/${id}`)).ok).toBe(true);
  });
  await page.getByTestId('form-submit').click();
  await expect(page).toHaveURL(/\/plan\?tab=budgets$/, { timeout: 30_000 });
  expect(post.replayed).toEqual(['true']);
  await expect(page.getByText('Бюджет: запись сохранена')).toBeVisible();
  await expect(page.getByText('Список обновится, когда ответит сервер.')).toBeVisible();
  await expect(page.getByTestId('budgets-left')).toHaveText(total);
  await expect(page.locator('main')).toContainText('Other');
  await expect(page.locator('main')).not.toContainText('Before');
  /* The server is back, and there is no such record. The list is what was promised. */
  broken = false;
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('Список обновится')).toHaveCount(0, { timeout: 3000 });
  await expect(page.getByText('Бюджет: запись сохранена')).toBeVisible();
  await expect(page.locator('main')).not.toContainText('Before');
  await page.reload();
  await expect(page.locator('main')).toContainText('Other');
  await expect(page.locator('main')).not.toContainText('Before');
  expect(post.tries()).toBe(2);
});

const WAITED = [
  {
    what: 'a goal',
    list: 'goals',
    at: '/goals/new',
    fill: async (page: Page) => {
      await field(page, 'goal-name').fill('Before');
      await field(page, 'goal-target').fill('500');
    },
    then: /\/goals\/[0-9a-f-]{36}$/,
    words: 'Цель: запись сохранена',
  },
  {
    what: 'a budget',
    list: 'budgets',
    at: '/plan/budgets/new',
    fill: fillBudget,
    then: /\/plan\?tab=budgets$/,
    words: 'Бюджет: запись сохранена',
  },
];
for (const { what, list, at, fill, then, words } of WAITED)
  test(`${what} saved by a repeat is confirmed once to whoever waited in the form, its list unread`, async ({
    page,
    person,
    environment,
  }) => {
    await enter(page, person, at);
    await fill(page);
    const url = `${environment.api}/${list}`;
    const post = await loseFirst(page, url, () => Promise.resolve());
    await page.route(url, (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ status: 500, json: { code: 'internal', message: 'no' } })
        : route.fallback(),
    );
    const heard = await hear(page);
    const notices = await noticesOf(page);
    await page.getByTestId('form-submit').click();
    await expect(page).toHaveURL(then, { timeout: 30_000 });
    expect(post.replayed).toEqual(['true']);

    await expect(page.getByText(words)).toBeVisible();
    await expect(page.getByText('Список обновится')).toBeVisible();
    /* Long enough for a second one, to be seen or to be heard. */
    await page.waitForTimeout(1500);
    expect(await notices()).toEqual([expect.stringContaining(words)]);
    expect(await heard()).toEqual(['Создаём…']);
  });

test('a late change of one budget is told while another one is still said to be saved', async ({
  page,
  person,
  environment,
}) => {
  const { id } = await budget(person);
  await enter(page, person, '/plan?tab=budgets');
  await page.getByTestId(`budget-row-${id}`).click();
  await page.getByTestId('budget-edit').click();
  const changes = await hold(page, `${environment.api}/budgets/${id}`, 'PATCH');
  await expect(field(page, 'budget-name')).toHaveValue('Before');
  await field(page, 'budget-name').fill('Changed');
  /* «Сохранить» stands where «Изменить» was, and a tap right after the change is let go. */
  await page.waitForTimeout(700);
  await page.getByTestId('form-submit').click();
  await expect.poll(() => changes.waiting()).toBe(1);
  await page.goBack();
  await page.getByTestId('form-leave').click();
  await expect(page.getByTestId('budget-page')).toBeVisible();
  await page.goBack();

  const url = `${environment.api}/budgets`;
  let broken = true;
  await page.route(url, (route) =>
    broken && route.request().method() === 'GET'
      ? route.fulfill({ status: 500, json: { code: 'internal', message: 'no' } })
      : route.fallback(),
  );
  await loseFirst(page, url, () => Promise.resolve());
  await page.getByTestId('plan-add').click();
  await fillBudget(page);
  await field(page, 'budget-name').fill('New one');
  await page.waitForTimeout(700);
  await page.getByTestId('form-submit').click();
  await expect(page.getByText('Список обновится')).toBeVisible({ timeout: 30_000 });
  broken = false;
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('Список обновится')).toHaveCount(0, { timeout: 3000 });
  await expect(page.getByText('Бюджет: запись сохранена')).toBeVisible();

  await changes.next();
  const both = page.locator('[data-sonner-toast]', { hasText: 'Бюджет: изменения сохранены' });
  await expect(both).toBeVisible();
  await expect(both).toContainText('Бюджет: запись сохранена');
  await expect(page.locator('main')).toContainText('Changed');
  await expect(page.locator('main')).toContainText('New one');
});

test('a saved record whose list is silent is told as saved, and never as not answered', async ({
  page,
  person,
  environment,
}) => {
  await pageClock(page);
  const total = await overList(page, person);
  const url = `${environment.api}/budgets`;
  const lists = await hold(page, url, 'GET');
  const post = await loseFirst(page, url, () => Promise.resolve());
  const save = page.getByTestId('form-submit');
  await save.click();
  await expect.poll(() => post.replayed, { timeout: 20_000 }).toEqual(['true']);
  await expect.poll(() => lists.waiting()).toBeGreaterThan(0);
  await page.evaluate(() => window.passTime(13_000));
  await expect(page.getByText('Сервер принял изменения')).toBeVisible();
  await expect(page.getByText('Сервер пока не ответил')).toHaveCount(0);
  await expect(save).toHaveAttribute('aria-busy', 'true');
  /* Nobody waits for the list any longer than for a write. */
  const seen = await watchNotice(page, 'Бюджет: запись сохранена', 'Список обновится');
  await page.evaluate(() => window.passTime(34_000));
  await expect(page).toHaveURL(/\/plan\?tab=budgets$/);
  await expect(page.getByText('Бюджет: запись сохранена')).toBeVisible();
  await expect(page.getByTestId('budgets-left')).toHaveText(total);
  await expect(page.locator('main')).not.toContainText('Before');
  await lists.free();
  await expect(page.locator('main')).toContainText('Before');
  await expect(page.getByTestId('budgets-left')).not.toHaveText(total);
  /* The list it has promised is here. That the record is saved is there to be read still. */
  await expect(page.getByText('Список обновится')).toHaveCount(0, { timeout: 1000 });
  await page.waitForTimeout(3000);
  const { clear, faded, notices, told } = await seen();
  expect(clear).toBeGreaterThan(2000);
  expect({ faded, notices, told }).toEqual({ faded: false, notices: 1, told: 1 });
  await page.evaluate(() => window.passTime(10_000));
  await expect(page.getByText('Бюджет: запись сохранена')).toHaveCount(0);
  expect(post.tries()).toBe(2);
});

test('a record made elsewhere is not told as deleted while an old list is read again', async ({
  page,
  person,
  environment,
}) => {
  const source = (name: string) =>
    person.api('POST', '/income-sources', {
      name,
      grossAmount: '600',
      currency: 'USD',
      payDays: [12],
      activeFrom: '2026-01-01',
    });
  await source('First');
  await enter(page, person, '/plan?tab=income');
  await expect(page.locator('main')).toContainText('First');
  /* The list goes to the device, and two minutes pass. */
  await page.waitForTimeout(2500);
  const { id } = (await (await source('Current')).json()) as { id: string };
  await page.addInitScript(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 120_000;
  });
  const lists = await hold(page, `${environment.api}/income-sources`, 'GET');
  await page.goto(`/plan/income/${id}`);
  await expect.poll(() => lists.waiting()).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  await expect(page.getByText('Источник не найден')).toHaveCount(0);
  await lists.free();
  await expect(page.locator('main')).toContainText('Current');
});

test('a list that was asked for before the record was made does not hide it', async ({
  page,
  person,
  environment,
}) => {
  await page.goto('/sign-in');
  await person.openSession(page);
  const lists = await hold(page, `${environment.api}/budgets`, 'GET');
  await page.goto('/plan/budgets/new');
  await fillBudget(page);
  await expect.poll(() => lists.waiting()).toBeGreaterThan(0);
  const early = lists.waiting();
  await page.getByTestId('form-submit').click();
  await expect(page).toHaveURL(/\/plan/);
  /* It was asked for once more, and the first one comes with what there was then. */
  await expect.poll(() => lists.waiting()).toBeGreaterThan(early);
  for (let i = 0; i < early; i++) await lists.next({ json: [] });
  await page.waitForTimeout(300);
  await expect(page.getByTestId('budgets-empty')).toHaveCount(0);
  await lists.free();
  await expect(page.locator('main')).toContainText('Before');
  await expect(page.getByTestId('budgets-empty')).toHaveCount(0);
});

test('a budget is saved, ended or deleted, one at a time and by its own name', async ({
  page,
  person,
  environment,
}) => {
  const { id } = await budget(person);
  await enter(page, person, `/plan/budgets/${id}/edit`);
  const save = page.getByTestId('form-submit');
  const end = page.getByTestId('budget-end');
  const del = page.getByTestId('budget-delete');
  await expect(field(page, 'budget-name')).toHaveValue('Before');
  const heard = await hear(page);
  const edits = await hold(page, `${environment.api}/budgets/${id}`, 'PATCH');

  await field(page, 'budget-name').fill('Other');
  await save.click();
  await expect(save.locator('[data-slot="pending-ring"]')).toBeVisible();
  await expect(page.locator('[data-slot="pending-ring"]')).toHaveCount(1);
  await expect(end).toBeDisabled();
  await expect(del).toBeDisabled();
  await expect(page.locator('main')).not.toContainText('Завершаем…');
  expect(await heard()).toEqual(['Сохраняем…']);
  await edits.next({ status: 500, json: { error: { code: 'internal', message: 'boom' } } });
  await expect(end).toBeEnabled();

  await end.click();
  await expect(end.locator('[data-slot="pending-ring"]')).toBeVisible();
  await expect(page.locator('[data-slot="pending-ring"]')).toHaveCount(1);
  await expect(save).toBeDisabled();
  await expect(del).toBeDisabled();
  await field(page, 'budget-name').press('Enter');
  expect(edits.sent()).toBe(2);
  /* As long as any other wait, and told of the same way. */
  await expect(page.getByText('Сервер отвечает дольше обычного')).toBeVisible({ timeout: 10_000 });
  await edits.next();
  await expect(end).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/plan/budgets/${id}$`));
  expect((await heard()).filter((words) => words === 'Сохраняем…')).toHaveLength(1);
  expect(edits.sent()).toBe(2);
});

test('a source that is being ended cannot be deleted in the same moment', async ({
  page,
  person,
  environment,
}) => {
  const made = await person.api('POST', '/income-sources', {
    name: 'Work',
    grossAmount: '600',
    currency: 'USD',
    payDays: [12],
    activeFrom: '2026-01-01',
  });
  const { id } = (await made.json()) as { id: string };
  await enter(page, person, `/plan/income/${id}`);
  const url = `${environment.api}/income-sources/${id}`;
  const edits = await hold(page, url, 'PATCH');
  const deletions = await hold(page, url, 'DELETE');
  const end = page.getByTestId('source-end');
  await end.click();
  await expect(end).toHaveAttribute('aria-busy', 'true');
  for (const other of ['source-delete', 'source-edit', 'source-record-inflow', 'payday-mark'])
    await expect(page.getByTestId(other)).toBeDisabled();
  await page.getByTestId('source-delete').click({ force: true });
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await edits.next();
  await expect(page.getByTestId('source-delete')).toBeEnabled();
  expect([edits.sent(), deletions.sent()]).toEqual([1, 0]);
});

test('a second try is heard like the first, and each of them once', async ({
  page,
  person,
  environment,
}) => {
  await enter(page, person, '/plan/budgets/new');
  await fillBudget(page);
  await page.route(`${environment.api}/budgets`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await new Promise((done) => setTimeout(done, 710));
    await route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'no' } } });
  });
  const heard = await hear(page);
  const save = page.getByTestId('form-submit');
  for (const times of [1, 2]) {
    await save.click();
    await expect(save).toHaveAttribute('aria-busy', 'true');
    await expect(save).not.toHaveAttribute('aria-busy', 'true');
    expect((await heard()).filter((words) => words === 'Создаём…')).toHaveLength(times);
  }
});

test('the link by mail and Google do not go out together', async ({ page, environment }) => {
  await page.goto('/sign-in');
  const letters = await hold(page, `${environment.auth}/auth/v1/otp*`, 'POST');
  let google = 0;
  await page.route(`${environment.auth}/auth/v1/authorize*`, (route) => {
    google += 1;
    return route.abort();
  });
  await page.locator('#email').fill('somebody@example.test');
  await page.locator('#email').press('Enter');
  await expect(page.getByTestId('sign-in-send')).toHaveAttribute('aria-busy', 'true');
  await page.locator('#email').press('Enter');
  await expect(page.getByTestId('sign-in-google')).toBeDisabled();
  await page.getByTestId('sign-in-google').click({ force: true });
  expect([letters.sent(), google]).toEqual([1, 0]);
  await letters.next({ status: 500, json: { code: 500, msg: 'no' } });
  await expect(page.getByTestId('sign-in-google')).toBeEnabled();
});

test('a silent link, a Google that went nowhere and a refusal leave both ways open', async ({
  page,
  environment,
}) => {
  await pageClock(page);
  await page.goto('/sign-in');
  const letters = await hold(page, `${environment.auth}/auth/v1/otp*`, 'POST');
  /* The way out is called off, and the tab stays where it is. */
  await page.route(`${environment.auth}/auth/v1/authorize*`, (route) => route.abort('aborted'));
  const link = page.getByTestId('sign-in-send');
  const google = page.getByTestId('sign-in-google');
  await page.locator('#email').fill('somebody@example.test');
  await page.locator('#email').press('Enter');
  await expect(google).toBeDisabled();
  await page.evaluate(() => window.passTime(13_500));
  await google.click({ noWaitAfter: true });
  await expect(google).toHaveAttribute('aria-busy', 'true');
  await letters.next({ status: 400, json: { code: 400, msg: 'no' } });
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(link).toBeDisabled();
  await page.evaluate(() => window.passTime(13_000));
  await expect(google).toBeEnabled();
  await expect(google).not.toHaveAttribute('aria-busy', 'true');
  await expect(link).toBeEnabled();
  await link.click();
  await expect.poll(() => letters.sent()).toBe(2);
});
