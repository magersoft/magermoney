import { expect, it, vi } from 'vitest';
import { startRouting } from '@/app/start-routing';

vi.mock('@/app/start-routing', { spy: true });
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  }),
}));

it('shows storage recovery before a missing cache owner can send the person to sign-in', async () => {
  vi.stubGlobal('indexedDB', {
    open: () => {
      throw new DOMException('Denied', 'SecurityError');
    },
  });
  document.body.innerHTML = '<div id="app"></div>';
  history.replaceState(null, '', '/accounts');
  await import('@/app/main');
  await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toBeTruthy());
  expect(document.querySelector('main button')).not.toBeNull();
  expect(startRouting).not.toHaveBeenCalled();
  expect(location.pathname).toBe('/accounts');
});
