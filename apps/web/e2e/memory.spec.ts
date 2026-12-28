import type { CDPSession, Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * A screen that has been left is gone (TASK-157). The app is open for weeks on
 * a phone, and one thing that remembers its screen is enough to keep every Home
 * that was ever looked at. The browser counts what is still there once the
 * garbage has been taken away, and only Chromium says.
 */
test.use({ serviceWorkers: 'block' });
test.setTimeout(90_000);

/** Nothing of the account, and the same small screen between two visits. */
const BETWEEN = '/settings/lock';

type Counts = { nodes: number; listeners: number; megabytes: number };

async function kept(page: Page, cdp: CDPSession): Promise<Counts> {
  for (let i = 0; i < 3; i++) {
    await cdp.send('HeapProfiler.collectGarbage');
    await page.waitForTimeout(100);
  }
  const { metrics } = await cdp.send('Performance.getMetrics');
  const of = (name: string) => metrics.find((metric) => metric.name === name)!.value;
  return {
    nodes: of('Nodes'),
    listeners: of('JSEventListeners'),
    megabytes: of('JSHeapUsedSize') / 1e6,
  };
}

/** Goes to the screen and away again as a tap on a link does, without a reload. */
const visit = (page: Page, path: string, times: number) =>
  page.evaluate(
    async ([path, between, times]) => {
      type Mounted = Element & {
        __vue_app__: {
          config: {
            globalProperties: {
              $router: {
                push: (to: string) => Promise<unknown>;
                currentRoute: { value: { path: string } };
              };
            };
          };
        };
      };
      const app = (document.querySelector('#app') as Mounted).__vue_app__;
      const { $router } = app.config.globalProperties;
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
      for (let i = 0; i < times; i++) {
        await $router.push(path);
        await wait(300);
        if ($router.currentRoute.value.path !== path) throw new Error('Not the screen asked for');
        await $router.push(between);
        await wait(200);
      }
    },
    [path, BETWEEN, times] as const,
  );

async function grown(page: Page, person: Person, path: string, times: number): Promise<Counts> {
  // Two currencies for the switch to choose between, and an account: Home without one is the first run.
  await person.api('PATCH', '/me', { reportingCurrencies: ['USD', 'EUR'] });
  await person.createAccount('Main');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(BETWEEN);
  await expect(page.locator('h1')).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  // What is loaded and compiled once is not what a visit leaves behind.
  await visit(page, path, 5);
  const before = await kept(page, cdp);
  await visit(page, path, times);
  const after = await kept(page, cdp);
  return {
    nodes: after.nodes - before.nodes,
    listeners: after.listeners - before.listeners,
    megabytes: after.megabytes - before.megabytes,
  };
}

test('twenty visits to Home leave nothing of it behind', async ({ page, person }) => {
  const left = await grown(page, person, '/', 20);
  // One Home is some 800 nodes and 20 listeners; a stray text node is not a screen.
  expect(left.nodes).toBeLessThan(200);
  expect(left.listeners).toBeLessThan(20);
  // The browser goes on compiling for a while: 0.04 MB a visit against the 0.9 of a kept Home.
  expect(left.megabytes).toBeLessThan(5);
});

for (const path of ['/settings', '/accounts/new', '/plan/expenses/new'])
  test(`ten visits to ${path} leave nothing of it behind`, async ({ page, person }) => {
    const left = await grown(page, person, path, 10);
    expect(left.nodes).toBeLessThan(200);
    expect(left.listeners).toBeLessThan(20);
  });
