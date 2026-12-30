import type { Locator, Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { client } from './support/demo-user';
import { asleep, watchFrames } from './support/frames';
import { hiddenOnDevice, onDevice } from './support/privacy';
import { otherPhone } from './support/spends';

/**
 * Hidden amounts in the built PWA (phase 6, spec §3), in Chromium and WebKit:
 * the two moments a component test cannot vouch for, the first frames of a
 * cold start and a second window of the same browser.
 */

/** The opening balance of the fixture's account, as either half of the figure prints it. */
const AMOUNT = '734';

/** Notes any amount whenever it is readable, even for one frame, from the first byte on. */
const watch = (page: Page) =>
  page.addInitScript((amount) => {
    const seen = window as unknown as { amountSeen: boolean };
    seen.amountSeen = false;
    // Ids and addresses are random and may hold the same digits; nobody reads those.
    const spoken = ['aria-label', 'aria-valuetext', 'aria-description', 'title', 'alt', 'value'];
    const look = () => {
      if (seen.amountSeen) return;
      const text = [document.title];
      // One line for each block: a sign that ends one row does not stand before the next.
      const lines = new Map<Element | null, string>();
      const nodes = document.createTreeWalker(document, NodeFilter.SHOW_TEXT);
      while (nodes.nextNode()) {
        const node = nodes.currentNode as Text;
        const block = node.parentElement!.closest('li, button, p, div, label, option, body');
        lines.set(block, (lines.get(block) ?? '') + node.data);
      }
      text.push(...lines.values());
      for (const el of document.querySelectorAll(spoken.map((a) => `[${a}]`).join()))
        text.push(...spoken.map((a) => el.getAttribute(a) ?? ''));
      for (const el of document.querySelectorAll('input, textarea'))
        text.push((el as HTMLInputElement).value);
      // The known one, however it is printed, and any number next to a currency sign.
      // A sign with the mask after it is a hidden amount: the digit before it is a time or a date.
      seen.amountSeen = text.some(
        (t) => t.includes(amount) || /[$€₽]\s?\d|\d\s?[$€₽](?!\s?•)/.test(t),
      );
    };
    new MutationObserver(look).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  }, AMOUNT);
const amountSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { amountSeen: boolean }).amountSeen);

/** Holds what this window sends to the device from now on, until it is let go. */
const holdWrites = (page: Page) =>
  page.evaluate(() => {
    const open = IDBFactory.prototype.open;
    const held: (() => void)[] = [];
    IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) {
      if (name !== 'magermoney-privacy') return open.call(this, name, version);
      const later = {} as Record<'onsuccess' | 'onerror' | 'result' | 'error', unknown>;
      held.push(() => {
        const request = open.call(this, name, version);
        request.onsuccess = (event) => {
          later.result = request.result;
          (later.onsuccess as (event: Event) => void)(event);
        };
        request.onerror = (event) => {
          later.error = request.error;
          (later.onerror as (event: Event) => void)(event);
        };
      });
      return later as unknown as IDBOpenDBRequest;
    };
    (window as unknown as { letGo: () => number }).letGo = () => {
      IDBFactory.prototype.open = open;
      return held.splice(0).map((write) => write()).length;
    };
  });
const letGo = (page: Page) =>
  page.evaluate(() => (window as unknown as { letGo: () => number }).letGo());

/** Two months before now: a total from the sheet, then a close, so there is a change and its reasons. */
async function closeMonths(userId: string, accountId: string, last = '734.29') {
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const now = new Date();
  const first = (back: number) =>
    new Date(Date.UTC(now.getFullYear(), now.getMonth() - back, 1)).toISOString().slice(0, 10);
  const months = [2, 1].map((back) => ({ back, id: crypto.randomUUID() }));
  const insert = async (table: string, rows: Record<string, unknown>[]) => {
    const { error } = await admin.from(table).insert(rows);
    if (error) throw new Error(`Could not seed ${table}`);
  };
  await insert(
    'snapshots',
    months.map(({ back, id }) => ({
      id,
      user_id: userId,
      month: first(back),
      kind: 'closed',
      taken_on: first(back - 1),
      planned_outgo_usd: '120',
      comment: `Осталось $ ${AMOUNT}`,
    })),
  );
  await insert(
    'snapshot_balances',
    months.map(({ back, id }) => ({
      snapshot_id: id,
      user_id: userId,
      account_id: accountId,
      amount: back === 1 ? last : '512.4',
      currency: 'USD',
    })),
  );
  await insert(
    'snapshot_rates',
    months.flatMap(({ id }) =>
      [
        ['EUR', '1.1'],
        ['RUB', '0.01'],
      ].map(([base, value]) => ({ snapshot_id: id, user_id: userId, base, value_in_usd: value })),
    ),
  );
  return { month: first(1).slice(0, 7), id: months[1]!.id };
}

/** A second account and money moved to it, with the amount in the note as well. */
async function moveMoney(
  api: (method: string, path: string, body?: unknown) => Promise<Response>,
  fromAccountId: string,
) {
  const { id: toAccountId } = await (
    await api('POST', '/accounts', {
      name: 'Second pocket',
      bank: 'PWA test provider',
      country: 'PT',
      currency: 'USD',
      kind: 'cash',
      note: `Держать ${AMOUNT}`,
      openingBalance: { amount: '1' },
    })
  ).json();
  const moved = await api('POST', '/transfers', {
    fromAccountId,
    toAccountId,
    amountSent: '7.34',
    note: `Было ${AMOUNT}`,
  });
  return { toAccountId: toAccountId as string, id: (await moved.json()).id as string };
}

/** One of each thing the Plan is made of, every one of them with the amount in it. */
async function makePlan(person: Person) {
  const add = async (path: string, body: object) =>
    ((await (await person.api('POST', path, body)).json()) as { id: string }).id;
  const since = { currency: 'USD', activeFrom: '2026-01-01' };
  const source = await add('/income-sources', {
    ...since,
    name: 'Hidden source',
    grossAmount: '734.29',
    payDays: [10],
  });
  await add('/inflows', {
    incomeSourceId: source,
    amount: '734.29',
    currency: 'USD',
    receivedOn: '2026-01-10',
    note: `Пришло ${AMOUNT}`,
  });
  const expense = await add('/expenses', {
    ...since,
    name: 'Hidden expense',
    categoryName: 'Hidden category',
    amount: '734.29',
    period: 'monthly',
    isEssential: true,
  });
  const budget = await add('/budgets', { ...since, name: 'Hidden budget', monthlyLimit: '734.29' });
  return { source, expense, budget };
}

/** A goal the account pays for, and a thing that was bought for more than it is worth. */
async function makeSavings(person: Person, accountId: string) {
  const add = async (path: string, body: object) =>
    ((await (await person.api('POST', path, body)).json()) as { id: string }).id;
  const goal = await add('/goals', {
    name: 'Hidden goal',
    targetAmount: '1734.5',
    currency: 'USD',
    targetDate: '2030-05-01',
  });
  await person.api('PATCH', `/accounts/${accountId}`, { goalId: goal });
  const asset = await add('/assets', {
    name: 'Hidden asset',
    currency: 'USD',
    countsInTotal: true,
    acquiredOn: '2024-03-02',
    purchasePrice: '2734.5',
  });
  await add(`/assets/${asset}/valuations`, { value: '734.29', valuedOn: '2026-01-10' });
  return { goal, asset };
}

interface Screen {
  path: string;
  /** Where the amount is. */
  holds: Locator;
  relief?: boolean;
  /** A sum inside a line of text is only the mask; a figure of its own says it in words too. */
  plain?: boolean;
  /** The attribute of its button that says it, where no text does. */
  said?: string;
}

/** Opens each screen cold, first with the amounts shown and then hidden, and watches every frame of it. */
async function walk(page: Page, person: Person, screens: Screen[]) {
  const stage = page.locator('[data-slot="relief-stage"]');
  await watch(page);
  await page.goto('/sign-in');
  await person.openSession(page);

  // The watcher does see the amounts of each screen while they are shown, or the rest proves nothing.
  for (const { path, holds, relief } of screens) {
    await page.goto(path);
    await expect(holds).toBeVisible();
    if (relief) await expect(stage).not.toHaveAttribute('data-masked');
    await expect.poll(() => amountSeen(page), path).toBe(true);
  }

  await hideInSettings(page);

  for (const { path, holds, relief, plain, said } of screens) {
    await page.goto(path);
    if (said) await expect(holds.getByRole('button').first()).toHaveAttribute(said, /Сумма скрыта/);
    else await expect(holds).toContainText('••••');
    if (!plain && !said) await expect(holds).toContainText('Сумма скрыта');
    if (relief) {
      await expect(stage).toHaveAttribute('data-masked', 'true');
      await expect(stage.locator('input')).toHaveCount(0);
    }
    if (path === '/')
      await expect(page.getByTestId('home-hide-amounts')).toHaveAttribute('aria-pressed', 'true');
    // Until the scene has taken over from the drawing, or it was not going to.
    await page.waitForLoadState('networkidle');
    expect(await amountSeen(page), path).toBe(false);
  }
}

async function hideInSettings(page: Page) {
  await page.goto('/settings');
  const setting = page.getByTestId('settings-hide-amounts');
  await setting.focus();
  await page.keyboard.press('Space');
  await expect(setting).toBeChecked();
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);
}

test('a cold start never shows an amount that was hidden before it', async ({ page, person }) => {
  const account = await person.createAccount('Hidden amounts account');
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const { month } = await closeMonths(person.id, account.id);
  const transfer = await moveMoney(person.api, account.id);
  await walk(page, person, [
    { path: '/accounts', holds: page.getByRole('link', { name: account.name }) },
    { path: '/', holds: page.getByTestId('capital-total') },
    { path: `/accounts/${account.id}`, holds: page.getByTestId('account-card'), relief: true },
    { path: `/results/${month}`, holds: page.getByTestId('month-change'), relief: true },
    { path: '/transfers', holds: page.getByTestId(`transfer-${transfer.id}`) },
    { path: `/accounts/${transfer.toAccountId}/edit`, holds: page.getByTestId('account-form') },
    { path: '/settings/rates', holds: page.getByTestId('rate-row-EUR'), said: 'aria-label' },
  ]);
});

test('a cold start of the Plan and its forms never shows a hidden amount', async ({
  page,
  person,
  environment,
}) => {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const { source, expense, budget } = await makePlan(person);
  const account = await person.createAccount('Hidden spends account');
  const phone = otherPhone(person, environment.api, account.id);
  const spend = await phone.spend('734.29', { budgetId: budget, note: `Было ${AMOUNT}` });
  await phone.spend('734.29', { way: 'counted' });
  await walk(page, person, [
    { path: '/plan', holds: page.getByTestId('income-net') },
    { path: '/plan?tab=expenses', holds: page.getByTestId('expenses-planned') },
    { path: '/plan?tab=budgets', holds: page.getByTestId('budgets-left') },
    { path: `/plan/income/${source}`, holds: page.getByTestId('source-net-monthly'), plain: true },
    { path: `/plan/income/${source}/edit`, holds: page.getByTestId('source-form') },
    { path: `/plan/expenses/${expense}/edit`, holds: page.getByTestId('expense-form') },
    { path: `/plan/budgets/${budget}/edit`, holds: page.getByTestId('budget-form') },
    { path: `/plan/budgets/${budget}`, holds: page.getByTestId('budget-page') },
    { path: '/plan/budgets/none', holds: page.getByTestId('loose-spends') },
    { path: `/plan/spends/${spend.id}/edit`, holds: page.getByTestId('spend-form'), plain: true },
  ]);
});

test('a cold start of goals, assets and closed months never shows a hidden amount', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Hidden savings account');
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const { id } = await closeMonths(person.id, account.id);
  const { goal, asset } = await makeSavings(person, account.id);
  await walk(page, person, [
    { path: '/goals', holds: page.getByTestId(`goal-card-${goal}`) },
    { path: `/goals/${goal}`, holds: page.getByTestId('goal-summary') },
    { path: `/goals/${goal}/edit`, holds: page.getByTestId('goal-form') },
    { path: '/goals?tab=assets', holds: page.getByTestId(`asset-row-${asset}`) },
    { path: `/assets/${asset}`, holds: page.getByTestId('asset-price') },
    { path: `/assets/${asset}/edit`, holds: page.getByTestId('asset-form') },
    { path: '/goals?tab=results', holds: page.getByTestId('results-segment'), relief: true },
    { path: `/close?retake=${id}`, holds: page.getByTestId(`close-account-${account.id}`) },
    { path: `/close?retake=${id}&step=result`, holds: page.getByTestId('close-now') },
  ]);
});

test('another language and going back keep the mask, and a retake waits until the amounts are shown', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Retake account');
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const { id, month } = await closeMonths(person.id, account.id);
  const comment = async () =>
    (
      (await (await person.api('GET', '/snapshots')).json()) as { id: string; comment: string }[]
    ).find((s) => s.id === id)!.comment;
  const kept = await comment();
  await page.goto('/sign-in');
  await person.openSession(page);
  await hideInSettings(page);
  await page.getByRole('combobox', { name: 'Язык' }).click();
  // A page load right after the choice would cut its saving short, and open in Russian.
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && new URL(r.url()).pathname === '/me' && r.ok(),
  );
  await page.getByRole('option', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await saved;

  await page.goto('/goals?tab=results');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  const results = page.getByTestId('results-segment');
  const masked = async (holds: Locator) => {
    await expect(holds).toContainText('••••');
    expect(await page.locator('body').textContent()).not.toContain(AMOUNT);
  };
  await masked(results);
  await expect(page.getByTestId('results-bar')).toHaveCount(0);
  await page.getByTestId('results-month').first().click();
  await expect(page).toHaveURL(new RegExp(`/results/${month}$`));
  await masked(page.getByTestId('month-change'));
  await page.goBack();
  await masked(results);
  await page.goForward();
  await masked(page.getByTestId('month-change'));

  await page.getByTestId('month-retake').click();
  await page.getByTestId('close-next').click();
  await masked(page.getByTestId('close-now'));
  await expect(page.getByTestId('close-comment')).toHaveCount(0);
  const comments = page.getByRole('button', { name: 'Why are you retaking it?' });
  await comments.click();
  await page.getByTestId('reveal-amounts').getByRole('button').first().click();
  await expect(comments).toBeFocused();
  await page.goBack();
  await masked(page.getByTestId(`close-account-${account.id}`));
  await page.goForward();

  const writes: string[] = [];
  page.on('request', (request) => {
    if (!['GET', 'OPTIONS', 'HEAD'].includes(request.method())) writes.push(request.url());
  });
  const submit = page.getByTestId('close-submit');
  const question = page.getByTestId('reveal-amounts');
  await submit.click();
  await question.getByRole('button').first().click();
  await expect(question).toBeHidden();
  await masked(page.getByTestId('close-now'));
  await submit.click();
  await question.getByRole('button').last().click();
  await expect(question).toBeHidden();
  await expect(page.getByTestId('close-now')).toContainText(AMOUNT);
  await expect(page.getByTestId('close-comment')).toHaveValue(kept);
  // The answer only shows the amounts: what was asked for has to be pressed again.
  expect(writes).toEqual([]);
  await page.getByTestId('close-comment').fill('Second look');
  await submit.click();
  await expect(page).toHaveURL(new RegExp(`/results/${month}$`));
  expect(writes).toHaveLength(1);
  expect(await comment()).toBe('Second look');
});

/** A lit scene, watched from before the first script of the page. */
async function scene(page: Page, lit = '[data-slot="relief-stage"][data-state="scene"]') {
  await watchFrames(page);
  const stage = page.locator(lit);
  /** What stands on the screen once the scene sleeps. */
  const picture = async () => {
    await expect(stage).toBeVisible({ timeout: 15_000 });
    expect(await asleep(page)).toBeGreaterThan(0);
    return (await stage.screenshot({ animations: 'disabled' })).toString('base64');
  };
  return { stage, picture };
}

test('the vessel of hidden amounts is one still picture, whatever they are and however it was reached', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Scene account');
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  await closeMonths(person.id, account.id);
  // No pay day: one gone by without its inflow would leave the plan without a fact.
  await person.api('POST', '/budgets', {
    name: 'Hidden budget',
    currency: 'USD',
    activeFrom: '2026-01-01',
    monthlyLimit: '734.29',
  });
  const glass = '.vessel-glass[data-lit]';
  const { picture } = await scene(page, glass);
  const state = page.getByTestId('dash-vessel');
  const same = async (what: string, wanted: string) =>
    expect((await picture()) === wanted, what).toBe(true);

  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  const rich = await picture();
  const eye = page.getByTestId('home-hide-amounts');
  await eye.click();
  await expect(state).toHaveAttribute('data-state', 'hidden');
  const hidden = await picture();
  expect(hidden === rich).toBe(false);
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);
  // Out of sight the scene is put to sleep, and it is woken on the way back.
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect(page.locator(glass)).not.toBeInViewport();
  await page.evaluate(() => scrollTo(0, 0));
  await same('after a look further down', hidden);

  await page.reload();
  await same('after a cold start', hidden);
  await person.api('POST', `/accounts/${account.id}/balances`, { amount: '3' });
  await page.reload();
  await same('with next to nothing left', hidden);

  await eye.click();
  await expect(state).not.toHaveAttribute('data-state', 'hidden');
  expect((await picture()) === hidden).toBe(false);
});

test('the scene of a closed month keeps nothing of the amounts it is given while they are hidden', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Month scene account');
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const { id, month } = await closeMonths(person.id, account.id);
  const { stage, picture } = await scene(page);
  const lose = async () => {
    const { error } = await client('E2E_SUPABASE_SERVICE_ROLE_KEY')
      .from('snapshot_balances')
      .update({ amount: '9' })
      .eq('snapshot_id', id)
      .eq('user_id', person.id);
    if (error) throw new Error('Could not change the month');
    // An answer younger than a minute is not asked for again, and the page would keep the old amount.
    await page.evaluate(() => localStorage.setItem('later', '120000'));
  };
  await page.addInitScript(() => {
    const now = Date.now;
    Date.now = () => now() + Number(localStorage.getItem('later'));
  });

  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/results/${month}`);
  const shown = await picture();
  await hideInSettings(page);
  await page.goto(`/results/${month}`);
  await expect(stage).toHaveAttribute('data-masked', 'true');
  const gained = await picture();
  expect(gained === shown).toBe(false);
  await lose();
  await page.reload();
  await expect(stage).toHaveAttribute('data-masked', 'true');
  expect((await picture()) === gained).toBe(true);

  // The new amount had reached the page: shown again, the month is another picture.
  await page.goto('/settings');
  await page.getByTestId('settings-hide-amounts').click();
  await expect.poll(() => hiddenOnDevice(page)).toBe(false);
  await page.goto(`/results/${month}`);
  await expect(stage).not.toHaveAttribute('data-masked');
  await expect(page.getByTestId('month-now')).toContainText('9,00');
  expect((await picture()) === shown).toBe(false);
});

for (const kind of ['a plan without a fact', 'a plan and its fact', 'money taken from savings'])
  test(`pressing the eye moves nothing on Home, ${kind}`, async ({ page, person }) => {
    const account = await person.createAccount('Still account');
    await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
    const taken = kind === 'money taken from savings';
    const noFact = kind !== 'a plan and its fact';
    await closeMonths(person.id, account.id, taken ? '900' : undefined);
    if (noFact) await makePlan(person);
    // No pay day: one gone by without its inflow would leave the plan without a fact.
    else
      await person.api('POST', '/budgets', {
        name: 'Still budget',
        currency: 'USD',
        activeFrom: '2026-01-01',
        monthlyLimit: '734.29',
      });
    await page.goto('/sign-in');
    await person.openSession(page);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      const eye = page.getByTestId('home-hide-amounts');
      await expect(eye).toHaveAttribute('aria-pressed', 'false');
      await expect(page.getByTestId('dash-saved-amount')).toBeVisible();
      await expect(page.getByTestId('dash-vessel')).toHaveAttribute(
        'data-state',
        noFact ? 'plan' : /^(?!plan$)/,
      );
      await expect(page.getByTestId('dash-taken')).toHaveCount(taken ? 1 : 0);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForLoadState('networkidle');
      const box = (await eye.boundingBox())!;
      expect([box.width, box.height]).toEqual([44, 44]);
      const places = () =>
        page
          /* The names beside the glass stand where their levels are, and hidden there is one level for all. */
          .locator(
            'main [data-testid]:not([data-amount] *):not([data-testid="vessel"] *, [data-testid="dash-taken"])',
          )
          .evaluateAll((all) =>
            all.map((el) => [
              (el as HTMLElement).dataset.testid,
              Math.round(el.getBoundingClientRect().top + scrollY),
            ]),
          );
      /*
       * The blocks come in from 8px below, and on a slow machine that begins after the network
       * has gone quiet: measured on the way, they are lower than after the press.
       */
      await page.waitForFunction(() =>
        [...document.querySelectorAll('main :has([data-testid])')].every((el) => {
          const { opacity, transform } = getComputedStyle(el);
          return opacity === '1' && new DOMMatrix(transform).isIdentity;
        }),
      );
      const shown = await places();
      expect(shown.length).toBeGreaterThan(10);
      await eye.click();
      await expect(page.getByTestId('capital-total')).toContainText('Сумма скрыта');
      expect(await places(), String(width)).toEqual(shown);
      expect(await eye.boundingBox()).toEqual(box);
      await eye.click();
      await expect(eye).toHaveAttribute('aria-pressed', 'false');
    }
  });

test('hiding in one window hides the other, whose reveal and draft are its own', async ({
  page,
  person,
  otherTab,
}) => {
  const account = await person.createAccount('Two windows account');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  const eye = page.getByTestId('home-hide-amounts');
  await expect(eye).toHaveAttribute('aria-pressed', 'false');

  const other = await otherTab(`/accounts/${account.id}`);
  const card = other.getByTestId('account-card');
  await expect(card).toContainText(AMOUNT);

  // From the keyboard, and the other window follows without being touched.
  await eye.focus();
  await page.keyboard.press('Enter');
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect(card).toContainText('Сумма скрыта');
  await expect(card).not.toContainText(AMOUNT);

  // Typing is what the other window asks for, and only there.
  await other.getByTestId('account-record').click();
  const field = other.locator('[data-slot="quick-action-amount"] [data-slot="hidden-field"]');
  const amount = other.locator('[data-slot="quick-action-amount"] input');
  await expect(field).toBeVisible();
  await expect(amount).toHaveCount(0);
  await expect(other.getByTestId('balance-note').locator('input')).toHaveCount(0);
  const reveal = other.getByTestId('reveal-amounts').getByRole('button', { name: 'Показать' });
  await field.click();
  await reveal.click();
  await expect(amount).toBeFocused();
  await amount.fill('55');
  await expect(eye).toHaveAttribute('aria-pressed', 'true');

  // Hiding again takes the reveal back, and the draft waits off the page.
  await eye.click();
  await expect(eye).toHaveAttribute('aria-pressed', 'false');
  await eye.click();
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect(field).toBeVisible();
  await expect(amount).toHaveCount(0);

  await field.click();
  await reveal.click();
  await expect(amount).toHaveValue('55');
});

test('the last choice of two windows rules the next start, whichever is written last', async ({
  page,
  person,
  otherTab,
}) => {
  await person.createAccount('Last choice account');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  const eyeOf = (one: Page) => one.getByTestId('home-hide-amounts');
  const pressed = (one: Page, value: boolean) =>
    expect(eyeOf(one)).toHaveAttribute('aria-pressed', String(value));
  const other = await otherTab('/');
  await pressed(page, false);
  await pressed(other, false);

  // Hidden everywhere, then shown again here: the other window stays hidden.
  await eyeOf(page).click();
  await pressed(other, true);
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);
  await eyeOf(page).click();
  await pressed(page, false);

  // Shown there, but the device is slow. Hidden here before that is written.
  await holdWrites(other);
  await eyeOf(other).click();
  await eyeOf(page).click();
  await pressed(page, true);
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);
  expect(await letGo(other)).toBe(1);
  await expect.poll(() => hiddenOnDevice(other)).toBe(true);
  await pressed(other, true);
  const hiddenStart = await otherTab('/');
  await pressed(hiddenStart, true);
  await expect(hiddenStart.getByText(AMOUNT)).toHaveCount(0);

  // The other way round: hidden here with a slow device, and shown there after it.
  await eyeOf(page).click();
  await pressed(page, false);
  await holdWrites(page);
  await eyeOf(page).click();
  await pressed(page, true);
  await eyeOf(other).click();
  await pressed(other, false);
  expect(await letGo(page)).toBe(1);
  await expect.poll(async () => (await onDevice(page)).hides).toBe(3);
  await pressed(other, false);
  await pressed(await otherTab('/'), false);
});

test('a transfer open in another window hides with its note, and comes back where it was left', async ({
  page,
  person,
  otherTab,
}) => {
  const account = await person.createAccount('Moving account');
  const { id } = await moveMoney(person.api, account.id);
  const sent = async () => (await (await person.api('GET', '/transfers')).json()).length;
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  const eye = page.getByTestId('home-hide-amounts');
  await expect(eye).toHaveAttribute('aria-pressed', 'false');

  const other = await otherTab('/transfers');
  await other.getByTestId(`transfer-${id}`).press('Enter');
  const form = other.getByTestId('transfer-form');
  const note = form.locator('[data-slot="note-row"] input');
  await note.fill(`Стало ${AMOUNT}`);
  await expect(note).toBeFocused();

  await eye.focus();
  await page.keyboard.press('Enter');
  await expect(form.locator('[data-slot="hidden-field"]')).toHaveCount(3);
  // The sheet, the list under it, and what a person would copy from either.
  const readable = () =>
    other.evaluate(() => {
      getSelection()!.selectAllChildren(document.body);
      const copied = getSelection()!.toString();
      getSelection()!.removeAllRanges();
      const typed = [...document.querySelectorAll('input, textarea')].map(
        (el) => (el as HTMLInputElement).value,
      );
      return [copied, document.body.textContent, ...typed].join(' ');
    });
  expect(await readable()).not.toMatch(/734|7[.,]34/);
  await expect(note).toHaveCount(0);
  const stand = form.locator('[data-slot="note-row"] [data-slot="hidden-field"]');
  await expect(stand).toBeFocused();

  // Deleting and saving ask first; keeping amounts hidden changes nothing.
  const prompt = other.getByTestId('reveal-amounts');
  for (const button of [
    form.getByTestId('transfer-delete'),
    form.locator('[data-slot="quick-action-confirm"]'),
  ]) {
    await button.press('Enter');
    await prompt.getByRole('button', { name: 'Оставить скрытыми' }).press('Enter');
    await expect(prompt).toHaveCount(0);
    await expect(button).toBeFocused();
  }
  expect(await sent()).toBe(1);

  await stand.press('Enter');
  await prompt.getByRole('button', { name: 'Показать' }).press('Enter');
  await expect(note).toBeFocused();
  await expect(note).toHaveValue(`Стало ${AMOUNT}`);
  await form.getByTestId('transfer-delete').press('Enter');
  await other.getByTestId('transfer-delete-confirm').press('Enter');
  await expect(form).toHaveCount(0);
  await expect.poll(sent).toBe(0);
});

test('an Enter held on «show» saves and deletes nothing, and a refusal over amounts goes with them', async ({
  page,
  person,
  otherTab,
}) => {
  const account = await person.createAccount('Held key account');
  const { id } = await moveMoney(person.api, account.id);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  const eye = page.getByTestId('home-hide-amounts');
  await expect(eye).toHaveAttribute('aria-pressed', 'false');

  const other = await otherTab('/transfers');
  const writes: string[] = [];
  other.on('request', (request) => {
    if (/\/transfers\//.test(request.url()) && !['GET', 'OPTIONS'].includes(request.method()))
      writes.push(request.method());
  });
  await other.getByTestId(`transfer-${id}`).press('Enter');
  const form = other.getByTestId('transfer-form');
  const amount = form.locator('[data-slot="quick-action-amount"] input');
  const save = form.locator('[data-slot="quick-action-confirm"]');
  const prompt = other.getByTestId('reveal-amounts');

  for (const button of [form.getByTestId('transfer-delete'), save]) {
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    // The other window hears of it twice: at once, and when it is on the device.
    await expect.poll(() => hiddenOnDevice(page)).toBe(true);
    await expect(amount).toHaveCount(0);
    await button.press('Enter');
    await expect(prompt.getByRole('button', { name: 'Оставить скрытыми' })).toBeFocused();
    await prompt.getByRole('button', { name: 'Показать' }).focus();
    // The second and later ones are the keyboard's own repeats.
    for (let i = 0; i < 25; i++) {
      await other.keyboard.down('Enter');
      await other.waitForTimeout(40);
    }
    await other.keyboard.up('Enter');
    await expect(prompt).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(amount).toBeVisible();
    expect(writes).toEqual([]);
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
  }

  await amount.fill('99999999');
  await save.press('Enter');
  const toast = other.locator('[data-sonner-toast]');
  await expect(toast).toContainText('не хватает');
  await eye.click();
  await expect(toast).toContainText('Не принято из-за суммы');
  expect(await other.evaluate(() => document.documentElement.outerHTML)).not.toContain(
    'не хватает',
  );
});

test('the focus stays on something live when the button that asked is off', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Empty amount account');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await page.getByTestId('home-hide-amounts').click();
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);
  await page.goto(`/accounts/${account.id}`);
  await page.getByTestId('account-record').click();
  await page.locator('[data-slot="quick-action-confirm"]').press('Enter');
  await page.getByTestId('reveal-amounts').getByRole('button', { name: 'Показать' }).press('Enter');
  await expect(page.locator('[data-slot="quick-action-amount"] input')).toBeFocused();
});

test('an account that kept a whole card number is renamed offline and shortened', async ({
  page,
  person,
  whileOffline,
}) => {
  const account = await person.createAccount('Old card account');
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  // From before the contract refused it. The number is the published test one.
  const { error } = await admin
    .from('accounts')
    .update({ kind: 'card', card_type: 'debit', card_network: 'Visa 4111 1111 1111 1111' })
    .eq('id', account.id)
    .eq('user_id', person.id);
  if (error) throw new Error('Could not seed the card');
  const saved = async () => {
    const all = await (await person.api('GET', '/accounts')).json();
    return all.find((a: { id: string }) => a.id === account.id);
  };
  const whole = () =>
    page.evaluate(() =>
      [
        document.body.innerHTML,
        ...[...document.querySelectorAll('input')].map((input) => input.value),
      ].some((text) => text.replace(/\s/g, '').includes('411111111111')),
    );
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${account.id}`);
  await expect(page.getByTestId('account-card')).toContainText('Visa •• 1111');
  expect(await whole()).toBe(false);

  await page.goto(`/accounts/${account.id}/edit`);
  const network = page.getByTestId('form-card-network').locator('input');
  await expect(network).toHaveValue('Visa •• 1111');
  await whileOffline(async () => {
    await page.getByTestId('form-name').locator('input').fill('Renamed card');
    await page.getByTestId('form-submit').click();
    await expect(page.getByTestId('account-form')).toHaveCount(0);
  });
  await expect.poll(async () => (await saved()).name, { timeout: 15_000 }).toBe('Renamed card');
  await expect(page.getByTestId('unsaved-notice')).toHaveCount(0);

  await page.goto(`/accounts/${account.id}/edit`);
  await expect(network).toHaveValue('Visa •• 1111');
  await network.focus();
  await page.keyboard.press('End');
  for (let i = 0; i < 8; i++) await page.keyboard.press('Backspace');
  await expect(network).toHaveValue('Visa');

  // A number from the keyboard stays whole in its field, where it cannot be saved, until it is erased.
  await page.keyboard.type(' 4111 1111 1111 1111');
  await expect(network).toHaveValue('Visa 4111 1111 1111 1111');
  await expect(network).toHaveAttribute('aria-invalid', 'true');
  await page.getByTestId('form-submit').click();
  await expect(network).toBeFocused();
  expect((await saved()).cardNetwork).toContain('1111 1111');
  await page.keyboard.press('End');
  for (let i = 0; i < 20; i++) await page.keyboard.press('Backspace');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByTestId('form-submit').click();
  await expect.poll(async () => (await saved()).cardNetwork).toBe('Visa');
});

test('a deletion that amounts were hidden under gives the focus back to its button', async ({
  page,
  person,
  otherTab,
}) => {
  const made = await person.api('POST', '/goals', {
    name: 'Trip',
    targetAmount: '1000',
    currency: 'USD',
  });
  const goal = (await made.json()) as { id: string };
  await page.goto('/sign-in');
  await person.openSession(page);
  const remove = page.getByTestId('goal-delete');
  const confirm = page.getByTestId('goal-delete-confirm');
  const question = page.getByTestId('reveal-amounts');
  const other = await otherTab('/');
  const eye = other.getByTestId('home-hide-amounts');

  for (const answer of ['Оставить скрытыми', 'Показать']) {
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
    // Shown again elsewhere, a tab stays hidden: each round starts from a new page.
    await page.goto(`/goals/${goal.id}`);
    await expect(remove).toBeVisible();
    await expect(page.locator('main')).not.toContainText('••••');
    await remove.click();
    await expect(confirm).toBeVisible();
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('main')).toContainText('••••');
    await confirm.click();
    await question.getByRole('button', { name: answer, exact: true }).click();
    await expect(question).toBeHidden();
    await expect(remove).toBeFocused();
    await eye.click();
  }
  // Neither answer deleted it: the call fails the test when there is no such goal.
  await person.api('GET', `/goals/${goal.id}`);
});

/** Leaves the tab and comes back to it, the way switching to another app does. */
const awayAndBack = (page: Page) =>
  page.evaluate(async () => {
    const turn = (state: string) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    turn('hidden');
    await new Promise((resolve) => setTimeout(resolve, 100));
    turn('visible');
    window.dispatchEvent(new Event('focus'));
  });

test('with a lapsed token and no network, a person who hid nothing keeps the amounts and records a balance', async ({
  page,
  person,
  whileOffline,
}) => {
  const account = await person.createAccount('Offline account');
  const balances = `/accounts/${account.id}/balances`;
  const rows = async () => (await (await person.api('GET', balances)).json()).length;
  const before = await rows();
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${account.id}`);
  const card = page.getByTestId('account-card');
  await expect(card).toContainText(AMOUNT);
  await page.evaluate(() => {
    const seen = window as unknown as { maskSeen: boolean };
    seen.maskSeen = false;
    new MutationObserver(() => {
      seen.maskSeen ||= document.body.textContent!.includes('••••');
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });

  await whileOffline(async () => {
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => /^sb-.*-auth-token$/.test(name))!;
      const session = JSON.parse(localStorage.getItem(key)!);
      const [head, body, signature] = session.access_token.split('.');
      const claims = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/')));
      const exp = Math.floor(Date.now() / 1000) - 60;
      const lapsed = btoa(JSON.stringify({ ...claims, exp }))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      session.access_token = [head, lapsed, signature].join('.');
      session.expires_at = exp;
      localStorage.setItem(key, JSON.stringify(session));
    });
    await awayAndBack(page);
    // Longer than any read of the session or the setting may take.
    await page.waitForTimeout(4500);
    await expect(card).toContainText(AMOUNT);

    await page.getByTestId('account-record').click();
    const amount = page.locator('[data-slot="quick-action-amount"] input');
    const note = page.getByTestId('balance-note').locator('input');
    await amount.fill('17');
    await note.fill('в дороге');
    for (const input of [amount, note]) {
      await input.focus();
      await input.evaluate((el: HTMLInputElement) => el.setSelectionRange(1, 1));
      await awayAndBack(page);
      await page.waitForTimeout(300);
      await expect(input).toBeFocused();
      expect(await input.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(1);
    }
    await page.locator('[data-slot="quick-action-confirm"]').click();
    await expect(page.getByTestId('balance-form')).toBeHidden();
    await expect(card).toContainText('17');
    expect(await page.evaluate(() => (window as unknown as { maskSeen: boolean }).maskSeen)).toBe(
      false,
    );
    expect(await rows()).toBe(before);
  });
  await expect.poll(rows, { timeout: 15_000 }).toBe(before + 1);
});

test('the question to show amounts fits a small phone with text twice as large', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Large text account');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await page.getByTestId('home-hide-amounts').click();
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);
  await page.goto(`/accounts/${account.id}`);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await page.getByTestId('account-record').click();
  await page.locator('[data-slot="quick-action-amount"] [data-slot="hidden-field"]').click();
  const dialog = page.getByTestId('reveal-amounts');
  await expect(dialog).toBeVisible();
  await expect
    .poll(async () => {
      const box = (await dialog.boundingBox())!;
      return [box.x, box.y, 320 - box.x - box.width, 568 - box.y - box.height].every((g) => g >= 8);
    })
    .toBe(true);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  // Each part can be scrolled to in full, and nothing in it is cut off at the side.
  const parts = [
    dialog.getByRole('heading'),
    dialog.getByRole('button', { name: 'Оставить скрытыми' }),
    dialog.getByRole('button', { name: 'Показать' }),
  ];
  for (const part of parts) {
    await part.scrollIntoViewIfNeeded();
    await expect(part).toBeInViewport({ ratio: 1 });
    expect(await part.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await parts[2]!.click();
  await expect(page.locator('[data-slot="quick-action-amount"] input')).toBeFocused();
});
