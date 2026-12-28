import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { onlineManager } from '@tanstack/vue-query';
import { PARKED_OFFLINE } from '../src/shared/api/offline-write.js';

const signOut = vi.fn(async () => ({ error: null }));
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({ auth: { signOut, onAuthStateChange: vi.fn(), getSession: vi.fn() } }),
}));

// Importing the cache owners is what registers their cleanups, so this is also
// the assertion that the wiring exists.
const { persister, queryClient } = await import('../src/app/query.js');
const { CACHE_OWNER_KEY } = await import('../src/shared/api/cache-owner.js');
const { useSession } = await import('../src/modules/auth/application/use-session.js');
const { resetDisplayCurrency } =
  await import('../src/modules/rates/application/use-display-currency.js');
const { clearClientCaches, forgetPreviousAccount } =
  await import('../src/shared/cache/client-caches.js');

describe('signing out on a shared device', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    // Mounted first, always: only a mounted client resumes what it restored,
    // and `afterEach` unmounts whatever `beforeEach` mounted.
    queryClient.mount();
  });

  afterEach(() => {
    onlineManager.setOnline(true);
    vi.restoreAllMocks();
    queryClient.unmount();
  });

  it('drops the query cache, its stored copy, the API cache and the display currency', async () => {
    queryClient.setQueryData(['rates', 'previous-account'], { EUR: '1.16' });
    localStorage.setItem('displayCurrency', 'RUB');

    const removeClient = vi.spyOn(persister, 'removeClient').mockResolvedValue(undefined);
    const del = vi.fn(async () => true);
    vi.stubGlobal('caches', { delete: del });

    await useSession().signOut();

    expect(signOut).toHaveBeenCalledOnce();
    expect(queryClient.getQueryData(['rates', 'previous-account'])).toBeUndefined();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(removeClient).toHaveBeenCalledOnce();
    expect(del).toHaveBeenCalledWith('api');
    expect(localStorage.getItem('displayCurrency')).toBeNull();

    vi.unstubAllGlobals();
    removeClient.mockRestore();
  });

  it('names the person to the stored cache only when they signed out in this tab', async () => {
    const signsOut = vi.spyOn(persister.shared, 'signsOut');
    const removeClient = vi.spyOn(persister, 'removeClient').mockResolvedValue(undefined);

    queryClient.setQueryData(CACHE_OWNER_KEY, 'me');
    await clearClientCaches(false);
    expect(removeClient).toHaveBeenCalledOnce();
    expect(signsOut).not.toHaveBeenCalled();

    queryClient.setQueryData(CACHE_OWNER_KEY, 'me');
    await useSession().signOut();
    expect(signsOut.mock.calls).toEqual([['me']]);
    expect(signsOut.mock.invocationCallOrder[0]).toBeLessThan(
      removeClient.mock.invocationCallOrder[1]!,
    );
  });

  it('drops the writes that were still waiting for a connection', async () => {
    // They belong to the account that is leaving: replayed under the next
    // person's token they would write into someone else's journal.
    onlineManager.setOnline(false);
    void queryClient
      .getMutationCache()
      .build(queryClient, {
        // A write in the offline queue: only those wait for the connection.
        ...PARKED_OFFLINE,
        mutationFn: async () => {
          throw new TypeError('Failed to fetch');
        },
      })
      .execute(undefined)
      .catch(() => undefined);
    for (let i = 0; i < 400 && !queryClient.getMutationCache().getAll()[0]?.state.isPaused; i++)
      await new Promise((r) => setTimeout(r, 10));
    expect(queryClient.getMutationCache().getAll()[0]?.state.isPaused).toBe(true);

    vi.spyOn(persister, 'removeClient').mockResolvedValue(undefined);
    await useSession().signOut();

    expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
  });

  it('forgets the display currency singleton so the next account re-picks it', () => {
    localStorage.setItem('displayCurrency', 'RUB');
    resetDisplayCurrency();
    expect(localStorage.getItem('displayCurrency')).toBeNull();
  });
});

/*
 * A session that lapses clears nothing (ADR 0011). When someone else then signs
 * in, the query cache is emptied of the previous account by `claimCache`; what
 * lives outside it is cleared too. The obsolete bucket may survive (ADR 0028).
 */
describe('another account taking the device without a sign-out', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    queryClient.clear();
  });

  it('drops the API cache and the display currency, and leaves the query cache to the claim', async () => {
    queryClient.setQueryData(['offline', 'unsaved'], [{ id: 'w', variables: { ownerId: 'x' } }]);
    localStorage.setItem('displayCurrency', 'RUB');
    const removeClient = vi.spyOn(persister, 'removeClient').mockResolvedValue(undefined);
    const del = vi.fn(async () => true);
    vi.stubGlobal('caches', { delete: del });

    await forgetPreviousAccount();

    expect(del).toHaveBeenCalledWith('api');
    expect(localStorage.getItem('displayCurrency')).toBeNull();
    expect(queryClient.getQueryData(['offline', 'unsaved'])).toHaveLength(1);
    expect(removeClient).not.toHaveBeenCalled();
  });
});
