import type { BrowserContext, Page } from '@playwright/test';
import { receiver, type Manner } from '@magermoney/error-report/test/receiver';

/** The address of the service the build is given (`test:e2e:errors`). Nobody listens there. */
const BUILT_IN = 'http://localhost:39999';

/** What the app is made to fail with. It is on no screen, so whoever holds it has kept the error. */
export const MARK = 'Fehlertext-7731';

/** Where the app fails: writing an amount, putting the focus on the closed screen, or in an answer. */
export type Break = 'amounts' | 'focus' | 'answers';

type Broken = Window & { said: string[] };

/**
 * A service of the test's own in place of the real one, and a way to make the
 * app's own code fail with all that the page knows in the text of the error.
 * `null` leaves the built-in address, where there is no service at all.
 */
export async function errorService(context: BrowserContext, manner: Manner | null = 'takes') {
  const service = await receiver(manner ?? 'takes');
  await context.addInitScript(
    ({ from, to, mark }) => {
      const page = window as unknown as Broken;
      page.said = [];
      /** What the API has answered this page. */
      const heard: string[] = [];
      const broken = (what: string) => sessionStorage.getItem('break') === what;
      const words = (...more: unknown[]) => {
        const text = [
          mark,
          location.href,
          document.title,
          document.body?.innerText,
          JSON.stringify({ ...localStorage }),
          ...heard,
          ...more,
        ].join(' ');
        page.said.push(text);
        return text;
      };

      const fetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        if (typeof input !== 'string') return fetch(input, init);
        if (broken('answers') && input.endsWith('/goals'))
          return new Response(JSON.stringify({ code: 'INTERNAL', message: words() }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          });
        if (input.startsWith(from)) return fetch(to ? to + input.slice(from.length) : input, init);
        const answer = await fetch(input, init);
        heard.push(await answer.clone().text());
        return answer;
      };

      const parts = Intl.NumberFormat.prototype.formatToParts;
      Intl.NumberFormat.prototype.formatToParts = function (amount) {
        if (broken('amounts')) throw new RangeError(words(amount));
        return parts.call(this, amount!);
      };
      const focus = HTMLElement.prototype.focus;
      HTMLElement.prototype.focus = function (...how) {
        if (broken('focus')) throw new RangeError(words(this.outerHTML));
        focus.apply(this, how);
      };
    },
    { from: BUILT_IN, to: manner && `http://localhost:${service.port}`, mark: MARK },
  );
  return service;
}

export const breakApp = (page: Page, what: Break | null) =>
  page.evaluate(
    (what) => (what ? sessionStorage.setItem('break', what) : sessionStorage.removeItem('break')),
    what,
  );

/** The texts the app has failed with on this page. */
export const said = (page: Page) => page.evaluate(() => (window as unknown as Broken).said);

/** Everything the device keeps for the app, as text. */
export const kept = (page: Page) =>
  page.evaluate(async () => {
    const all: unknown[] = [{ ...localStorage }, { ...sessionStorage }];
    const done = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    for (const { name } of await indexedDB.databases()) {
      const db = await done(indexedDB.open(name!));
      for (const store of db.objectStoreNames)
        all.push(name, store, await done(db.transaction(store).objectStore(store).getAll()));
      db.close();
    }
    for (const name of await caches.keys())
      all.push(
        name,
        (await (await caches.open(name)).keys()).map(({ url }) => url),
      );
    return JSON.stringify(all);
  });
