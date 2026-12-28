import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, inject, ref, watch, type Ref } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { said } from './fixtures/toasts';
import { flushPromises } from '@vue/test-utils';
import type { Session } from '../src/modules/auth/application/use-session.js';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@magermoney/ui', async (actual) => ({
  ...(await actual<typeof import('@magermoney/ui')>()),
  useToast: () => ({ toast }),
}));
beforeEach(() => toast.mockClear());

const { startRouting } = await import('../src/app/start-routing.js');
const { SHOWN_ACCOUNT_KEY } = await import('../src/app/follow-session.js');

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
  /** Someone else's session found where this tab's person was, with nobody in between. */
  switchTo(id: string): void;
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
    switchTo: (who) => {
      user.value = { id: who, email: `${who}@example.com` };
    },
  };
}

interface Routed {
  router: Router;
  /** Whose app the screen is built for, as the app reads it. */
  shown: Ref<string | null>;
  /** Every value `shown` took, in order, from the moment routing started. */
  shownHistory: (string | null)[];
}

async function routedWith(at: string, s: FakeSession): Promise<Routed> {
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
  const app = createApp(root);
  await startRouting(app, router, s.session);
  const shown = app.runWithContext(() => inject(SHOWN_ACCOUNT_KEY))!;
  const shownHistory = [shown.value];
  watch(shown, (v) => void shownHistory.push(v), { flush: 'sync' });
  return { router, shown, shownHistory };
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

  it.each(['a', 'b'])('handles a return as %s while sign-in is still opening', async (owner) => {
    const s = fakeSession('a');
    const { router, shown, shownHistory } = await routedWith('/accounts?view=all', s);
    /** Where each app was built. */
    const built: string[] = [];
    watch(shown, (id) => id && built.push(`${id} ${router.currentRoute.value.path}`), {
      flush: 'sync',
    });
    const pending = Promise.withResolvers<void>();
    router.beforeResolve((to) => (to.name === 'sign-in' ? pending.promise : undefined));
    s.lapse();
    await flushPromises();
    expect(where(router).name).toBe('accounts');
    s.signIn(owner);
    await flushPromises();
    pending.resolve();
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(owner === 'a' ? '/accounts?view=all' : '/');
    expect(shown.value).toBe(owner);
    expect(shownHistory).toEqual(['a', null, owner]);
    // Not over the screen the other person left: it is somebody's address.
    if (owner === 'b') expect(built).not.toContain('b /accounts');
  });

  it('marks the sign-in as begun for a PIN reset, that time only', async () => {
    const s = fakeSession('u');
    const history = createMemoryHistory();
    history.replace('/accounts');
    const router = createRouter({
      history,
      routes: [
        { path: '/accounts', component: blank },
        { path: '/sign-in', name: 'sign-in', component: blank, meta: { public: true } },
      ],
    });
    const ids = ['intent'];
    await startRouting(createApp(root), router, s.session, undefined, () => ids.pop());

    s.lapse();
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ redirect: '/accounts', reset: 'intent' });

    s.signIn();
    await flushPromises();
    s.lapse();
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ redirect: '/accounts' });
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

  it('takes someone else home, not to the screen the lapse took the previous person from', async () => {
    const s = fakeSession('a');
    const { router, shown } = await routedWith('/accounts?view=all', s);
    s.lapse();
    await flushPromises();
    expect(where(router).name).toBe('sign-in');

    s.signIn('b');
    await flushPromises();

    expect(router.currentRoute.value.fullPath).toBe('/');
    expect(shown.value).toBe('b');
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

describe('when someone else signs in while a screen is open', () => {
  it('takes the new person home and builds the app for them', async () => {
    const s = fakeSession('a');
    const { router, shown, shownHistory } = await routedWith('/accounts?view=all', s);
    expect(shown.value).toBe('a');

    s.switchTo('b');
    await flushPromises();

    expect(router.currentRoute.value.fullPath).toBe('/');
    expect(shown.value).toBe('b');
    // The previous person's app went first: nothing is built for b on a's screen.
    expect(shownHistory).toEqual(['a', null, 'b']);
    // The screen changed under the person, so it says whose it is now.
    expect(toast).toHaveBeenCalledTimes(1);
    expect(said(toast)[0]).toBe(
      'Теперь здесь аккаунт b@example.com. Экран прежнего аккаунта закрыли.',
    );
  });

  it('builds the app again in place when the person is already home', async () => {
    const s = fakeSession('a');
    const { router, shown, shownHistory } = await routedWith('/', s);

    s.switchTo('b');
    await flushPromises();

    expect(router.currentRoute.value.fullPath).toBe('/');
    expect(shown.value).toBe('b');
    expect(shownHistory).toEqual(['a', null, 'b']);
  });

  it('leaves the app alone when it is the same person with a fresh session', async () => {
    const s = fakeSession('a');
    const { router, shownHistory } = await routedWith('/accounts', s);

    s.switchTo('a');
    await flushPromises();

    expect(router.currentRoute.value.fullPath).toBe('/accounts');
    expect(shownHistory).toEqual(['a']);
    expect(toast).not.toHaveBeenCalled();
  });

  it('leaves a public screen to its own leaving', async () => {
    // The callback that made b's session takes b where the link said.
    const s = fakeSession('a');
    const { router, shown } = await routedWith('/auth/callback?redirect=%2Faccounts', s);

    s.switchTo('b');
    await flushPromises();

    expect(router.currentRoute.value.name).toBe('auth-callback');
    expect(shown.value).toBe('b');
    expect(toast).not.toHaveBeenCalled();
  });

  it('takes the app away with the session, and builds one for whoever signs in, without a word', async () => {
    const s = fakeSession('a');
    const { router, shown, shownHistory } = await routedWith('/accounts', s);
    // A form's question on its way out has nobody to answer it: the app goes before the move.
    const during: (string | null)[] = [];
    router.beforeEach(() => void during.push(shown.value));

    s.lapse();
    await flushPromises();

    expect(router.currentRoute.value.name).toBe('sign-in');
    expect(during).toEqual([null]);

    // Someone else signs in from there: their app is built on the screen sign-in leads to.
    s.signIn('b');
    await flushPromises();
    expect(shown.value).toBe('b');
    expect(shownHistory).toEqual(['a', null, 'b']);
    // Signing in is what the person did; nothing changed under them.
    expect(toast).not.toHaveBeenCalled();
  });
});
