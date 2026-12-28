import { expect, it, vi } from 'vitest';
import { startRouting } from '@/app/start-routing';

vi.mock('@/app/start-routing', { spy: true });
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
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
  document.body.innerHTML =
    '<link rel="stylesheet" media="print"><div id="slow-start"></div><div id="app"></div>';
  history.replaceState(null, '', '/accounts');
  await import('@/app/main');
  // Nothing is drawn before the styles are here, and until then the page keeps its own word.
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(document.querySelector('[role=alert]')).toBeNull();
  expect(document.getElementById('slow-start')).not.toBeNull();
  document.querySelector('link')!.dispatchEvent(new Event('load'));
  await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toBeTruthy());
  expect(document.querySelector('main button')).not.toBeNull();
  expect(document.getElementById('slow-start')).toBeNull();
  expect(startRouting).not.toHaveBeenCalled();
  expect(location.pathname).toBe('/accounts');
});
