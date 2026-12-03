import { describe, expect, it } from 'vitest';
import { ref, type Ref } from 'vue';
import { authGuard } from '../src/modules/auth/application/auth-guard.js';

const mk = (user: null | { id: string }, whenReady = () => Promise.resolve()) =>
  authGuard({ user: ref(user), whenReady });

describe('authGuard', () => {
  it('redirects anonymous users to sign-in with a redirect back', async () => {
    await expect(
      mk(null)({ path: '/settings', fullPath: '/settings', meta: {} } as never, {} as never),
    ).resolves.toEqual({ name: 'sign-in', query: { redirect: '/settings' } });
  });
  it('lets public routes through and signed-in users everywhere', async () => {
    await expect(
      mk(null)(
        { path: '/sign-in', fullPath: '/sign-in', meta: { public: true } } as never,
        {} as never,
      ),
    ).resolves.toBe(true);
    await expect(
      mk({ id: 'u' })({ path: '/', fullPath: '/', meta: {} } as never, {} as never),
    ).resolves.toBe(true);
  });
  it('sends signed-in users away from sign-in', async () => {
    await expect(
      mk({ id: 'u' })(
        {
          path: '/sign-in',
          fullPath: '/sign-in',
          query: {},
          meta: { public: true },
          name: 'sign-in',
        } as never,
        {} as never,
      ),
    ).resolves.toBe('/');
  });

  /*
   * A tab left on sign-in after the session lapsed carries where the person
   * was. Signed in elsewhere meanwhile, a reload of it is the way back.
   */
  it('sends a signed-in person on sign-in back where the redirect says', async () => {
    const signIn = (redirect: string) =>
      mk({ id: 'u' })(
        {
          path: '/sign-in',
          fullPath: `/sign-in?redirect=${encodeURIComponent(redirect)}`,
          query: { redirect },
          meta: { public: true },
          name: 'sign-in',
        } as never,
        {} as never,
      );

    // A string, not `{ path }`: the router reads a query only out of a whole address.
    await expect(signIn('/accounts?view=all')).resolves.toBe('/accounts?view=all');
    // Only a path inside the app: anything else is the home screen.
    await expect(signIn('//evil.test')).resolves.toBe('/');
  });

  /*
   * The guard runs before the stored session has been read — that is the whole
   * point of installing it ahead of the router. Deciding on the empty ref it
   * sees at that moment would bounce a signed-in person to sign-in on every
   * cold start.
   */
  it('waits for the stored session instead of deciding on an empty one', async () => {
    const user: Ref<{ id: string } | null> = ref(null);
    const guard = authGuard({
      user,
      whenReady: async () => {
        await Promise.resolve();
        user.value = { id: 'u' };
      },
    });

    await expect(guard({ path: '/', fullPath: '/', meta: {} } as never, {} as never)).resolves.toBe(
      true,
    );
  });
});
