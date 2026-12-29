import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { storageState } from './support/demo-user';
import { closed, setPin } from './support/device-lock';
import { previewDirectory } from './support/environment';
import { breakApp, errorService, kept, MARK, said } from './support/error-service';
import { silentServer, throughServer } from './support/silent-server';

/**
 * The build with an address of the error service in it (ADR 0032), against a
 * service of the test's own that keeps every byte. `test:e2e:errors` makes the
 * build; the ordinary one has no address, and `no-error-reports.spec.ts` is about it.
 */

const NOTE = 'Podarok dlya Zoi';
test.describe.configure({ timeout: 90_000 });

/** Longer than what builds the reports takes to load after the start. */
const TOLD = { timeout: 20_000 };

/** What builds the reports is on the page. It asks for nothing more, so its file is the sign. */
const reporting = () =>
  performance.getEntriesByType('resource').some(({ name }) => name.includes('/after-start-'));

/** An account with a note, open, and the whole app behind it loaded. */
async function opened(page: Page, person: Person) {
  const account = await person.createAccount('Tajny Skarbiec');
  await person.api('PATCH', `/accounts/${account.id}`, { note: NOTE });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${account.id}?from=${encodeURIComponent(NOTE)}`);
  await expect(page.getByTestId('account-record')).toBeVisible();
  await expect.poll(() => page.evaluate(reporting), TOLD).toBe(true);
  const session = await person.session();
  return {
    ...account,
    /** What is known of this person, and may be in no report. */
    leaks: (text: string) =>
      Object.entries({
        mark: MARK,
        account: 'Skarbiec',
        amount: /734[.,]29/,
        note: /Podarok|Zoi/,
        email: person.email,
        address: person.email.split('@')[0]!,
        person: person.id,
        record: account.id,
        token: session.access_token.split('.')[1]!,
        refresh: session.refresh_token,
      })
        .filter(([, value]) =>
          typeof value === 'string' ? text.includes(value) : value.test(text),
        )
        .map(([name]) => name),
  };
}

/** Goes through the screens until the app has failed so many times. */
async function failing(page: Page, times: number) {
  await breakApp(page, 'amounts');
  await expect
    .poll(
      async () => {
        for (const tab of ['home', 'accounts']) {
          await page.evaluate(
            (tab) => document.querySelector<HTMLElement>(`[data-testid="tab-${tab}"]`)?.click(),
            tab,
          );
          await page.evaluate(() => new Promise((next) => setTimeout(next, 30)));
        }
        return (await said(page)).length;
      },
      { timeout: 40_000, intervals: [0] },
    )
    .toBeGreaterThanOrEqual(times);
  await breakApp(page, null);
}

type Event = {
  release: string;
  environment: string;
  timestamp: number;
  transaction?: string;
  tags: Record<string, string>;
  exception: {
    values: {
      type: string;
      value: string;
      stacktrace?: { frames: { filename: string; lineno: number; colno: number }[] };
    }[];
  };
};

test('a failure among a person’s money says where in the code it was and nothing of the money', async ({
  page,
  context,
  person,
  environment,
}) => {
  const service = await errorService(context);
  const elsewhere = new Set<string>();
  context.on('request', (request) => {
    const { origin, protocol } = new URL(request.url());
    if (protocol.startsWith('http') && !Object.values(environment).includes(origin))
      elsewhere.add(origin);
  });
  const account = await opened(page, person);
  const before = Date.now() / 1000;
  // On the account's own screen, where all of it is.
  await breakApp(page, 'amounts');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.reload();
  await expect.poll(() => service.requests(), TOLD).toBeGreaterThan(0);
  await breakApp(page, null);
  await failing(page, 5);

  // All of it was in what the app failed with, or its absence below would prove nothing.
  expect(account.leaks((await said(page)).join()).sort()).toEqual(
    expect.arrayContaining([
      'account',
      'address',
      'amount',
      'email',
      'mark',
      'note',
      'person',
      'record',
      'token',
    ]),
  );
  expect(account.leaks(service.text())).toEqual([]);
  expect(service.text()).not.toMatch(/authorization|cookie|referer/i);

  const [event] = service.events() as Event[];
  expect(event!.release).toBe(process.env.VERCEL_GIT_COMMIT_SHA);
  expect(event!.environment).toBe('test');
  expect(event!.tags.app).toBe('web');
  expect(event!.timestamp).toBeGreaterThan(before - 1);
  expect(event!.timestamp).toBeLessThan(Date.now() / 1000 + 1);
  const { type, stacktrace } = event!.exception.values[0]!;
  expect(type).toBe('RangeError');
  const { filename, lineno, colno } = stacktrace!.frames.at(-1)!;
  expect(filename).toMatch(/^app:\/\/\/assets\/[\w-]+\.js$/);
  const built = join(import.meta.dirname, '..', previewDirectory());
  expect(existsSync(join(built, filename.replace('app:///', '')))).toBe(true);
  expect(lineno * colno).toBeGreaterThan(0);
  for (const { transaction } of service.events() as Event[])
    expect(transaction ?? '/').not.toMatch(/\d|\?/);

  expect([...elsewhere]).toEqual([`http://localhost:${service.port}`]);
  await service.close();
});

test('a hundred of the same, and a hundred more after a reload, are a few reports', async ({
  page,
  context,
  person,
}) => {
  const service = await errorService(context);
  await opened(page, person);
  await failing(page, 100);
  await expect.poll(() => service.requests(), TOLD).toBeGreaterThan(0);
  const first = service.requests();
  await page.reload();
  await expect(page.getByTestId('tab-home')).toBeVisible();
  await failing(page, 100);
  // The next kind of failure is told, so the reports of the hundred have had their turn.
  await breakApp(page, 'answers');
  await page.getByTestId('tab-goals').click();
  await expect
    .poll(() => (service.events() as Event[]).filter((e) => e.tags.code).length, TOLD)
    .toBe(1);
  expect(service.requests() - 1).toBe(first);
  expect(first).toBeLessThanOrEqual(4);
  await service.close();
});

test('eight different failures of one moment are eight reports', async ({
  page,
  context,
  person,
}) => {
  const service = await errorService(context);
  await opened(page, person);
  await page.evaluate(() => {
    const entry = document.querySelector<HTMLScriptElement>('script[type="module"][src]')!.src;
    for (let nth = 1; nth <= 8; nth++) {
      const error = new Error('x');
      // As deep as a report goes: what is on its way at once is counted in bytes as well.
      const rows = Array.from({ length: 30 }, (_, row) => `    at f (${entry}:${nth}:${row + 1})`);
      error.stack = ['Error: x', ...rows].join('\n');
      window.dispatchEvent(new ErrorEvent('error', { error }));
    }
  });
  await expect.poll(() => service.events().length, TOLD).toBe(8);
  await service.close();
});

test('an answer 5xx is told with its code and the pattern of the address', async ({
  page,
  context,
  person,
}) => {
  const service = await errorService(context);
  const account = await opened(page, person);
  await breakApp(page, 'answers');
  await page.getByTestId('tab-goals').click();
  await expect.poll(() => service.requests(), TOLD).toBe(1);
  const [event] = service.events() as Event[];
  expect(event!.tags.code).toBe('INTERNAL');
  expect(event!.transaction).toBe('/goals');
  expect((await said(page)).join()).toContain(MARK);
  expect(account.leaks(service.text())).toEqual([]);
  await service.close();
});

test('without a connection a failure is neither sent nor kept for later', async ({
  page,
  context,
  person,
}) => {
  const service = await errorService(context);
  await opened(page, person);
  await page.getByTestId('tab-home').click();
  await expect(page.getByTestId('capital-total')).toBeVisible();
  // By now what builds the reports is here: it has told of an answer.
  await breakApp(page, 'answers');
  await page.getByTestId('tab-goals').click();
  await expect.poll(() => service.requests(), TOLD).toBe(1);
  const marks = () => page.evaluate(() => localStorage.getItem('mm:told'));
  const before = await marks();

  await context.setOffline(true);
  await failing(page, 5);
  expect(await marks()).toBe(before);
  expect(await kept(page)).not.toContain(MARK);
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  // The same failure again, now with a connection: this one is told, and the ones before are not.
  const since = Date.now() / 1000;
  await failing(page, 1);
  await expect.poll(() => service.requests(), TOLD).toBeGreaterThan(1);
  for (const event of (service.events() as Event[]).slice(1))
    expect(event.timestamp).toBeGreaterThan(since - 1);
  await service.close();
});

test('the closed screen tells of itself and of nothing under it', async ({
  page,
  context,
  person,
}) => {
  const service = await errorService(context);
  const account = await opened(page, person);
  await setPin(page);
  await closed(page);
  await breakApp(page, 'focus');
  await page.reload();
  await expect.poll(() => service.requests(), TOLD).toBeGreaterThan(0);
  expect((await said(page)).join()).toContain(MARK);
  expect(account.leaks(service.text())).toEqual([]);
  const entry = await page.evaluate(() =>
    document.querySelector('script[type="module"][src]')!.getAttribute('src'),
  );
  for (const event of service.events() as Event[]) {
    expect(event.transaction).toBeUndefined();
    for (const { filename } of event.exception.values[0]!.stacktrace?.frames ?? [])
      expect(
        filename === `app://${entry}` || /\/(device-lock|passkeys|use-lock-status)-/.test(filename),
      ).toBe(true);
  }
  expect(await kept(page)).not.toContain(MARK);
  await service.close();
});

test.describe('without the worker', () => {
  test.use({ serviceWorkers: 'block' });

  test('a file that is lost again after the page was loaded again is told', async ({
    page,
    context,
    person,
    environment,
    browserName,
  }) => {
    await person.createAccount('First');
    const service = await errorService(context);
    const server = await silentServer(environment.api, (path) =>
      path.startsWith('/assets/SavingsPage-') ? 'refused' : undefined,
    );
    try {
      await throughServer(context, environment.api);
      await page.goto(server.origin + '/manifest.webmanifest');
      await page.evaluate(
        ({ name, value }) => localStorage.setItem(name, value),
        storageState(await person.session()).origins[0]!.localStorage[0]!,
      );
      await page.goto(server.origin + '/goals');
      // The first time the person is offered a way out, and it is only remembered here.
      const again = page.getByTestId('route-reload');
      await expect(again).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => sessionStorage.getItem('mm:file-lost')), TOLD)
        .not.toBeNull();
      expect(service.requests()).toBe(0);
      await again.click();
      await expect.poll(() => service.requests(), TOLD).toBe(1);
      const [event] = service.events() as Event[];
      const { value, stacktrace } = event!.exception.values[0]!;
      expect(value).toBe('A file of the app did not load');
      expect(event!.transaction).toBe('/goals');
      // Safari does not say which file it was; the pattern of the address is what is left.
      if (browserName === 'chromium')
        expect(stacktrace!.frames.at(-1)!.filename).toMatch(/^app:\/\/\/assets\/SavingsPage-/);
    } finally {
      server.close();
      await service.close();
    }
  });
});

for (const manner of [null, 'silent', 'drops', 'refuses', 'limits'] as const)
  test(`the app goes on as ever with a service that ${manner ?? 'is not there'}`, async ({
    page,
    context,
    person,
  }) => {
    const service = await errorService(context, manner);
    const account = await opened(page, person);
    const failed: string[] = [];
    page.on('pageerror', (error) => failed.push(error.name));
    await failing(page, 5);
    if (manner) await expect.poll(() => service.requests(), TOLD).toBeGreaterThan(0);

    await page.goto(`/accounts/${account.id}`);
    await page.getByTestId('account-record').click();
    const sheet = page.getByTestId('balance-form');
    await sheet.locator('[data-slot="quick-action-amount"] input').fill('23');
    await context.setOffline(true);
    await sheet.locator('[data-slot="quick-action-confirm"]').click();
    await expect(sheet).toBeHidden();
    const rows = async () =>
      (await (await person.api('GET', `/accounts/${account.id}/balances`)).json()) as unknown[];
    expect(await rows()).toHaveLength(1);
    await context.setOffline(false);
    await expect.poll(async () => (await rows()).length, TOLD).toBe(2);
    await expect(page.getByTestId('connection')).not.toContainText('Нет связи');
    expect(failed).toEqual([]);
    expect(await kept(page)).not.toContain(MARK);
    await service.close();
  });

test('a failed cache read and the screen it opens report the storage error name alone', async ({
  page,
  context,
}) => {
  const service = await errorService(context);
  try {
    await page.addInitScript((mark) => {
      Object.defineProperty(window, 'indexedDB', { value: indexedDB });
      const open = indexedDB.open.bind(indexedDB);
      indexedDB.open = (name, version) => {
        if (name === 'keyval-store') throw new DOMException(mark, 'AbortError');
        return open(name, version);
      };
    }, MARK);
    await page.goto('/sign-in');
    await expect(page.getByRole('button', { name: 'Повторить' })).toBeVisible();
    await expect.poll(() => service.events().length, TOLD).toBe(2);
    expect(service.text()).not.toContain(MARK);
    const events = service.events() as Event[];
    expect(events.map((event) => event.exception.values[0]!.type).sort()).toEqual([
      'AbortError',
      'CacheUnavailable',
    ]);
    for (const event of events) {
      expect(event.tags.cache_error).toBe('AbortError');
      expect(event.transaction).toBeUndefined();
    }
  } finally {
    await service.close();
  }
});
