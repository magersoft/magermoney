import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { AuthChangeEvent } from '@supabase/supabase-js';

/**
 * The auth SDK reports every end of a session the same way — `SIGNED_OUT`, no
 * session, no reason (`auth-sign-out-events.test.ts`). Only the app knows when
 * the person pressed "Sign out". That, and nothing else, clears the device.
 */

type Listener = (event: AuthChangeEvent, session: unknown) => void;
const auth = vi.hoisted(() => ({
  listener: undefined as ((event: string, session: unknown) => void) | undefined,
  session: null as unknown,
}));
const signOut = vi.fn(async () => {
  auth.listener?.('SIGNED_OUT', null);
  return { error: null };
});
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      signOut,
      getSession: async () => ({ data: { session: auth.session } }),
      onAuthStateChange: (listener: Listener) => {
        auth.listener = listener as (event: string, session: unknown) => void;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
    },
  }),
}));

const { persister, queryClient } = await import('../src/app/query.js');
const { useSession } = await import('../src/modules/auth/application/use-session.js');
const { useSessionStore } = await import('../src/modules/auth/infrastructure/session-store.js');
const { SIGN_OUT_CHANNEL } = await import('../src/modules/auth/infrastructure/sign-out-channel.js');
const { UNSAVED_KEY } = await import('../src/shared/api/unsaved-writes.js');

const OWNER = '99999999-9999-4999-8999-999999999999';
const signedInAs = (id: string) => ({ user: { id, email: null }, access_token: 'token' });

/** What the device holds for the person: an unsaved write, and a write waiting to go out. */
function holding(): void {
  queryClient.setQueryData(UNSAVED_KEY, [{ id: 'w', variables: { ownerId: OWNER } }]);
  void queryClient
    .getMutationCache()
    .build(queryClient, { mutationFn: () => new Promise(() => undefined) })
    .execute({ ownerId: OWNER })
    .catch(() => undefined);
}

describe('the end of a session', () => {
  let removeClient: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    setActivePinia(createPinia());
    auth.session = signedInAs(OWNER);
    removeClient = vi.spyOn(persister, 'removeClient').mockResolvedValue(undefined);
    await useSessionStore().init();
    holding();
  });

  afterEach(() => {
    queryClient.clear();
    vi.restoreAllMocks();
  });

  it('when the session lapses, leaves the person’s writes and unsaved list on the device', async () => {
    expect(useSessionStore().user?.id).toBe(OWNER);

    auth.listener?.('SIGNED_OUT', null);
    await new Promise((r) => setTimeout(r, 0));

    expect(useSessionStore().user).toBeNull();
    expect(queryClient.getQueryData(UNSAVED_KEY)).toHaveLength(1);
    expect(queryClient.getMutationCache().getAll()).toHaveLength(1);
    expect(removeClient).not.toHaveBeenCalled();
  });

  it('when the person signs out, clears all of it', async () => {
    await useSession().signOut();

    expect(signOut).toHaveBeenCalledOnce();
    expect(useSessionStore().user).toBeNull();
    expect(queryClient.getQueryData(UNSAVED_KEY)).toBeUndefined();
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
    expect(removeClient).toHaveBeenCalled();
  });

  it('when the person signs out in another tab, clears this one too', async () => {
    // Another tab hears this tab's SDK say SIGNED_OUT — and, from the app, that it was the person.
    auth.listener?.('SIGNED_OUT', null);
    const otherTab = new BroadcastChannel(SIGN_OUT_CHANNEL);
    otherTab.postMessage('signed-out');
    otherTab.close();

    await vi.waitFor(() => expect(removeClient).toHaveBeenCalled());
    expect(queryClient.getQueryData(UNSAVED_KEY)).toBeUndefined();
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
  });

  it('tells the other tabs when the person signs out here', async () => {
    const heard = vi.fn();
    const otherTab = new BroadcastChannel(SIGN_OUT_CHANNEL);
    otherTab.onmessage = heard;

    await useSession().signOut();

    await vi.waitFor(() => expect(heard).toHaveBeenCalledOnce());
    otherTab.close();
  });
});
