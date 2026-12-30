import type { Page } from '@playwright/test';
import { SystemClock } from '@magermoney/domain';
import { expect, test, type Person } from './fixtures/local';
import { client } from './support/demo-user';
import { DOUBLE_TAP_MS, tapsApart } from './support/double-tap';
import { expectRecordingDismissed } from './support/toasts';
import { expectUncovered } from './support/uncovered';

/**
 * What the sheets offer and what they say afterwards (TASK-138), in Chromium and
 * WebKit against the real API. What counts is the rows of the database: a payout
 * and a rate are pressed in, a record is taken back, and nothing is written twice.
 */

const TODAY = new SystemClock().today();
const field = (page: Page, id: string) => page.locator(`[data-testid="${id}"] input`);
const pick = (page: Page, id: string) => page.locator(`[data-testid="${id}"] select`);
const amountOf = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const confirmOf = (page: Page) => page.locator('[data-slot="quick-action-confirm"]');
const toastOf = (page: Page) => page.locator('[data-sonner-toast][data-visible="true"]');
const undoOf = (page: Page) => toastOf(page).getByRole('button', { name: 'Отменить' });
const offer = (page: Page, id: string) => page.getByTestId(id).getByRole('button');

type Row = Record<string, string | null>;
/** The rows as they are in the database, not as the API or the page tells of them. */
async function rows(person: Person, table: string): Promise<Row[]> {
  const { data, error } = await client('E2E_SUPABASE_SERVICE_ROLE_KEY')
    .from(table)
    .select('*')
    .eq('user_id', person.id);
  if (error) throw new Error(`Local database: ${error.code}`);
  return data as Row[];
}
/** What each account holds: the newest of its entries. */
async function balances(person: Person): Promise<Record<string, number>> {
  const accounts = (await (await person.api('GET', '/accounts')).json()) as {
    id: string;
    balance: string;
  }[];
  return Object.fromEntries(accounts.map((a) => [a.id, Number(a.balance)]));
}
async function account(person: Person, name: string, currency: string, amount = '1000') {
  const answer = await person.api('POST', '/accounts', {
    name,
    bank: 'Quick test provider',
    country: 'PT',
    currency,
    kind: 'bank_account',
    openingBalance: { amount },
  });
  return ((await answer.json()) as { id: string }).id;
}
async function source(person: Person, over: object = {}) {
  const answer = await person.api('POST', '/income-sources', {
    name: 'Studio',
    grossAmount: '2001',
    currency: 'USD',
    isPrimary: true,
    activeFrom: '2026-01-01',
    ...over,
  });
  return ((await answer.json()) as { id: string }).id;
}
const rate = (person: Person, base: string, value: string) =>
  person.api('PUT', '/rates/manual', { base, date: TODAY, value });

async function enter(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  // Allow the built app its normal startup window on a cold profile.
  await expect(page.getByTestId('home-hide-amounts')).toBeVisible({ timeout: 10_000 });
}
async function open(page: Page, name: Kind['name']) {
  await page.getByTestId('quick-add').focus();
  await page.keyboard.press('Enter');
  await page.getByTestId(`segment-${name}`).click();
  await expect(page.getByTestId(`${name}-form`)).toBeVisible();
}

interface Kind {
  name: 'balance' | 'transfer' | 'inflow' | 'spend';
  table: string;
  /** The entries of the two accounts it adds. */
  entries: number;
  /** What is said of it. */
  said: RegExp;
  fill: (page: Page, ids: string[]) => Promise<void>;
}
const KINDS: Kind[] = [
  {
    name: 'balance',
    table: 'balance_entries',
    entries: 1,
    said: /Остаток на счёте «Alpha».*150/,
    fill: (page, [id]) => page.getByTestId(`balance-pick-${id}`).click(),
  },
  {
    name: 'transfer',
    table: 'transfers',
    entries: 2,
    said: /Перевод Alpha → Beta.*150/,
    async fill(page, [from, to]) {
      await pick(page, 'transfer-from').selectOption(from!);
      await pick(page, 'transfer-to').selectOption(to!);
    },
  },
  {
    name: 'inflow',
    table: 'inflows',
    entries: 1,
    said: /Поступление Studio → Alpha.*150/,
    fill: async (page, [id]) => void (await pick(page, 'inflow-account').selectOption(id!)),
  },
  {
    name: 'spend',
    table: 'spends',
    entries: 0,
    said: /Без бюджета.*150/,
    async fill(page, [id]) {
      await pick(page, 'spend-account').selectOption(id!);
      await page.waitForTimeout(DOUBLE_TAP_MS + 50);
    },
  },
];
async function save(page: Page, kind: Kind, ids: string[]) {
  await open(page, kind.name);
  await kind.fill(page, ids);
  await amountOf(page).fill('150');
  if (kind.name === 'spend')
    await page.getByTestId('spend-question').getByRole('radio').first().check();
  await confirmOf(page).click();
  await expect(confirmOf(page)).toHaveCount(0);
}

test.use({ serviceWorkers: 'block', locale: 'ru-RU' });

test('a payout is pressed in, written once and not offered again', async ({ page, person }) => {
  const id = await account(person, 'Alpha', 'USD');
  const day = Number(TODAY.slice(8));
  await source(person, {
    payDays: [day, day > 14 ? day - 12 : day + 12].sort((a, b) => a - b),
    defaultAccountId: id,
  });
  await enter(page, person);
  await open(page, 'inflow');
  const button = offer(page, 'inflow-payout');
  await expect(button).toContainText('Выплата по графику');
  await expect(button).toContainText(/1\s?000,5/);
  await expect(amountOf(page)).toHaveValue('');
  expect(await rows(person, 'inflows')).toHaveLength(0);

  /* From the keyboard: Safari does not focus a button that was pressed. */
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(amountOf(page)).toHaveValue(/^1\s?000,5/);
  await expect(button).toContainText('Подставлено');
  await expect(button).toBeFocused();
  await confirmOf(page).click();
  await expect(toastOf(page)).toContainText('Записано');
  const written = await rows(person, 'inflows');
  expect(written).toHaveLength(1);
  expect(Number(written[0]!.amount)).toBe(1000.5);
  expect(written[0]!.received_on).toBe(TODAY);
  expect((await balances(person))[id]).toBe(2000.5);

  await open(page, 'inflow');
  await page.waitForLoadState('networkidle');
  /* The next pay day is more than a week away. */
  await expect(button).toHaveCount(0);
});

test('a source with no pay days is offered nothing', async ({ page, person }) => {
  await account(person, 'Alpha', 'USD');
  await source(person);
  await enter(page, person);
  await open(page, 'inflow');
  await expect(pick(page, 'inflow-source').locator('option').first()).toHaveText(/Studio/);
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('inflow-payout')).toHaveCount(0);
});

test('what is received by the rate is pressed in, and another account takes its own', async ({
  page,
  person,
}) => {
  const euro = await account(person, 'Euro', 'EUR');
  const pound = await account(person, 'Rouble', 'RUB');
  const dollar = await account(person, 'Dollar', 'USD');
  await rate(person, 'EUR', '1.25');
  await rate(person, 'RUB', '1.5');
  await enter(page, person);
  await open(page, 'transfer');
  await pick(page, 'transfer-from').selectOption(euro);
  await pick(page, 'transfer-to').selectOption(dollar);
  await amountOf(page).fill('100');
  const button = offer(page, 'transfer-hint');
  await expect(button).toContainText(/По курсу на .*125/);
  await expect(field(page, 'transfer-received')).toHaveValue('');
  await button.click();
  await expect(field(page, 'transfer-received')).toHaveValue(/^125/);

  await pick(page, 'transfer-from').selectOption(pound);
  await expect(field(page, 'transfer-received')).toHaveValue('');
  await expect(button).toContainText('150');
  await button.click();
  /* The bank gave a little less: what is typed is what is written. */
  await field(page, 'transfer-received').fill('148');
  await expect(page.getByTestId('transfer-hint').getByRole('button')).toHaveCount(0);
  await confirmOf(page).click();
  await expect(toastOf(page)).toContainText(/Rouble → Dollar: ушло .*100.*пришло .*148/);

  expect(await rows(person, 'transfers')).toHaveLength(1);
  expect(await balances(person)).toEqual({ [euro]: 1000, [pound]: 900, [dollar]: 1148 });
});

test('an inflow of another currency is credited by the rate', async ({ page, person }) => {
  const id = await account(person, 'Alpha', 'USD');
  await source(person, { currency: 'EUR' });
  await rate(person, 'EUR', '1.25');
  await enter(page, person);
  await open(page, 'inflow');
  await pick(page, 'inflow-account').selectOption(id);
  await amountOf(page).fill('100');
  await offer(page, 'inflow-hint').click();
  await expect(field(page, 'inflow-credited')).toHaveValue(/^125/);
  await confirmOf(page).click();
  await expect(toastOf(page)).toContainText(/на счёт пришло .*125/);
  expect((await balances(person))[id]).toBe(1125);
});

test('with no rate nothing is offered, and what was credited is typed by hand', async ({
  page,
  person,
  environment,
}) => {
  const id = await account(person, 'Alpha', 'USD');
  await source(person, { currency: 'EUR' });
  await page.route(
    (url) => url.origin === environment.api && url.pathname.startsWith('/rates'),
    (route) => route.abort(),
  );
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await open(page, 'inflow');
  await pick(page, 'inflow-account').selectOption(id);
  await amountOf(page).fill('10');
  await expect(field(page, 'inflow-credited')).toBeVisible();
  await expect(page.getByTestId('inflow-hint')).toHaveCount(0);
  await field(page, 'inflow-credited').fill('12');
  await confirmOf(page).click();
  await expect(toastOf(page)).toContainText('Записано');
  expect((await balances(person))[id]).toBe(1012);
});

for (const kind of KINDS)
  test(`${kind.name}: said what and where, undone, and the same again is not questioned`, async ({
    page,
    person,
  }) => {
    const ids = [await account(person, 'Alpha', 'USD'), await account(person, 'Beta', 'USD')];
    await source(person);
    const before = await balances(person);
    const already = (await rows(person, kind.table)).length;
    const entries = (await rows(person, 'balance_entries')).length;
    await enter(page, person);

    await save(page, kind, ids);
    await expect(toastOf(page)).toContainText('Записано');
    await expect(toastOf(page)).toContainText(kind.said);
    expect(await rows(person, kind.table)).toHaveLength(already + 1);
    expect(await rows(person, 'balance_entries')).toHaveLength(entries + kind.entries);

    if (kind.name === 'spend') await page.waitForTimeout(DOUBLE_TAP_MS + 50);
    await undoOf(page).click();
    await expect(toastOf(page).last()).toContainText(
      kind.name === 'spend' ? 'Счёт не изменился' : 'Запись отменена',
    );
    expect(await rows(person, kind.table)).toHaveLength(already);
    expect(await rows(person, 'balance_entries')).toHaveLength(entries);
    expect(await balances(person)).toEqual(before);

    await save(page, kind, ids);
    await expect(page.getByTestId('saved-before')).toHaveCount(0);
    await expect(toastOf(page).last()).toContainText('Записано');
    expect(await rows(person, kind.table)).toHaveLength(already + 1);
  });

for (const kind of KINDS.filter((k) => k.entries > 0))
  test(`${kind.name}: a newer balance on top is not undone from under, and the page says so`, async ({
    page,
    person,
  }) => {
    const ids = [await account(person, 'Alpha', 'USD'), await account(person, 'Beta', 'USD')];
    await source(person);
    await enter(page, person);
    await save(page, kind, ids);
    await expect(undoOf(page)).toBeVisible();
    await person.api('POST', `/accounts/${ids[0]}/balances`, { amount: '777' });
    const written = await rows(person, 'balance_entries');

    /* The entry a transfer or an inflow has written is not to be deleted by itself. */
    const linked = written.find((entry) => entry.transfer_id ?? entry.inflow_id);
    if (kind.name !== 'balance') {
      const refused = await fetch(`${process.env.E2E_API_URL}/balances/${linked!.id}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${(await person.session()).access_token}` },
      });
      expect(refused.status).toBe(409);
    }

    await undoOf(page).click();
    await expect(toastOf(page).last()).toContainText('Отменить уже нельзя');
    expect(await rows(person, 'balance_entries')).toHaveLength(written.length);
    expect((await balances(person))[ids[0]!]).toBe(777);
  });

for (const kind of KINDS)
  test(`${kind.name}: kept on the device it is not called recorded, and is sent once`, async ({
    page,
    person,
    whileOffline,
  }) => {
    const ids = [await account(person, 'Alpha', 'USD'), await account(person, 'Beta', 'USD')];
    await source(person);
    const already = (await rows(person, kind.table)).length;
    await enter(page, person);
    /* The lists the sheet reads have to be there before the connection goes. */
    await open(page, kind.name);
    await kind.fill(page, ids);
    await amountOf(page).fill('150');
    if (kind.name === 'spend')
      await page.getByTestId('spend-question').getByRole('radio').first().check();
    await whileOffline(async () => {
      await confirmOf(page).evaluate((button: HTMLElement) => {
        button.click();
        button.click();
      });
      await expect(confirmOf(page)).toHaveCount(0);
      await expect(toastOf(page)).toContainText('Сохранено на устройстве');
      await expect(toastOf(page)).toContainText(kind.said);
      await expect(toastOf(page)).not.toContainText('Записано');
      await expect(undoOf(page)).toHaveCount(0);
      expect(await rows(person, kind.table)).toHaveLength(already);
    });
    await expect
      .poll(async () => (await rows(person, kind.table)).length, { timeout: 20_000 })
      .toBe(already + 1);
    await page.waitForLoadState('networkidle');
    expect(await rows(person, kind.table)).toHaveLength(already + 1);
  });

test('hidden amounts are in neither the offer nor the words, and undoing asks for them', async ({
  page,
  person,
}) => {
  const id = await account(person, 'Alpha', 'USD');
  await source(person, { payDays: [Number(TODAY.slice(8))], defaultAccountId: id });
  await enter(page, person);
  await open(page, 'inflow');
  await offer(page, 'inflow-payout').click();
  await confirmOf(page).click();
  await expect(toastOf(page)).toContainText(/2\s?001/);
  await page.getByTestId('home-hide-amounts').click();
  await expect(toastOf(page)).toContainText('Поступление Studio → Alpha');
  expect(await toastOf(page).textContent()).not.toMatch(/\d/);

  await undoOf(page).click();
  await expect(page.getByTestId('reveal-amounts')).toBeVisible();
  expect(await rows(person, 'inflows')).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('reveal-amounts')).toHaveCount(0);

  await open(page, 'inflow');
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('inflow-payout')).toHaveCount(0);
});

/** With large text on a small phone both do not fit, and then it is the toast that is whole. */
for (const [width, height, text, free, name] of [
  [390, 844, 100, 1, 'Alpha'],
  [320, 720, 200, 0.75, 'Alpha'],
  [320, 640, 200, 0, 'Расчётный счёт в Bank of Georgia'],
] as const)
  test(`the notice of a refused write is not taken by a toast, ${width}×${height} and ${text}%`, async ({
    page,
    person,
    environment,
    whileOffline,
  }) => {
    const ids = [await account(person, name, 'USD'), await account(person, 'Beta', 'USD')];
    await page.setViewportSize({ width, height });
    await page.addInitScript((size) => {
      document.addEventListener('DOMContentLoaded', () => {
        document.documentElement.style.fontSize = `${size}%`;
      });
    }, text);
    await page.route(`${environment.api}/accounts/${ids[0]}/balances`, (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 409,
            headers: { 'access-control-allow-origin': '*' },
            json: { code: 'refused', message: '' },
          })
        : route.fallback(),
    );
    await enter(page, person);
    await whileOffline(async () => {
      await save(page, KINDS[0]!, ids);
      await expect(toastOf(page)).toContainText('Сохранено на устройстве');
    });
    const notice = page.getByTestId('unsaved-notice');
    await expect(notice).toBeVisible({ timeout: 20_000 });
    /* What it promised has come to its end. */
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);

    await save(page, KINDS[1]!, ids);
    await expect(toastOf(page)).toContainText('Записано');
    const edges = async () => {
      const [card, toast] = [await notice.boundingBox(), await toastOf(page).boundingBox()];
      return {
        free: (toast!.y - card!.y) / card!.height >= free,
        whole: toast!.y >= 0 && toast!.y + toast!.height <= height,
      };
    };
    await expect.poll(edges).toEqual({ free: true, whole: true });
    await expect(undoOf(page)).toBeInViewport({ ratio: 1 });
    await undoOf(page).click({ trial: true });
    if (free === 0) return;
    await notice.click();
    await expect(page.locator('[data-testid^="unsaved-row-"]')).toHaveCount(1);
  });

/** A toast comes in at the top, and there a sheet on a low window says what it is about. */
for (const [width, height, text] of [
  [390, 500, 100],
  [320, 568, 100],
  [320, 568, 200],
] as const)
  test.describe(`over a sheet, ${width}×${height} and ${text}%`, () => {
    test.use({ viewport: { width, height } });
    test.beforeEach(({ page }) =>
      page.addInitScript((size) => {
        document.addEventListener('DOMContentLoaded', () => {
          document.documentElement.style.fontSize = `${size}%`;
        });
      }, text),
    );
    /* With large text the cursor in the amount has the head of the sheet scrolled away. */
    const top = (page: Page) => page.locator('[data-slot="quick-action-top"]');
    const again = async (page: Page) => {
      await page.getByTestId('quick-add').focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('balance-form')).toBeVisible();
    };
    /** As tall as it may be: a toast that has gone gives its place back. */
    const roomy = (page: Page) =>
      expect
        .poll(
          () =>
            page
              .locator('[data-slot="quick-action-sheet"]')
              .evaluate((e: HTMLElement) => e.style.getPropertyValue('--sheet-room')),
          { timeout: 1500 },
        )
        .toBe('92dvh');

    test('what was recorded is no longer told once another sheet opens', async ({
      page,
      person,
      whileOffline,
    }) => {
      const id = await account(person, 'Alpha', 'USD');
      const old = await person.api('POST', '/accounts', {
        name: 'Omega',
        bank: 'Quick test provider',
        country: 'PT',
        currency: 'USD',
        kind: 'bank_account',
        openingBalance: {
          amount: '5',
          recordedAt: new Date(Date.now() - 60 * 86_400_000).toISOString(),
        },
      });
      const omega = ((await old.json()) as { id: string }).id;
      await enter(page, person);
      await save(page, KINDS[0]!, [id]);
      await expect(toastOf(page)).toContainText('Записано');
      await again(page);
      await expectRecordingDismissed(page);
      await roomy(page);
      if (text <= 100) await expectUncovered(top(page));
      await page.keyboard.press('Escape');

      await save(page, KINDS[0]!, [id]);
      await expect(toastOf(page)).toContainText('Записано');
      /* By the keyboard, as above: with large text the toast on its way in covers the line under a pointer. */
      await page.getByTestId('old-balances').focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('balance-of')).toHaveText('Omega');
      await expectRecordingDismissed(page);
      await roomy(page);
      await expectUncovered(page.getByTestId('balance-of'));
      await page.keyboard.press('Escape');

      await whileOffline(async () => {
        await save(page, KINDS[0]!, [omega]);
        await expect(toastOf(page)).toContainText('Сохранено на устройстве');
        await again(page);
        await expectRecordingDismissed(page);
        await roomy(page);
        if (text <= 100) await expectUncovered(top(page));
      });
    });

    test('a refusal stays, whole, and the sheet stands under it', async ({ page, person }) => {
      const id = await account(person, 'Alpha', 'USD');
      await account(person, 'Beta', 'USD');
      await enter(page, person);
      await page.route(/\/accounts\/[^/]+\/balances$/, (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({
              status: 500,
              headers: { 'access-control-allow-origin': '*' },
              json: { code: 'internal', message: '' },
            })
          : route.fallback(),
      );
      await open(page, 'balance');
      await KINDS[0]!.fill(page, [id]);
      await amountOf(page).fill('150');
      await confirmOf(page).click();
      await expect(toastOf(page)).toBeInViewport({ ratio: 1 });
      const under = async () => {
        const said = (await toastOf(page).boundingBox())!;
        const sheet = (await page.locator('[data-slot="quick-action-sheet"]').boundingBox())!;
        return said.y + said.height <= sheet.y;
      };
      await expect.poll(under, { timeout: 1500 }).toBe(true);
      if (text === 100) await expect(confirmOf(page)).toBeInViewport({ ratio: 1 });

      /* Closed and opened for another one, it is there still: it was a failure. */
      await page.keyboard.press('Escape');
      await again(page);
      await expect(toastOf(page)).toBeVisible();
      await expect.poll(under, { timeout: 1500 }).toBe(true);
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 8000 });
      await roomy(page);
    });
  });

test('undone from the keyboard, the person is back where they were', async ({ page, person }) => {
  const ids = [await account(person, 'Alpha', 'USD'), await account(person, 'Beta', 'USD')];
  await enter(page, person);
  await save(page, KINDS[0]!, ids);
  await expect(page.getByTestId('quick-add')).toBeFocused();
  await undoOf(page).focus();
  await page.keyboard.press('Enter');
  await expect(toastOf(page).last()).toContainText('Запись отменена');
  await expect(page.getByTestId('quick-add')).toBeFocused();
});

test('a toast does not leave from under the keyboard, and leaves once it is left', async ({
  page,
  person,
}) => {
  /* It waits for up to 22 s by itself. */
  test.slow();
  const ids = [await account(person, 'Alpha', 'USD'), await account(person, 'Beta', 'USD')];
  await enter(page, person);
  await save(page, KINDS[0]!, ids);
  await undoOf(page).focus();
  /* Longer than the ten seconds it is up for. */
  await page.waitForTimeout(11_000);
  await expect(undoOf(page)).toBeFocused();
  await page.getByTestId('quick-add').focus();
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 11_000 });
});

test('a second tap on «Записать» with no connection does not open an empty sheet', async ({
  page,
  person,
  whileOffline,
}) => {
  test.slow();
  const ids = [await account(person, 'Alpha', 'USD'), await account(person, 'Beta', 'USD')];
  await page.setViewportSize({ width: 390, height: 844 });
  await enter(page, person);
  const apart = await tapsApart(page);
  await whileOffline(async () => {
    const forms = page.locator('[data-testid$="-form"]');
    const plus = await page.getByTestId('quick-add').boundingBox();
    const [x, y] = [plus!.x + plus!.width / 2, plus!.y + plus!.height / 2];
    const on = (selector: string) =>
      page.evaluate(
        ([left, top, wanted]) =>
          Boolean(document.elementFromPoint(left as number, top as number)?.closest(`${wanted}`)),
        [x, y, selector] as const,
      );
    /* The finger is there already: nothing goes to the page between the two taps but this. */
    const tap = async () => {
      await page.mouse.down();
      await page.mouse.up();
    };
    const twice = async () => {
      await open(page, 'balance');
      await KINDS[0]!.fill(page, ids);
      await amountOf(page).fill('150');
      /* The button of the sheet is where the «+» will be. */
      await expect.poll(() => on('[data-slot="quick-action-confirm"]')).toBe(true);
      await page.mouse.move(x, y);
      await tap();
      await page.evaluate(
        ([left, top]) =>
          new Promise<void>((resolve) => {
            const look = () => {
              const under = document.elementFromPoint(left, top);
              if (under?.closest('[data-testid="quick-add"]')) resolve();
              else requestAnimationFrame(look);
            };
            look();
          }),
        [x, y] as const,
      );
      await tap();
      return apart();
    };
    /* Taps further apart open a sheet rightly. */
    let gap = await twice();
    for (let more = 0; more < 19 && gap >= DOUBLE_TAP_MS; more++) {
      await page.keyboard.press('Escape');
      await expect(forms).toHaveCount(0);
      gap = await twice();
    }
    expect(gap).toBeLessThan(DOUBLE_TAP_MS);
    await expect(toastOf(page)).toContainText('Сохранено на устройстве');
    await expect(forms).toHaveCount(0);
    /* Pressed on purpose it opens. */
    await page.waitForTimeout(400);
    await page.mouse.click(x, y);
    await expect(page.locator('[data-testid$="-form"]')).toHaveCount(1);
  });
});
