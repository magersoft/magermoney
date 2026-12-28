import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Caught } from '@/shared/errors/caught';

/** A page of its own: the listeners of the one before must not hear this one. */
async function page(dsn = 'http://key@localhost:1/1') {
  vi.resetModules();
  vi.stubEnv('VITE_SENTRY_DSN', dsn);
  return import('@/shared/errors/caught');
}
const listeners: [string, EventListenerOrEventListenerObject][] = [];
beforeEach(() => {
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation(
    (type: string, on: EventListenerOrEventListenerObject, options?: unknown) => {
      listeners.push([type, on]);
      add(type, on, options as AddEventListenerOptions);
    },
  );
});
afterEach(() => {
  for (const [type, on] of listeners.splice(0)) window.removeEventListener(type, on);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
const uncaught = (error: unknown) => window.dispatchEvent(new ErrorEvent('error', { error }));

it('keeps the first errors of a start until somebody takes them, ten at most', async () => {
  const { caught, takeCaught } = await page();
  for (let i = 0; i < 50; i++) caught(new Error(String(i)));
  const taken: Caught[] = [];
  takeCaught((one) => taken.push(one));
  expect(taken.map(({ error }) => (error as Error).message)).toEqual([...'0123456789']);
  caught(new Error('later'), 'Could not restore the session');
  expect(taken.at(-1)).toMatchObject({ message: 'Could not restore the session' });
});

it('notes the moment and the screen of the error, not of the report', async () => {
  const { caught, seen, takeCaught } = await page();
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  caught(new Error('before the app knows anything'));
  seen.route = () => '/accounts/:id';
  seen.closed = () => false;
  vi.mocked(Date.now).mockReturnValue(2000);
  caught(new Error('on a screen'));
  seen.route = () => '/plan';
  const taken: Caught[] = [];
  takeCaught((one) => taken.push(one));
  expect(taken).toMatchObject([
    { at: 1000, route: undefined, closed: true },
    { at: 2000, route: '/accounts/:id', closed: false },
  ]);
});

it('hears what nobody caught, and says that it may be another’s', async () => {
  const { takeCaught } = await page();
  const taken: Caught[] = [];
  takeCaught((one) => taken.push(one));
  const [thrown, rejected] = [new Error('thrown'), new Error('rejected')];
  uncaught(thrown);
  // The page of a script from elsewhere, and the notice about ResizeObserver, bring no error.
  uncaught(null);
  window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: rejected }));
  expect(taken).toMatchObject([
    { error: thrown, loose: true },
    { error: rejected, loose: true },
  ]);
});

it('does nothing at all without the address of the service', async () => {
  const { caught, takeCaught } = await page('');
  expect(listeners).toEqual([]);
  caught(new Error('x'));
  const taken: Caught[] = [];
  takeCaught((one) => taken.push(one));
  expect(taken).toEqual([]);
});

it('forgets everything once nobody is going to take it', async () => {
  const { caught, takeCaught } = await page();
  caught(new Error('x'));
  takeCaught(() => undefined);
  const taken: Caught[] = [];
  takeCaught((one) => taken.push(one));
  expect(taken).toEqual([]);
});
