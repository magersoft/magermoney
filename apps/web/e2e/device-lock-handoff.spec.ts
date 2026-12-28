import type { Page, Request } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { storageState } from './support/demo-user';
import {
  closed,
  deviceLock,
  forget,
  lockScreen,
  PIN,
  seen,
  setPin,
  watch,
  type Watched,
} from './support/device-lock';
import { slowFrames } from './support/slow-frames';

/**
 * What was on the page when the lock closed must not be met by whoever opens it,
 * however soon they do (ADR 0024, ADR 0017): not for a frame, and not when the
 * frames are slow. The PIN is typed as soon as there is a field for it.
 */

const NEXT_PIN = '864209';
const ACCOUNT = 'Copper jar';
/** The fixture's own. */
const BANK = 'PWA test provider';
const SECOND = 'Tin box';
const THING = 'Old piano';
const NEXT = 'Next owner';
const OF_THE_NEXT = {
  name: NEXT,
  bank: 'Other bank',
  country: 'PT',
  currency: 'USD',
  kind: 'bank_account',
  openingBalance: { amount: '58.10' },
};
const UNSENT = 'могла не сохраниться';
const RECORDED = '8249';
const TYPED = '6151';
const NOTE = 'For the red bicycle';
const EXPENSE = 'Rent of the attic';

const message = (page: Page) => page.locator('[data-sonner-toast]');

async function typePin(page: Page, pin: string) {
  await lockScreen(page).locator('[data-slot="pin-field"] input').focus();
  await page.keyboard.type(pin);
  await expect(lockScreen(page)).toHaveCount(0);
}
/** Longer than a message takes to leave, with slow frames too. */
const settle = (page: Page) => page.waitForTimeout(900);

/** Someone signs in on another tab: the token is on the device, and the provider says so. */
async function takeOver(page: Page, person: Person) {
  const token = storageState(await person.session()).origins[0]!.localStorage[0]!;
  await page.evaluate(({ name, value }) => {
    localStorage.setItem(name, value);
    const channel = new BroadcastChannel(name);
    channel.postMessage({ event: 'SIGNED_IN', session: JSON.parse(value) });
    channel.close();
  }, token);
}
/**
 * From the moment the app is no longer the previous person's: which of their
 * words are in the document, or in a field, at any point, however short.
 */
async function watchFor(page: Page, previous: Person, words: string[], amounts: string[] = []) {
  await page.evaluate(
    ({ id, words, amounts }) => {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const { provides } = (document.querySelector('#app') as any).__vue_app__._context;
      const key = Object.getOwnPropertySymbols(provides).find(
        ({ description }) => description === 'mm:shown-account',
      )!;
      const met = new Set<string>();
      const look = () => {
        if (provides[key].value === id) return;
        const html = document.documentElement.outerHTML;
        for (const word of words) if (html.includes(word)) met.add(word);
        // A figure is looked for where one can be read: drawings and ids are full of digits.
        const said = [...document.querySelectorAll('input, textarea, [aria-label], [title]')].map(
          (el) =>
            [(el as HTMLInputElement).value, el.ariaLabel, el.getAttribute('title')].join('|'),
        );
        const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (texts.nextNode()) said.push(texts.currentNode.nodeValue!);
        const all = said.join('|');
        for (const word of words) if (all.includes(word)) met.add(word);
        // Written with a space of one kind or another between its thousands. An invented address has digits too.
        const figures = all.replace(/[^\s|]+@[^\s|]+/g, '').replace(/\s/g, '');
        for (const amount of amounts) if (figures.includes(amount)) met.add(amount);
      };
      new MutationObserver(look).observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      const frame = () => (look(), setTimeout(frame, 8));
      frame();
      Object.assign(window, { met, shown: provides[key] });
      /* eslint-enable @typescript-eslint/no-explicit-any */
    },
    { id: previous.id, words, amounts },
  );
  return () =>
    page.evaluate(() => {
      const { met, shown } = window as unknown as {
        met: Set<string>;
        shown: { value: string | null };
      };
      return { met: [...met], by: shown.value };
    });
}

async function record(page: Page, amount: string, note?: string) {
  await page.getByTestId('account-record').click();
  await page.locator('[data-slot="quick-action-amount"] input').fill(amount);
  if (note) await page.getByTestId('balance-note').locator('input, textarea').fill(note);
}
const save = async (page: Page) => {
  await page.locator('[data-slot="quick-action-confirm"]').click();
  // It closes with the server's answer.
  await expect(page.getByTestId('balance-form')).toBeHidden({ timeout: 15_000 });
};

for (const frames of ['ordinary', 'slow'] as const)
  test.describe(`with ${frames} frames`, () => {
    test.beforeEach(async ({ page }) => {
      if (frames === 'slow') await slowFrames(page.context(), true);
    });

    test('a message that was up when the lock closed does not come back to its own person', async ({
      page,
      person,
    }) => {
      const account = await person.createAccount(ACCOUNT);
      await watch(page, []);
      await page.goto('/sign-in');
      await person.openSession(page);
      await page.goto(`/accounts/${account.id}`);
      await setPin(page);
      await closed(page);
      await typePin(page, PIN);

      await record(page, '21');
      await save(page);
      await expect(message(page)).toBeVisible();
      expect(await deviceLock(page, 'lockNow')).toBe('ok');
      await closed(page);
      await forget(page);
      await typePin(page, PIN);
      await settle(page);
      expect(await seen(page)).toContain('shell');
      expect(await seen(page)).not.toContain('toast');

      // A glance at another tab: the lock is not due yet, and the page is back within the same task.
      await record(page, '22');
      await save(page);
      await expect(message(page)).toBeVisible();
      await page.evaluate(async () => {
        const { seen } = window as unknown as Watched;
        const turn = async (state: string) => {
          Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => state,
          });
          document.dispatchEvent(new Event('visibilitychange'));
          for (let i = 0; i < 10; i++) await null;
        };
        await turn('hidden');
        seen.clear();
        await turn('visible');
      });
      await expect(lockScreen(page)).toHaveCount(0);
      await settle(page);
      expect(await seen(page)).toContain('shell');
      expect(await seen(page)).not.toContain('toast');
    });

    for (const [pins, own, theirs] of [
      ['each with a PIN', PIN, NEXT_PIN],
      ['only the previous one with a PIN', PIN, undefined],
      ['nobody with a PIN', undefined, undefined],
    ] as const)
      test(`the next person meets nothing of the previous one on any screen, ${pins}`, async ({
        page,
        person,
        twin,
      }) => {
        test.slow();
        const account = await person.createAccount(ACCOUNT);
        // What the next person has is not to be taken for what the previous one had.
        await twin.api('POST', '/accounts', OF_THE_NEXT);
        /** The one whose turn it is opens the lock as soon as there is where to type. */
        const enter = async (pin: string | undefined) => {
          if (!pin) return;
          await closed(page);
          await typePin(page, pin);
        };
        await page.goto('/sign-in');
        for (const [one, pin] of [
          [twin, theirs],
          [person, own],
        ] as const) {
          if (!pin) continue;
          await one.openSession(page);
          await page.goto('/settings');
          await setPin(page, pin);
          await closed(page);
        }
        await twin.openSession(page);
        await page.goto('/');
        await enter(theirs);

        const visit = async (path: string) => {
          await page.goto(path);
          await enter(own);
        };
        /** Each is left as it is when somebody else signs in over it. */
        const screens: Record<string, () => Promise<void>> = {
          'whose account it is': async () => {
            await expect(page.getByText(`Теперь здесь аккаунт ${person.email}`)).toBeVisible();
          },
          'a message and a half-filled sheet': async () => {
            await visit(`/accounts/${account.id}`);
            await record(page, RECORDED);
            await save(page);
            await expect(message(page)).toContainText(ACCOUNT);
            await record(page, TYPED, NOTE);
          },
          'a half-filled form': async () => {
            await visit('/plan/expenses/new');
            await page.getByTestId('expense-name').locator('input').fill(EXPENSE);
            await page.getByTestId('expense-amount').locator('input').fill(TYPED);
          },
          ...(own && {
            'a sheet behind their own closed lock': async () => {
              await visit(`/accounts/${account.id}`);
              await record(page, TYPED, NOTE);
              expect(await deviceLock(page, 'lockNow')).toBe('ok');
              await closed(page);
            },
          }),
          'the list of accounts': async () => {
            await visit('/accounts');
            await expect(page.getByText(ACCOUNT).first()).toBeVisible();
          },
          'the settings': async () => {
            await visit('/settings');
            await expect(page.getByText(person.email).first()).toBeVisible();
          },
        };
        const words = [person.email, ACCOUNT, BANK, NOTE, EXPENSE, account.id];
        for (const [name, open] of Object.entries(screens)) {
          await expect(page.getByTestId('dash-accounts')).toContainText(NEXT);
          await takeOver(page, person);
          await enter(own);
          await expect(page.getByTestId('dash-accounts')).toContainText(ACCOUNT);
          await open();

          const met = await watchFor(page, person, words, ['734', RECORDED, TYPED]);
          await takeOver(page, twin);
          await enter(theirs);
          await expect(page.getByTestId('dash-accounts')).toContainText(NEXT);
          await settle(page);
          expect.soft(await met(), name).toEqual({ met: [], by: twin.id });
        }
      });

    test.describe('with an answer held back by the test', () => {
      // WebKit does not show `page.route` what a page under a worker sends.
      test.use({ serviceWorkers: 'block' });

      /** What is written with the server slow, and what its answer says of it to the one who wrote it. */
      const writes = {
        'a new balance': {
          at: '/balances',
          status: 201,
          says: 'Записано',
          open: async (page: Page, { account }: Own) => {
            await page.goto(`/accounts/${account}`);
            await record(page, RECORDED, NOTE);
          },
        },
        'a transfer of more than there is': {
          at: '/transfers',
          status: 400,
          says: 'На счёте не хватает денег',
          open: async (page: Page, { account, second }: Own) => {
            await page.goto(`/accounts/${account}`);
            await page.getByTestId('account-transfer').click();
            await page.getByTestId('transfer-to').locator('select').selectOption(second);
            await page.locator('[data-slot="quick-action-amount"] input').fill(RECORDED);
          },
        },
        'what a thing is worth': {
          at: '/valuations',
          status: 201,
          says: 'Оценка записана',
          // One a day is all there is: the next is of another one.
          open: async (page: Page, { asset }: Own, day: string) => {
            await page.goto(`/assets/${asset}`);
            await page.getByTestId('asset-revalue').first().click();
            await page.getByTestId('valuation-date').locator('input').fill(day);
            await page.locator('[data-slot="quick-action-amount"] input').fill(RECORDED);
          },
        },
      };
      interface Own {
        account: string;
        second: string;
        asset: string;
      }
      for (const [what, { at, status, says, open }] of Object.entries(writes))
        test(`${what} answered late is told to its own person, and not to the next one`, async ({
          page,
          person,
          twin,
        }) => {
          const { id: account } = await person.createAccount(ACCOUNT);
          const { id: second } = await person.createAccount(SECOND);
          const created = await person.api('POST', '/assets', {
            name: THING,
            currency: 'EUR',
            countsInTotal: true,
          });
          const { id: asset } = (await created.json()) as { id: string };
          await twin.api('POST', '/accounts', OF_THE_NEXT);
          await page.goto('/sign-in');
          await person.openSession(page);

          let answer = () => {};
          let asked = Promise.resolve();
          const ours = (one: Request) =>
            one.method() === 'POST' && new URL(one.url()).pathname.endsWith(at);
          await page.route(`**${at}`, async (route) => {
            if (ours(route.request())) await asked;
            await route.continue();
          });
          const press = async (day: string) => {
            asked = new Promise((done) => (answer = done));
            await open(page, { account, second, asset }, day);
            const sent = page.waitForRequest(ours);
            await page.locator('[data-slot="quick-action-confirm"]').click();
            await sent;
          };
          const answered = async () => {
            const response = page.waitForResponse((one) => ours(one.request()));
            answer();
            expect((await response).status()).toBe(status);
          };

          // The same words are there to be met: its own person reads them.
          await press('2026-09-01');
          await answered();
          await expect(message(page).filter({ hasText: says })).toBeVisible();

          await press('2026-09-02');
          const met = await watchFor(
            page,
            person,
            [person.email, ACCOUNT, SECOND, THING, BANK, NOTE, says, 'Не удалось записать'],
            [RECORDED],
          );
          await takeOver(page, twin);
          await expect(page.getByTestId('dash-accounts')).toContainText(NEXT);
          await answered();
          await settle(page);
          expect(await met()).toEqual({ met: [], by: twin.id });
        });
    });

    test('a message that waits stays for its own person, and is not met by the one after', async ({
      page,
      person,
      twin,
      whileOffline,
    }) => {
      const account = await person.createAccount(ACCOUNT);
      await page.goto('/sign-in');
      await twin.openSession(page);
      await page.goto('/settings');
      await setPin(page, NEXT_PIN);
      await closed(page);
      await person.openSession(page);
      await page.goto(`/accounts/${account.id}`);

      const waiting = message(page).filter({ hasText: UNSENT });
      await record(page, '23');
      await whileOffline(async () => {
        await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
        await save(page);
        await takeOver(page, twin);
        await closed(page);
      });
      await typePin(page, NEXT_PIN);
      // Beside the short one, which says whose account it is and does not come back.
      await expect(waiting).toBeVisible();
      await expect(message(page)).toHaveCount(2);
      const before = await waiting.elementHandle();

      expect(await deviceLock(page, 'lockNow')).toBe('ok');
      await closed(page);
      await expect(waiting).toHaveCount(0);
      await typePin(page, NEXT_PIN);
      await expect(message(page)).toHaveCount(1);
      // The very same one, and not another drawn in its stead.
      expect(await waiting.evaluate((now, before) => now === before, before)).toBe(true);
      await settle(page);
      await expect(waiting).toBeVisible();
      // In front now, and whole: the one that was over it left no room behind.
      expect(
        await waiting.evaluate((el) => el.getBoundingClientRect().height >= el.scrollHeight),
      ).toBe(true);
      await expect(waiting.getByRole('button')).toBeInViewport({ ratio: 1 });

      const met = await watchFor(page, twin, [UNSENT, twin.email, NEXT]);
      await takeOver(page, person);
      await expect(page.getByTestId('dash-accounts')).toContainText(ACCOUNT);
      await settle(page);
      expect(await met()).toEqual({ met: [], by: person.id });
    });
  });
