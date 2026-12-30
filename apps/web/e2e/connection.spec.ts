import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { deviceLock } from './support/device-lock';

/** TASK-134: the line on the connection, on the built PWA. */
test.use({ locale: 'ru-RU' });

const mark = (page: Page) => page.getByTestId('connection');
const TIME = String.raw`\d\d:\d\d`;
const LOST = new RegExp(`^Нет связи\\. Данные на ${TIME}$`);
/** Longer than the pause before the mark shows, and than the one before it goes. */
const SOON = { timeout: 8000 };

async function open(page: Page, person: Person, path: string) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(path);
  await expect(mark(page)).toBeAttached();
}
/** Moves inside the open app: WebKit in Playwright cannot load an address without a network. */
const go = (page: Page, path: string) =>
  page.evaluate(async (to) => {
    const root = document.querySelector('#app') as unknown as {
      __vue_app__: {
        config: { globalProperties: { $router: { push(to: string): Promise<void> } } };
      };
    };
    await root.__vue_app__.config.globalProperties.$router.push(to);
  }, path);
const PRIVATE = [
  '/',
  '/accounts',
  '/accounts/new',
  '/transfers',
  '/plan',
  '/plan?tab=expenses',
  '/plan?tab=budgets',
  '/goals',
  '/goals?tab=results',
  '/close',
  '/settings',
  '/settings/rates',
  '/settings/currencies',
  '/settings/lock',
];
const operations = (page: Page) => page.getByTestId('account-journal-error');

test('every private screen says there is no network, and nothing moves for it', async ({
  page,
  person,
  whileOffline,
}) => {
  test.setTimeout(60_000);
  const account = await person.createAccount('Открытый');
  await open(page, person, '/');
  // Each screen is a file of its own: seen once, as by a person who uses the app.
  for (const path of PRIVATE) await go(page, path);
  await go(page, `/accounts/${account.id}`);
  const card = page.getByTestId('account-card');
  await expect(card).toBeVisible();
  await expect(page.getByText('Вручную').first()).toBeVisible();
  const before = await card.boundingBox();
  await expect(mark(page)).toHaveText('');

  await whileOffline(async () => {
    await expect(mark(page)).toHaveText(LOST, SOON);
    expect(await card.boundingBox()).toEqual(before);
    for (const path of PRIVATE) {
      await go(page, path);
      await expect(mark(page), path).toHaveText(/^Нет связи\./);
      await expect(mark(page), path).toBeInViewport();
    }
  });
  await expect(mark(page)).toHaveText('', SOON);
});

test('an account never opened before says why it is empty, and fills in once the network is back', async ({
  page,
  person,
  whileOffline,
}) => {
  const seen = await person.createAccount('Открывали');
  const fresh = await person.createAccount('Не открывали');
  await open(page, person, `/accounts/${seen.id}`);
  await expect(page.getByText('Вручную').first()).toBeVisible();
  await go(page, '/accounts');
  await expect(page.getByRole('link', { name: fresh.name })).toBeVisible();

  await whileOffline(async () => {
    await expect(mark(page)).toHaveText(LOST, SOON);
    await go(page, `/accounts/${fresh.id}`);
    await expect(operations(page)).toContainText('Нет связи с сервером', SOON);
    await expect(page.getByTestId('account-journal-retry')).toHaveText('Повторить');
    // What the device kept of the one seen before is all there.
    await go(page, `/accounts/${seen.id}`);
    await expect(page.getByText('Вручную').first()).toBeVisible();
    await expect(operations(page)).toHaveCount(0);
    await go(page, `/accounts/${fresh.id}`);
    await expect(operations(page)).toBeVisible(SOON);
  });
  await expect(page.getByText('Вручную').first()).toBeVisible(SOON);
  await expect(operations(page)).toHaveCount(0);
  await expect(mark(page)).toHaveText('', SOON);
});

test.describe('with the server gone', () => {
  // Playwright does not see the requests of a page its worker controls in WebKit.
  test.use({ serviceWorkers: 'block' });

  test('an account by its address says why it is empty when the device keeps nothing', async ({
    page,
    person,
  }) => {
    const account = await person.createAccount('По ссылке');
    const problem = page.locator('main [role="alert"]').first();
    // A background retry can otherwise fill the screen and take away the
    // button before Playwright has pressed it. Restore service on a real retry.
    const retrying = problem.locator('button[aria-busy="true"]');
    let restored = false;
    await page.route(/\/accounts(\/|$)/, async (route) => {
      if (route.request().resourceType() === 'document') return route.fallback();
      restored ||= await retrying.isVisible();
      return restored ? route.fallback() : route.abort();
    });
    await open(page, person, `/accounts/${account.id}`);
    await expect(problem).toContainText('Нет связи с сервером', SOON);
    await problem.getByRole('button', { name: 'Повторить' }).click();
    await expect(page.getByTestId('account-card')).toBeVisible(SOON);
    await expect(page.getByText('Вручную').first()).toBeVisible(SOON);
  });

  test('says the server does not answer, asks again by itself and goes', async ({
    page,
    person,
    environment,
  }) => {
    test.setTimeout(60_000);
    const account = await person.createAccount('Сервер');
    await open(page, person, `/accounts/${account.id}`);
    await expect(page.getByText('Вручную').first()).toBeVisible();
    const api = `${environment.api}/**`;
    await page.route(api, (route) => route.abort());
    await go(page, '/plan');
    await expect(mark(page)).toHaveText(/^Сервер не отвечает\./, SOON);
    await go(page, `/accounts/${account.id}`);
    await expect(mark(page)).toHaveText(new RegExp(`^Сервер не отвечает\\. Данные на ${TIME}$`));
    await page.unroute(api);
    // Nobody touches anything: the app itself finds the server.
    await expect(mark(page)).toHaveText('', { timeout: 25_000 });
  });
});

test.describe('with a server that takes requests and is silent', () => {
  test.use({ serviceWorkers: 'block' });

  test('a screen with nothing kept says so, and is filled by the answer when it comes', async ({
    page,
    person,
    environment,
  }) => {
    test.setTimeout(60_000);
    await person.createAccount('Молчит');
    await open(page, person, '/accounts');
    await expect(page.getByRole('link', { name: 'Молчит' })).toBeVisible();
    const api = `${environment.api}/**`;
    let wake!: () => void;
    const awake = new Promise<void>((resolve) => (wake = resolve));
    let asked = 0;
    await page.route(api, async (route) => {
      if (route.request().method() === 'GET' && route.request().url().endsWith('/goals')) asked++;
      await awake;
      await route.fallback();
    });
    await go(page, '/goals');
    const problem = page.locator('main [role="alert"]').first();
    await expect(problem).toContainText('Нет связи с сервером', { timeout: 15_000 });
    await expect(mark(page)).toHaveText(/^Сервер не отвечает\./, SOON);
    // The request is still on its way: a press waits for it and sends no other.
    await problem.getByRole('button', { name: 'Повторить' }).click();
    await expect(problem.getByRole('button', { name: 'Повторить' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(problem).toContainText('Повторяем…');
    wake();
    await expect(problem).toHaveCount(0, SOON);
    expect(asked).toBe(1);
    await expect(mark(page)).toHaveText('', { timeout: 25_000 });
  });
});

test('of several notices one is shown, and an account keeps clear of it', async ({
  page,
  person,
  whileOffline,
}) => {
  const account = await person.createAccount('Плашки');
  await open(page, person, `/accounts/${account.id}`);
  await expect(page.getByTestId('account-card')).toBeVisible();
  await page.evaluate(
    ({ ownerId, id }) => {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const { provides } = (document.querySelector('#app') as any).__vue_app__._context;
      const of = (name: string) =>
        provides[Object.getOwnPropertySymbols(provides).find((s) => s.description === name)!];
      const write = { ownerId, id, input: { amount: '1', recordedAt: '2026-12-01T10:00:00Z' } };
      provides.VUE_QUERY_CLIENT.setQueryData(
        ['offline', 'unsaved'],
        [
          {
            id: 'one',
            mutationKey: ['accounts', 'record-balance'],
            variables: write,
            status: 400,
            code: 'VALIDATION',
            madeAt: Date.now(),
            refusedAt: Date.now(),
          },
        ],
      );
      of('app-update').available.value = true;
      of('pin-reset').state.__v_raw.value = 'done';
      /* eslint-enable @typescript-eslint/no-explicit-any */
    },
    { ownerId: person.id, id: account.id },
  );
  await whileOffline(async () => {
    await expect(mark(page)).toHaveText(LOST, SOON);
    const notices = page.locator('[data-notice]');
    await expect(notices).toHaveCount(3);
    await expect(notices.filter({ visible: true })).toHaveCount(1);
    const unsaved = page.getByTestId('unsaved-notice');
    const box = async (of: typeof unsaved) => (await of.boundingBox())!;
    const [line, notice, card] = [
      await box(mark(page)),
      await box(unsaved),
      await box(page.getByTestId('account-card')),
    ];
    expect(notice.y).toBeGreaterThanOrEqual(line.y + line.height);
    expect(card.y).toBeGreaterThanOrEqual(notice.y + notice.height + 8);

    await unsaved.click();
    await expect(page.getByRole('dialog')).toContainText('Доступна новая версия');
  });
});

test('nothing of it is left behind the lock', async ({ page, person, whileOffline }) => {
  await person.createAccount('Под замком');
  await open(page, person, '/accounts');
  await expect(page.getByRole('link', { name: 'Под замком' })).toBeVisible();
  expect(await deviceLock(page, 'enroll', '135790', '135790')).toBe('ok');
  expect(await deviceLock(page, 'unlock', '135790')).toBe('ok');
  await whileOffline(async () => {
    await expect(mark(page)).toHaveText(LOST, SOON);
    expect(await deviceLock(page, 'lockNow')).toBe('ok');
    await expect(page.locator('[data-slot="lock-screen"]')).toBeVisible();
    await expect(mark(page)).toHaveCount(0);
    expect(await page.locator('body').innerText()).not.toMatch(/Нет связи|Данные на/);
  });
});
