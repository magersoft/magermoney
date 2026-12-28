import { expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { testBinding } from './fixtures/privacy';
import { CACHE_OWNER_KEY } from '@/shared/api/cache-owner';
import { PARKED_OFFLINE } from '@/shared/api/offline-write';
import { privacyStorage } from '@/shared/privacy';
import { bindPrivacy } from '@/app/privacy';
import { queryClient, sendInTurns } from '@/app/query';

vi.mock('@/app/privacy', { spy: true });
vi.mock('@/app/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/query')>()),
  cacheRestored: Promise.resolve(),
  clientPersister: undefined,
  sendInTurns: vi.fn(() => vi.fn()),
}));
vi.mock('@/app/router', async () => {
  const { createMemoryHistory, createRouter } = await import('vue-router');
  return {
    router: createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { render: () => null } }],
    }),
  };
});
vi.mock('@/app/AccountApp.vue', async () => {
  const { h } = await import('vue');
  return { default: { render: () => h('input', { id: 'draft' }) } };
});
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  }),
}));

it('mounts only after reading the lock, keeps local writes parked and preserves an unprotected draft on wake', async () => {
  const owner = crypto.randomUUID();
  localStorage.setItem(
    'sb-127-auth-token',
    JSON.stringify({
      user: { id: owner },
      refresh_token: 'fixture',
      expires_at: 1,
      access_token: [
        'x',
        btoa(JSON.stringify({ sub: owner, session_id: crypto.randomUUID(), exp: 1 })),
        'x',
      ].join('.'),
    }),
  );
  queryClient.setQueryData(CACHE_OWNER_KEY, owner);
  const read = vi
    .spyOn(privacyStorage, 'get')
    .mockRejectedValueOnce(new Error('blocked'))
    .mockResolvedValue(undefined);
  document.body.innerHTML = '<div id="app"></div>';
  await import('@/app/main');
  await vi.waitFor(() => expect(document.querySelector('[data-v-app]')).not.toBeNull());
  const privacy = vi.mocked(bindPrivacy).mock.results[0]!.value;
  expect(privacy.failed.value).toBe(true);
  expect(document.querySelector('#draft')).toBeNull();
  const send = vi.fn();
  const m = queryClient
    .getMutationCache()
    .build(queryClient, { ...PARKED_OFFLINE, mutationKey: ['test'], mutationFn: send });
  void m.execute({ ownerId: owner });
  await nextTick();
  expect(vi.mocked(sendInTurns).mock.calls[0]![3]()).toBeNull();
  expect(m.state.isPaused).toBe(true);
  expect(send).not.toHaveBeenCalled();
  expect(document.querySelector('[role=alert]')?.textContent).toBeTruthy();
  document.querySelector<HTMLButtonElement>('main button')!.click();
  await vi.waitFor(() => expect(document.querySelector('#draft')).not.toBeNull());
  const draft = document.querySelector<HTMLInputElement>('#draft')!;
  draft.value = 'draft';
  read.mockRejectedValueOnce(new Error('blocked'));
  await privacy.resume();
  await nextTick();
  expect(document.querySelector('#draft')).toBe(draft);
  expect(draft.value).toBe('draft');
  read.mockResolvedValue({
    version: 1,
    owner,
    revision: 1,
    hidden: false,
    hideGeneration: 0,
    binding: testBinding(),
  });
  await privacy.resume();
  expect(document.querySelector('#draft')).toBeNull();
  expect(await privacy.unlock(async () => true)).toBe(true);
  await nextTick();
  expect(document.querySelector('#draft')).not.toBeNull();
  // An open tab reads twice on waking: at once, and again when the session is known.
  read.mockRejectedValueOnce(new Error('blocked')).mockRejectedValueOnce(new Error('blocked'));
  await privacy.resume();
  await nextTick();
  expect(document.querySelector('#draft')).toBeNull();
  expect(document.querySelector('[role=alert]')?.textContent).toBeTruthy();
  privacy.dispose();
  queryClient.clear();
  localStorage.clear();
});
