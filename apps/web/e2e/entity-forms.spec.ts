import type { Locator, Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * The forms every entity is written on (TASK-132), in Chromium and WebKit: the
 * whole way from the keyboard — an empty press, putting it right, saving,
 * changing it, leaving without a word — and what a small phone with text twice
 * as large makes of them.
 */

const field = (page: Page, id: string) => page.locator(`[data-testid="${id}"] input`);

/** What a person types into each form, in the order the Tab key meets it. */
const forms = [
  {
    list: '/accounts',
    create: '/accounts/new',
    name: 'form-name',
    missing: 3,
    async fill(page: Page) {
      await page.keyboard.type('Alpha');
      await page.keyboard.press('Tab');
      await page.keyboard.type('Bank');
      await page.getByTestId('country-trigger').focus();
      await page.keyboard.press('Enter');
      await page.keyboard.type('Португ');
      await expect(page.getByRole('option', { name: 'Португалия' })).toBeVisible();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('country-value')).toHaveText('Португалия');
    },
  },
  {
    list: '/income-sources',
    create: '/plan/income/new',
    name: 'source-name',
    missing: 1,
    fill: (page: Page) => page.keyboard.type('Alpha'),
  },
  {
    list: '/expenses',
    create: '/plan/expenses/new',
    name: 'expense-name',
    missing: 3,
    async fill(page: Page) {
      await page.keyboard.type('Alpha');
      await page.keyboard.press('Tab');
      await page.keyboard.type('12,5');
      await field(page, 'expense-category').focus();
      await page.keyboard.type('Home');
    },
  },
  {
    list: '/budgets',
    create: '/plan/budgets/new',
    name: 'budget-name',
    missing: 2,
    /* The suggestions between them are one stop, whatever their number. */
    async fill(page: Page) {
      await page.keyboard.type('Alpha');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await page.keyboard.type('12,5');
    },
  },
  {
    list: '/goals',
    create: '/goals/new',
    name: 'goal-name',
    missing: 2,
    async fill(page: Page) {
      await page.keyboard.type('Alpha');
      await page.keyboard.press('Tab');
      const mode = page.getByTestId('goal-mode').getByRole('combobox');
      await expect(mode).toBeFocused();
      await expect(mode).toHaveValue('fixed');
      await page.keyboard.press('Tab');
      const target = field(page, 'goal-target');
      await expect(target).toBeFocused();
      await page.keyboard.type('12,5');
      await expect(target).toHaveValue('12,5');
    },
  },
  {
    list: '/assets',
    create: '/assets/new',
    name: 'asset-name',
    missing: 1,
    fill: (page: Page) => page.keyboard.type('Alpha'),
  },
];
/** Where a record is changed: only the plan's have a prefix the API does not. */
const editOf = (list: string, id: string) =>
  `${{ '/income-sources': '/plan/income', '/expenses': '/plan/expenses', '/budgets': '/plan/budgets' }[list] ?? list}/${id}/edit`;

for (const { list, create, name, missing, fill } of forms) {
  test(`${create} is filled, refused, saved and changed from the keyboard`, async ({
    page,
    person,
  }) => {
    const rows = async (): Promise<{ id: string; name: string }[]> =>
      (await person.api('GET', list)).json();
    let writes = 0;
    page.on('request', (r) => {
      if (['POST', 'PATCH'].includes(r.method()) && new URL(r.url()).pathname.startsWith(list))
        writes += 1;
    });
    await page.goto('/sign-in');
    await person.openSession(page);

    await page.goto(create);
    const wrong = page.locator('[aria-invalid="true"]');
    await expect(field(page, name)).toBeVisible();
    await expect(wrong).toHaveCount(0);
    // An empty press marks everything at once and starts at the first; nothing is sent.
    await page.getByTestId('form-submit').focus();
    await page.keyboard.press('Enter');
    await expect(wrong).toHaveCount(missing);
    await expect(field(page, name)).toBeFocused();
    expect(writes).toBe(0);
    // The field that has the cursor shows it.
    expect(
      await page
        .getByTestId(name)
        .evaluate((el) => [getComputedStyle(el).outlineStyle, getComputedStyle(el).outlineWidth]),
    ).toEqual(['solid', '2px']);

    await fill(page);
    await expect(wrong).toHaveCount(0);
    await page.getByTestId('form-submit').focus();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await rows()).map((r) => r.name)).toEqual(['Alpha']);
    await expect(page).not.toHaveURL(/\/new$/);

    const { id } = (await rows())[0]!;
    // Leaving writes nothing, whatever was typed.
    const sent = writes;
    await page.goto(editOf(list, id));
    await field(page, name).fill('Beta');
    await page.goBack();
    await expect(field(page, name)).toHaveCount(0);
    expect(writes).toBe(sent);

    await page.goto(editOf(list, id));
    await expect(field(page, name)).toHaveValue('Alpha');
    await field(page, name).fill('Gamma');
    // Enter in a field is the same press.
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await rows()).map((r) => r.name)).toEqual(['Gamma']);
  });
}

test('a budget opened by its address refuses an empty limit and saves the new one', async ({
  page,
  person,
}) => {
  const activeFrom = new Date().toISOString().slice(0, 10);
  const { id } = await (
    await person.api('POST', '/budgets', {
      name: 'Alpha',
      monthlyLimit: '100',
      currency: 'EUR',
      activeFrom,
      activeTo: null,
    })
  ).json();
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(editOf('/budgets', id));
  const limit = field(page, 'budget-limit');
  await limit.fill('');
  await page.keyboard.press('Enter');
  await expect(limit).toHaveAttribute('aria-invalid', 'true');
  await expect(limit).toBeFocused();
  await page.keyboard.type('150');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/plan/budgets/${id}$`));
  const [row] = await (await person.api('GET', '/budgets')).json();
  expect(Number(row.monthlyLimit)).toBe(150);
});

test.describe('an answer that is late, refused or lost', () => {
  /* A worker that already holds the page may hide its requests from `page.route`,
     in WebKit always and in Chromium now and then: the answer comes as if nothing stood in its way. */
  test.use({ serviceWorkers: 'block' });

  for (const [when, answer] of [
    ['before its categories are here', undefined],
    ['when its categories did not come', 500],
  ] as const) {
    test(`an expense is changed ${when}, and stays in its category`, async ({ page, person }) => {
      const expenses = async () => (await person.api('GET', '/expenses')).json();
      const { id, categoryId } = await (
        await person.api('POST', '/expenses', {
          name: 'Alpha',
          categoryName: 'Test',
          amount: '100',
          currency: 'EUR',
          period: 'monthly',
          billingDay: null,
          billingMonth: null,
          isEssential: false,
          activeFrom: new Date().toISOString().slice(0, 10),
          activeTo: null,
        })
      ).json();
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route('**/expense-categories', async (route) => {
        if (answer) return route.fulfill({ status: answer, json: { code: 'internal' } });
        await held;
        return route.continue();
      });
      await page.goto('/sign-in');
      await person.openSession(page);
      await page.goto(editOf('/expenses', id));
      await expect(field(page, 'expense-category')).toHaveValue('');
      await expect(field(page, 'expense-category')).toHaveAttribute(
        'placeholder',
        'Останется прежней',
      );
      await field(page, 'expense-name').fill('Gamma');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/tab=expenses/);
      expect(await expenses()).toEqual([
        expect.objectContaining({ id, name: 'Gamma', categoryId }),
      ]);
      release();
    });
  }

  test('a new budget whose answer was lost is sent again and stays one budget', async ({
    page,
    person,
  }) => {
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto('/plan/budgets/new');
    await expect(page.getByTestId('currency-trigger')).toContainText('EUR');
    await page.getByTestId('budget-chip-groceries').click();
    await field(page, 'budget-limit').fill('250');
    /* The server writes the budget, and only its first answer never arrives. */
    const answers: number[] = [];
    const keys = new Set<string | undefined>();
    await page.route(
      (url) => url.pathname.endsWith('/budgets'),
      async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        keys.add(route.request().headers()['idempotency-key']);
        const response = await route.fetch();
        answers.push(response.status());
        return answers.length === 1 ? route.abort('failed') : route.fulfill({ response });
      },
    );
    await page.getByTestId('form-submit').click();
    await expect(page).toHaveURL(/tab=budgets/);
    await expect(page.getByText('Продукты')).toHaveCount(1);
    expect(answers).toEqual([201, 201]);
    expect(keys.size).toBe(1);
    expect(keys.has(undefined)).toBe(false);
    expect(await (await person.api('GET', '/budgets')).json()).toHaveLength(1);
  });
});

/** One record of each kind, with a date in it, and where it is changed. */
async function oneOfEach(person: Person) {
  const add = async (list: string, body: object) =>
    editOf(list, (await (await person.api('POST', list, body)).json()).id as string);
  const account = await person.createAccount('Alpha');
  const from = { activeFrom: '2026-01-01', activeTo: null };
  return {
    account: editOf('/accounts', account.id),
    source: await add('/income-sources', {
      ...from,
      name: 'Alpha',
      grossAmount: '100',
      currency: 'EUR',
      taxRate: '0',
      commissionRate: '0',
      payDays: [],
      isPrimary: false,
    }),
    expense: await add('/expenses', {
      ...from,
      categoryName: 'Home',
      name: 'Alpha',
      amount: '12.5',
      currency: 'EUR',
      period: 'monthly',
      billingDay: null,
      billingMonth: null,
      isEssential: false,
    }),
    budget: await add('/budgets', { ...from, name: 'Alpha', monthlyLimit: '100', currency: 'EUR' }),
    goal: await add('/goals', {
      name: 'Alpha',
      targetAmount: '100',
      currency: 'EUR',
      targetDate: '2027-02-28',
    }),
    asset: await add('/assets', {
      name: 'Alpha',
      currency: 'EUR',
      countsInTotal: false,
      acquiredOn: '2025-02-28',
      purchasePrice: null,
    }),
  };
}

/** Before the first paint: a size changed later is still on its way when it is measured. */
const largeText = (page: Page) =>
  page.addInitScript(() =>
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.style.fontSize = '200%';
    }),
  );

test(
  'a date with a part taken out stops the save instead of going out empty',
  { tag: '@half-written-date' },
  async ({ page, person }) => {
    const edit = await oneOfEach(person);
    let writes = 0;
    page.on('request', (r) => {
      if (r.method() === 'PATCH') writes += 1;
    });
    await page.goto('/sign-in');
    await person.openSession(page);
    for (const [path, id] of [
      [edit.goal, 'goal-date'],
      [edit.asset, 'asset-acquired'],
      [edit.source, 'source-active-from'],
      [edit.expense, 'expense-active-from'],
      [edit.budget, 'budget-active-from'],
    ] as const) {
      await page.goto(path);
      const date = field(page, id);
      await expect(date).not.toHaveValue('');
      await date.focus();
      await page.keyboard.press('Backspace');
      /* What the whole of this is about: the browser itself says there is a date and no value. */
      expect(
        await date.evaluate((el: HTMLInputElement) => [el.value, el.validity.badInput]),
        path,
      ).toEqual(['', true]);
      await page.getByTestId('form-submit').click();
      await expect(date, path).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByTestId(id), path).toContainText('Допишите дату');
      await expect(date, path).toBeFocused();
    }
    expect(writes).toBe(0);
  },
);

/** Safari on a computer draws an empty date as today's, so the field says itself that there is none. */
test(
  'an empty date says so, opens the picker, and can be emptied again',
  { tag: '@half-written-date' },
  async ({ page, person, browserName }) => {
    const { budget } = await oneOfEach(person);
    const sent: unknown[] = [];
    page.on('request', (r) => {
      if (r.method() === 'PATCH') sent.push(r.postDataJSON());
    });
    /* The picker is the browser's own and not on the page: what is seen is that it was let open. */
    await page.addInitScript(() => {
      const opened: string[] = [];
      Object.assign(window, { opened });
      const own = HTMLInputElement.prototype.showPicker;
      HTMLInputElement.prototype.showPicker = function () {
        own.call(this);
        opened.push(this.type);
      };
    });
    const opened = () => page.evaluate(() => (window as unknown as { opened: string[] }).opened);
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto(budget);
    const row = page.getByTestId('budget-active-to');
    const date = field(page, 'budget-active-to');
    const words = row.getByText('Не указано');
    const clear = row.getByRole('button', { name: 'Убрать дату' });
    await expect(words).toBeVisible();
    await expect(date).toHaveAccessibleDescription('Не указано');
    await expect(date).toHaveAccessibleName('Дата окончания, необязательно');
    await expect(clear).toHaveCount(0);

    /* On the words, on the label, on the edge of the row. */
    for (const position of [undefined, { x: 40, y: 12 }, { x: 5, y: 50 }]) {
      const before = (await opened()).length;
      await row.click({ position });
      await expect.poll(async () => (await opened()).length).toBe(before + 1);
      await expect(date).toBeFocused();
      await page.keyboard.press('Escape');
      await date.blur();
      await expect(words).toBeVisible();
    }

    await date.focus();
    await page.keyboard.type('0');
    await expect(words).toBeHidden();
    /* Chromium goes from a full part to the next by itself, WebKit waits for Tab. */
    for (const key of browserName === 'webkit' ? '5\t05\t2031' : '5052031')
      await page.keyboard.press(key === '\t' ? 'Tab' : key);
    await expect(date).toHaveValue('2031-05-05');
    await expect(clear).toBeVisible();
    await page.getByTestId('form-submit').click();
    /* The form is left once the answer is here; opened again before that, it would show the old date. */
    await expect(page).toHaveURL(/\/plan\/budgets\/[^/]+$/);
    expect(sent).toEqual([{ activeTo: '2031-05-05' }]);

    await page.goto(budget);
    await expect(date).toHaveValue('2031-05-05');
    await clear.focus();
    await page.keyboard.press('Enter');
    await expect(date).toHaveValue('');
    await expect(date).toBeFocused();
    await expect(words).toBeVisible();
    /* The key emptied the date and did not send the form. */
    expect(sent).toHaveLength(1);
    await page.getByTestId('form-submit').click();
    await expect.poll(() => sent.at(-1)).toEqual({ activeTo: null });
  },
);

test.describe('with large text on a phone', () => {
  /* «PM» of another language would make the time longer than is worked out here. */
  test.use({ locale: 'ru-RU' });

  /** What does not fit the browser cuts, or covers with its calendar, and says nothing of it. */
  test(
    'a date and a time are read whole',
    { tag: '@half-written-date' },
    async ({ page, person, browserName }) => {
      const { account } = await oneOfEach(person);
      await largeText(page);
      await page.goto('/sign-in');
      await person.openSession(page);
      const date = field(page, 'budget-active-to');
      const time = field(page, 'balance-recorded-at');
      const widthOf = (at: Locator, text: string) =>
        at.evaluate((el, written) => {
          const css = getComputedStyle(el);
          const pen = document.createElement('canvas').getContext('2d')!;
          pen.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
          return pen.measureText(written).width;
        }, text);

      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto('/plan/budgets/new');
        await date.fill('2028-08-28');
        await date.blur();
        await page.evaluate(() => document.fonts.ready);
        await date.scrollIntoViewIfNeeded();
        const box = (await date.boundingBox())!;
        const drawn = await widthOf(date, '28/08/2028');
        expect(drawn).toBeLessThan(box.width);
        const clip = { ...box, width: drawn };
        const seen = await page.screenshot({ clip, animations: 'disabled' });
        await page.addStyleTag({
          content: 'input::-webkit-calendar-picker-indicator { display: none !important }',
        });
        const alone = await page.screenshot({ clip, animations: 'disabled' });
        expect(seen.equals(alone), `the calendar is off the date at ${width}px`).toBe(true);

        await page.goto(account.replace(/\/edit$/, ''));
        await page.getByTestId('account-record').click();
        await time.fill('2026-08-28T20:28');
        /* Chrome's calendar is 20px and stands on the same line. */
        const needed =
          (await widthOf(time, '28/08/2026, 20:28')) + (browserName === 'chromium' ? 20 : 0);
        /* One line where it fits, or the date on one and the time on the next. */
        const lines = await time.evaluate((el, wide) => {
          const line = Number.parseFloat(getComputedStyle(el).lineHeight);
          return [Math.round(el.clientHeight / line), wide <= el.clientWidth ? 1 : 2];
        }, needed);
        expect(lines[0], `the lines of the time at ${width}px`).toBe(lines[1]);
      }
    },
  );
});

for (const text of ['plain', 'twice as large'] as const) {
  test(`the first wrong field stands clear of the bar over a keyboard, text ${text}`, async ({
    page,
    person,
  }) => {
    /* What is left of a phone's screen above its keyboard. */
    await page.setViewportSize({ width: 390, height: 470 });
    if (text !== 'plain') await largeText(page);
    await page.goto('/sign-in');
    await person.openSession(page);
    for (const { create, name } of forms) {
      await page.goto(create);
      await expect(field(page, name)).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const submit = page.getByTestId('form-submit');
      await submit.click();
      await expect(field(page, name), create).toBeFocused();
      const place = () =>
        page.getByTestId(name).evaluate((el) => {
          const box = el.getBoundingClientRect();
          const bar = document.querySelector('header')!.getBoundingClientRect();
          const pill = document.querySelector('[data-testid="nav-pill"]')!.getBoundingClientRect();
          return { above: box.top - bar.bottom, below: pill.top - box.bottom };
        });
      await expect.poll(async () => (await place()).above, { message: create }).toBeGreaterThan(0);
      expect((await place()).below, create).toBeGreaterThan(0);
    }
  });
}

/** An answer from the cache is good for a minute; then coming back to the app reads it again. */
async function comeBack(page: Page) {
  await page.clock.fastForward(61_000);
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true })),
  );
}

test('a save from an open form does not undo what was saved from another device', async ({
  page,
  person,
}) => {
  const edit = await oneOfEach(person);
  await page.clock.install();
  await page.goto('/sign-in');
  await person.openSession(page);
  for (const { path, list, name, field: id, key, theirs, shown } of [
    {
      path: edit.account,
      list: '/accounts',
      name: 'form-name',
      field: 'form-bank',
      key: 'bank',
      theirs: 'Theirs',
      shown: 'Theirs',
    },
    ...(
      [
        [edit.source, '/income-sources', 'source-name', 'source-gross', 'grossAmount'],
        [edit.expense, '/expenses', 'expense-name', 'expense-amount', 'amount'],
        [edit.budget, '/budgets', 'budget-name', 'budget-limit', 'monthlyLimit'],
        [edit.goal, '/goals', 'goal-name', 'goal-target', 'targetAmount'],
        [edit.asset, '/assets', 'asset-name', 'asset-price', 'purchasePrice'],
      ] as const
    ).map(([path, list, name, field, key]) => ({
      ...{ path, list, name, field, key },
      theirs: '250',
      shown: '250',
    })),
  ]) {
    const row = async () => (await (await person.api('GET', list)).json())[0];
    const elsewhere = (value: string) =>
      person.api('PATCH', `${list}/${path.split('/').at(-2)}`, { [key]: value });
    await page.goto(path);
    await expect(field(page, name)).toHaveValue('Alpha');
    await expect(field(page, id)).not.toHaveValue(shown);
    await field(page, name).fill('Beta');
    await elsewhere(theirs);
    // The form has not heard of it: what stands there is old, and it is not sent.
    await page.getByTestId('form-submit').click();
    await expect.poll(async () => (await row()).name, { message: list }).toBe('Beta');
    expect((await row())[key], list).toMatch(new RegExp(`^${theirs}(\\.0+)?$`));
    await expect(field(page, name)).toHaveCount(0);

    // Heard of while the form is open, it is shown where nobody wrote.
    await page.goto(path);
    await expect(field(page, id)).toHaveValue(shown);
    await field(page, name).fill('Gamma');
    await elsewhere(key === 'bank' ? 'Later' : '75');
    await comeBack(page);
    await expect(field(page, id), list).toHaveValue(key === 'bank' ? 'Later' : '75');
    await expect(field(page, name)).toHaveValue('Gamma');
  }
});

test(
  'a date being typed is not written over by one from another device',
  { tag: '@half-written-date' },
  async ({ page, person }) => {
    const { goal } = await oneOfEach(person);
    const elsewhere = (change: object) =>
      person.api('PATCH', `/goals/${goal.split('/').at(-2)}`, change);
    await elsewhere({ targetDate: null });
    await page.clock.install();
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto(goal);
    await expect(field(page, 'goal-name')).toHaveValue('Alpha');
    const date = field(page, 'goal-date');
    const held = () =>
      date.evaluate((el: HTMLInputElement) => [el.value, el.validity.badInput] as const);
    await date.focus();
    await page.keyboard.press('0');
    await page.keyboard.press('3');
    expect(await held()).toEqual(['', true]);

    await elsewhere({ name: 'Theirs', targetDate: '2031-05-05' });
    await comeBack(page);
    await expect(field(page, 'goal-name')).toHaveValue('Theirs');
    expect(await held()).toEqual(['', true]);
  },
);

test('a form with something written asks before a tab or Back takes it away', async ({
  page,
  person,
}) => {
  const { goal } = await oneOfEach(person);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(goal.replace('/edit', ''));
  await page.getByTestId('goal-edit').click();
  await expect(page).toHaveURL(goal);
  const name = field(page, 'goal-name');
  await expect(name).toHaveValue('Alpha');
  await name.fill('Beta');

  for (const leave of [() => page.getByTestId('tab-plan').click(), () => page.goBack()]) {
    await leave();
    await expect(page.getByTestId('form-stay')).toBeVisible();
    await page.getByTestId('form-stay').click();
    await expect(page.getByTestId('form-stay')).toHaveCount(0);
    await expect(page).toHaveURL(goal);
    await expect(name).toHaveValue('Beta');
  }
  await page.getByTestId('tab-plan').click();
  await page.getByTestId('form-leave').click();
  await expect(page).toHaveURL(/\/plan/);
  await expect(page.locator('main h1')).toBeFocused();
  expect((await (await person.api('GET', '/goals')).json())[0].name).toBe('Alpha');
  // The screen left for stands in place of the form: the way back does not open it again.
  await page.goBack();
  await expect(page).toHaveURL(goal.replace('/edit', ''));
});

test('leaving a form whose amounts are hidden: one question at a time, and the way back in', async ({
  page,
  person,
  otherTab,
}) => {
  const { goal } = await oneOfEach(person);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(goal.replace('/edit', ''));
  await page.getByTestId('goal-edit').click();
  const target = field(page, 'goal-target');
  await target.fill('7654321');
  const other = await otherTab('/');
  await other.getByTestId('home-hide-amounts').click();
  const stand = page.getByTestId('goal-target').locator('[data-slot="hidden-field"]');
  await expect(stand).toBeFocused();
  const reveal = page.getByTestId('reveal-amounts');
  const stay = page.getByTestId('form-stay');

  // Back puts away the question about amounts, and only it.
  await page.keyboard.press('Enter');
  await expect(reveal).toBeVisible();
  await page.goBack();
  await expect(reveal).toHaveCount(0);
  await expect(stay).toHaveCount(0);
  await expect(page).toHaveURL(goal);
  await expect(stand).toBeFocused();

  // The next one asks about leaving; one more is the same as staying.
  await page.goBack();
  await expect(stay).toBeFocused();
  await expect(reveal).toHaveCount(0);
  for (const answer of [stay, page.getByTestId('form-leave')])
    expect(await answer.evaluate((el: HTMLElement) => el.offsetHeight)).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.outerHTML)).not.toContain('7654321');
  await page.keyboard.press('Enter');
  await expect(stay).toHaveCount(0);
  await expect(page).toHaveURL(goal);
  await expect(stand).toBeFocused();

  await page.keyboard.press('Enter');
  await reveal.getByRole('button', { name: 'Показать' }).press('Enter');
  await expect(target).toBeFocused();
  expect((await target.inputValue()).replace(/\D/g, '')).toBe('7654321');

  // A tab that was pressed has the focus again, in Safari too.
  await page.getByTestId('tab-plan').click();
  await stay.click();
  await expect(page.getByTestId('tab-plan')).toBeFocused();
  await expect(page).toHaveURL(goal);

  // Back over its own question is the same as staying, and the history is whole.
  await page.goBack();
  await expect(stay).toBeVisible();
  /* The question is there before the refused move is undone. */
  await expect(page).toHaveURL(goal);
  await page.goBack();
  await expect(stay).toHaveCount(0);
  await expect(page).toHaveURL(goal);
  await page.goBack();
  await page.getByTestId('form-leave').click();
  await expect(page).toHaveURL(goal.replace('/edit', ''));
});

/* A gesture made twice, or a button pressed twice: the second Back comes while
   the first one, refused, is being undone (TASK-186). */
test('two quick Backs leave a started form at its address, and the next one asks', async ({
  page,
  person,
}) => {
  const { goal } = await oneOfEach(person);
  const record = goal.replace('/edit', '');
  await page.goto('/sign-in');
  await person.openSession(page);
  /* The list, the record and its form are entries of one page. */
  await page.goto('/goals');
  await page.locator(`a[href="${record}"]`).first().click();
  await page.getByTestId('goal-edit').click();
  await expect(page).toHaveURL(goal);
  const name = field(page, 'goal-name');
  await expect(name).toHaveValue('Alpha');
  await name.fill('Beta');
  const stay = page.getByTestId('form-stay');
  const open = page.locator('[role="alertdialog"][data-state="open"]');

  for (const pause of [0, 2, 5, 10, 20, 50]) {
    await page.evaluate(
      (pause) =>
        new Promise<void>((resolve) => {
          /* Until the browser has nothing more to tell. */
          let quiet: ReturnType<typeof setTimeout>;
          const moved = () => {
            clearTimeout(quiet);
            quiet = setTimeout(() => {
              removeEventListener('popstate', moved);
              resolve();
            }, 500);
          };
          addEventListener('popstate', moved);
          history.back();
          setTimeout(() => {
            history.back();
            moved();
          }, pause);
        }),
      pause,
    );
    await expect(page, `after ${pause} ms`).toHaveURL(goal);
    await expect(name).toHaveValue('Beta');
    /* The second one was an answer, and the question may be on its way out, or
       it came too early to be one. */
    if (await open.isVisible()) await stay.click();
    await expect(stay).toHaveCount(0);

    await page.goBack();
    await expect(stay, `Back after ${pause} ms`).toBeVisible();
    await expect(page).toHaveURL(goal);
    await stay.click();
    await expect(stay).toHaveCount(0);
  }
  await page.goBack();
  await page.getByTestId('form-leave').click();
  await expect(page).toHaveURL(record);
  await page.goBack();
  await expect(page).toHaveURL('/goals');
});

test('with no connection the button says why, and what was typed is saved once it is back', async ({
  page,
  person,
  context,
}) => {
  const { goal } = await oneOfEach(person);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(goal);
  const name = field(page, 'goal-name');
  await expect(name).toHaveValue('Alpha');
  await context.setOffline(true);
  await name.fill('Beta');
  await expect(page.getByTestId('form-offline')).toHaveText(/^Нет связи/);
  await expect(page.getByTestId('form-submit')).toBeDisabled();
  await context.setOffline(false);
  await expect(page.getByTestId('form-submit')).toBeEnabled();
  await expect(name).toHaveValue('Beta');
  await page.getByTestId('form-submit').click();
  await expect
    .poll(async () => (await (await person.api('GET', '/goals')).json())[0].name)
    .toBe('Beta');
});

test('every form fits a small phone with text twice as large', async ({ page, person }) => {
  const edits = await oneOfEach(person);
  await page.setViewportSize({ width: 320, height: 568 });
  await largeText(page);
  await page.goto('/sign-in');
  await person.openSession(page);
  const paths = [...forms.map((f) => f.create), ...Object.values(edits)];
  for (const path of paths) {
    await page.goto(path);
    const label = page.locator('main [data-slot="field-row-label"]');
    await expect(label.first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      path,
    ).toBeLessThanOrEqual(0);
    // Nothing a person has to read is cut off or runs into its neighbour: no field, no label,
    // and no day of the month is wider than its own box.
    const cut = await page
      .locator(
        'main [data-field-shell], main form label, main form button[data-testid^="day-"], main [data-slot="button"]',
      )
      .evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth + 1).length);
    expect(cut, path).toBe(0);
    /* The button is in the bar, whole, wherever the page has been scrolled to. */
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await expect(page.getByTestId('form-submit'), path).toBeInViewport({ ratio: 1 });
  }
});
