import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';
import type { Session } from '@supabase/supabase-js';
import {
  client,
  createLocalUser,
  deleteLocalUser,
  signIn,
  storageState,
} from '../support/demo-user';
import { localEnvironment, previewDirectory } from '../support/environment';

type Environment = ReturnType<typeof localEnvironment>;

async function localGet(url: string, headers?: HeadersInit) {
  return fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(5_000) });
}

type Person = Awaited<ReturnType<typeof createLocalUser>> & {
  session: () => Promise<Session>;
  openSession: (page: Page) => Promise<void>;
  api: (method: string, path: string, body?: unknown) => Promise<Response>;
  createAccount: (name: string) => Promise<{ id: string; name: string }>;
};

export const test = base.extend<
  {
    person: Person;
    otherTab: (path: string) => Promise<Page>;
    whileOffline: (run: () => Promise<void>) => Promise<void>;
    followMagicLink: (link: string) => Promise<void>;
    privateErrors: void;
  },
  { environment: Environment }
>({
  privateErrors: [
    async ({}, use, info) => {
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
  environment: [
    async ({}, use) => {
      const environment = localEnvironment();
      const { api, auth, web, anonKey } = environment;
      const [health, settings, worker] = await Promise.all([
        localGet(api + '/health', { Origin: web }),
        localGet(auth + '/auth/v1/settings', { apikey: anonKey }),
        localGet(web + '/sw.js'),
      ]);
      if (
        !health.ok ||
        health.headers.get('access-control-allow-origin') !== web ||
        (await health.json()).ok !== true
      )
        throw new Error('Local API preflight failed');
      if (!settings.ok || (await settings.json()).external?.email !== true)
        throw new Error('Local Auth preflight failed');
      if (!worker.ok || !(await worker.text()).includes('precacheAndRoute'))
        throw new Error('Built PWA service worker missing');
      // Preview serves this directory from the current checkout. Reject an old
      // build with different endpoints or Auth credentials before making a user.
      const assets = join(previewDirectory(), 'assets');
      const chunks = (await readdir(assets)).filter((file) => file.endsWith('.js'));
      const scripts = await Promise.all(chunks.map((file) => readFile(join(assets, file), 'utf8')));
      for (const value of [api, auth, anonKey]) {
        if (!scripts.some((script) => script.includes(JSON.stringify(value)))) {
          throw new Error('The PWA build does not match the local test environment');
        }
      }
      await use(environment);
    },
    { scope: 'worker', auto: true },
  ],
  person: async ({ environment }, use) => {
    const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
    const user = await createLocalUser(admin, process.env.E2E_EMAIL_PREFIX ?? 'task-114-');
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
      await use({
        ...user,
        session,
        api,
        openSession: async (page) => {
          if (new URL(page.url()).origin !== environment.web)
            throw new Error('Page must be on the local PWA origin');
          const origin = storageState(await session()).origins[0]!;
          await page.evaluate(
            ({ name, value }) => localStorage.setItem(name, value),
            origin.localStorage[0]!,
          );
        },
        createAccount: async (name) => {
          const res = await api('POST', '/accounts', {
            name,
            bank: 'PWA test provider',
            country: 'PT',
            currency: 'USD',
            kind: 'bank_account',
            openingBalance: { amount: '734.29' },
          });
          return res.json();
        },
      });
    } finally {
      await deleteLocalUser(admin, user.id);
    }
  },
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
