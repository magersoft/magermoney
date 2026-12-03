import { describe, expect, it } from 'vitest';
import { createApp, h, ref } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { flushPromises } from '@vue/test-utils';
import type { Session } from '../src/modules/auth/application/use-session.js';
import { startRouting } from '../src/app/start-routing.js';

/**
 * The router follows the session while a screen is open, not only when the
 * person navigates: a session that lapses takes them to sign-in at once, and
 * signing in (on another tab, from the e-mailed link) brings them back.
 */

const blank = { render: () => h('i') };
const root = { render: () => h('div') };

interface FakeSession {
  session: Session;
  /** The session lapsing: nobody is signed in, and not because the person said so. */
  lapse(): void;
  /** The person signing out themselves: nobody is signed in, and no lapse. */
  signOut(): void;
  signIn(id?: string): void;
}

function fakeSession(id: string | null): FakeSession {
  const user = ref<{ id: string; email: string | null } | null>(id ? { id, email: null } : null);
  const lapsed = ref(false);
  const session = {
    user,
    lapsed,
    ready: ref(true),
    whenReady: () => Promise.resolve(),
  } as unknown as Session;
  return {
    session,
    lapse: () => {
      user.value = null;
      lapsed.value = true;
    },
    signOut: () => {
      user.value = null;
    },
    signIn: (who = 'u') => {
      user.value = { id: who, email: null };
      lapsed.value = false;
    },
  };
}

async function routedAt(at: string, s: FakeSession): Promise<Router> {
  const history = createMemoryHistory();
  history.replace(at);
  const router = createRouter({
    history,
    routes: [
      { path: '/', name: 'home', component: blank },
      { path: '/accounts', name: 'accounts', component: blank },
      { path: '/sign-in', name: 'sign-in', component: blank, meta: { public: true } },
      { path: '/auth/callback', name: 'auth-callback', component: blank, meta: { public: true } },
    ],
  });
  await startRouting(createApp(root), router, s.session);
  return router;
}

const where = (router: Router) => ({
  name: router.currentRoute.value.name,
  redirect: router.currentRoute.value.query.redirect,
});

describe('when the session lapses with a screen open', () => {
  it('takes the person to sign-in, carrying the screen they were on', async () => {
    const s = fakeSession('u');
    const router = await routedAt('/accounts?view=all', s);
    expect(where(router).name).toBe('accounts');

    s.lapse();
    await flushPromises();

    expect(where(router)).toEqual({ name: 'sign-in', redirect: '/accounts?view=all' });
  });

  it('leaves a public screen where it is', async () => {
    const s = fakeSession('u');
    const router = await routedAt('/auth/callback', s);

    s.lapse();
    await flushPromises();

    expect(where(router).name).toBe('auth-callback');
  });

  it('leaves the navigation to the screen when the person signed out themselves', async () => {
    // Settings goes to sign-in on its own, with no screen to come back to.
    const s = fakeSession('u');
    const router = await routedAt('/accounts', s);

    s.signOut();
    await flushPromises();

    expect(where(router).name).toBe('accounts');
  });
});

describe('when someone signs in while sign-in is open', () => {
  it('brings the person back to the screen the lapse took them from', async () => {
    const s = fakeSession('u');
    const router = await routedAt('/accounts?view=all', s);
    s.lapse();
    await flushPromises();
    expect(where(router).name).toBe('sign-in');

    // The e-mailed link was opened in another tab; this one hears the session arrive.
    s.signIn();
    await flushPromises();

    expect(router.currentRoute.value.fullPath).toBe('/accounts?view=all');
  });

  it('goes home when there is nowhere safe to go back to', async () => {
    const s = fakeSession(null);
    const router = await routedAt(`/sign-in?redirect=${encodeURIComponent('//evil.test')}`, s);
    expect(where(router).name).toBe('sign-in');

    s.signIn();
    await flushPromises();

    expect(router.currentRoute.value.fullPath).toBe('/');
  });

  it('leaves any other screen to do its own leaving', async () => {
    // The callback exchanges the code and goes on by itself.
    const s = fakeSession(null);
    const router = await routedAt('/auth/callback?redirect=%2Faccounts', s);

    s.signIn();
    await flushPromises();

    expect(where(router).name).toBe('auth-callback');
  });
});
