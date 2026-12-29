import { expect, test as base, type Page } from '@playwright/test';
import type { Session } from '@supabase/supabase-js';
import { watchBrowser } from '../support/browser-death';
import { closedScreens } from '../support/closed-screen';
import { client, createTrackedLocalUser, signIn, storageState } from '../support/demo-user';
import { localEnvironment } from '../support/environment';
import { slowFrames } from '../support/slow-frames';

type Environment = ReturnType<typeof localEnvironment>;

export type Person = Awaited<ReturnType<typeof createTrackedLocalUser>>['user'] & {
  session: () => Promise<Session>;
  openSession: (page: Page) => Promise<void>;
  api: (method: string, path: string, body?: unknown) => Promise<Response>;
  /** Opened with a balance; `openedAt` is when it was written and when it came (`cameAt`). */
  createAccount: (name: string, openedAt?: string) => Promise<{ id: string; name: string }>;
  /**
   * The balances of an account as if they had come then. The server asks about what has come
   * since a press (ADR 0008), and a page whose clock runs ahead (`pageClock`) presses earlier
   * than the account was made.
   */
  cameAt: (accountId: string, at: string) => Promise<void>;
};

/** A person made for one test and removed after it. */
const invented = async (
  { environment }: { environment: Environment },
  use: (person: Person) => Promise<void>,
) => {
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const { user, cleanup } = await createTrackedLocalUser(
    admin,
    process.env.E2E_EMAIL_PREFIX ?? 'task-114-',
  );
  try {
    let signedIn: Promise<Session> | undefined;
    const session = () => (signedIn ??= signIn(admin, user.id, user.email));
    const api: Person['api'] = async (method, path, body) => {
      if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Invalid API path');
      const res = await fetch(environment.api + path, {
        method,
        redirect: 'error',
        headers: {
          authorization: `Bearer ${(await session()).access_token}`,
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(res.ok, `Local API response status ${res.status}`).toBe(true);
      return res;
    };
    const cameAt: Person['cameAt'] = async (accountId, at) => {
      const { data, error } = await admin
        .from('balance_entries')
        .update({ created_at: at })
        .eq('user_id', user.id)
        .eq('account_id', accountId)
        .select('id');
      expect(error).toBeNull();
      expect(data?.length).toBeGreaterThan(0);
    };
    await use({
      ...user,
      session,
      api,
      cameAt,
      openSession: async (page) => {
        if (new URL(page.url()).origin !== environment.web)
          throw new Error('Page must be on the local PWA origin');
        const origin = storageState(await session()).origins[0]!;
        await page.evaluate(
          ({ name, value }) => localStorage.setItem(name, value),
          origin.localStorage[0]!,
        );
      },
      createAccount: async (name, openedAt) => {
        const res = await api('POST', '/accounts', {
          name,
          bank: 'PWA test provider',
          country: 'PT',
          currency: 'USD',
          kind: 'bank_account',
          openingBalance: { amount: '734.29', ...(openedAt && { recordedAt: openedAt }) },
        });
        const account = (await res.json()) as { id: string; name: string };
        if (openedAt) await cameAt(account.id, openedAt);
        return account;
      },
    });
  } finally {
    await cleanup();
  }
};

export const test = base.extend<
  {
    person: Person;
    /** A second one, for a test that sets two people side by side. */
    twin: Person;
    otherTab: (path: string) => Promise<Page>;
    whileOffline: (run: () => Promise<void>) => Promise<void>;
    followMagicLink: (link: string) => Promise<void>;
    privateErrors: void;
    browserDeath: void;
  },
  { environment: Environment }
>({
  privateErrors: [
    async ({ trace, screenshot, video, contextOptions }, use, info) => {
      if (
        trace !== 'off' ||
        screenshot !== 'off' ||
        video !== 'off' ||
        contextOptions.recordVideo ||
        contextOptions.recordHar
      )
        throw new Error('Browser capture must remain off in E2E');

      try {
        await use();
      } finally {
        // Matchers can include actual amounts, URLs with codes and accessible DOM.
        // Leave only the failure location for reporting and artifact collection.
        for (const error of info.errors) {
          delete error.message;
          delete error.stack;
          delete error.value;
          delete error.errorContext;
          delete error.cause;
        }
      }
    },
    { auto: true },
  ],
  browserDeath: [
    async ({ browser }, use, info) => {
      const stop = watchBrowser(browser, info.annotations);
      // Includes contexts the scenario creates in addition to the page fixture.
      if (process.env.E2E_SLOW_FRAMES === '1') browser.on('context', slowFrames);
      try {
        await use();
      } finally {
        browser.off('context', slowFrames);
        stop();
      }
    },
    { auto: true },
  ],
  /** The errors are taken out above, so what a failed test found on the closed screen is told apart. */
  page: async ({ page }, use, info) => {
    await use(page);
    if (info.status !== info.expectedStatus)
      info.annotations.push(...(await closedScreens(page.context())));
  },
  environment: [async ({}, use) => use(localEnvironment()), { scope: 'worker' }],
  person: invented,
  twin: invented,
  otherTab: async ({ context, environment }, use) => {
    await use(async (path) => {
      const url = new URL(path, environment.web);
      if (url.origin !== environment.web) throw new Error('Second tab must stay on the local PWA');
      const tab = await context.newPage();
      await tab.goto(url.href);
      return tab;
    });
  },
  whileOffline: async ({ context }, use) => {
    await use(async (run) => {
      await context.setOffline(true);
      try {
        await run();
      } finally {
        await context.setOffline(false);
      }
    });
  },
  // Follow a real verify link in the context that requested it (PKCE verifier).
  // Inspect the redirect first so a malformed email cannot send the browser elsewhere.
  followMagicLink: async ({ page, environment }, use) => {
    await use(async (link) => {
      const verify = URL.parse(link);
      if (verify?.origin !== environment.auth || verify.pathname !== '/auth/v1/verify')
        throw new Error('Expected a local Auth verify link');
      const requested = URL.parse(verify.searchParams.get('redirect_to') ?? '');
      if (requested?.origin !== environment.web || requested.pathname !== '/auth/callback')
        throw new Error('Expected the local PWA callback as the link destination');

      const response = await fetch(verify, { redirect: 'manual' });
      const returned = URL.parse(response.headers.get('location') ?? '');
      if (!returned) throw new Error('Local Auth did not return a callback');

      // The shared GoTrue may still allow only the default app port. Carry its
      // exchange result back to the test origin and preserve the original next path.
      for (const key of ['code', 'error', 'error_description']) {
        const value = returned.searchParams.get(key);
        if (value) requested.searchParams.set(key, value);
      }
      if (!requested.searchParams.has('code') && !requested.searchParams.has('error'))
        throw new Error('Local Auth did not return a PKCE result');
      await page.goto(requested.href);
    });
  },
});

export { expect };
