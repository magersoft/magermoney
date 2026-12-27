import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const signInWithOAuth = vi.hoisted(() => vi.fn());
vi.mock('../src/modules/auth/infrastructure/supabase.js', () => ({
  supabase: () => ({ auth: { signInWithOAuth } }),
}));
const { useSession } = await import('../src/modules/auth/application/use-session.js');

const other = () => ({ location: { href: '' }, opener: window as unknown, close: vi.fn() });
const skipsRedirect = () => signInWithOAuth.mock.lastCall![0].options.skipBrowserRedirect;

beforeEach(() => {
  setActivePinia(createPinia());
  signInWithOAuth.mockResolvedValue({ data: { url: 'http://google.test/' }, error: null });
});
afterEach(() => vi.restoreAllMocks());

it('leaves the tab for Google as a rule', async () => {
  const open = vi.spyOn(window, 'open');
  await useSession().signInWithGoogle('/accounts');
  expect(open).not.toHaveBeenCalled();
  expect(skipsRedirect()).toBe(false);
});

it('opens Google in another tab when this one has to stay', async () => {
  const tab = other();
  vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
  await useSession().signInWithGoogle('/accounts', true);
  expect(skipsRedirect()).toBe(true);
  expect(tab.location.href).toBe('http://google.test/');
  expect(tab.opener).toBeNull();
});

it('goes the usual way when the browser opens no other tab', async () => {
  vi.spyOn(window, 'open').mockReturnValue(null);
  await useSession().signInWithGoogle('/accounts', true);
  expect(skipsRedirect()).toBe(false);
});

it('closes the empty tab when the provider refuses', async () => {
  const tab = other();
  vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
  signInWithOAuth.mockResolvedValue({ data: { url: null }, error: new Error('No') });
  await expect(useSession().signInWithGoogle('/accounts', true)).rejects.toThrow('No');
  expect(tab.close).toHaveBeenCalledOnce();
});
