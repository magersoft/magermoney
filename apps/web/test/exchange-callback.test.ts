import { describe, expect, it, vi } from 'vitest';
import { exchangeCallback } from '../src/modules/auth/application/exchange-callback';

type Exchange = NonNullable<Parameters<typeof exchangeCallback>[1]>;
const clientWith = (exchange: ReturnType<Exchange>['auth']['exchangeCodeForSession']) => () => ({
  auth: { exchangeCodeForSession: exchange },
});
const none = { data: { session: null } };

describe('exchangeCallback', () => {
  it('passes the bare code from the URL, never the whole URL', async () => {
    const exchange = vi.fn(async () => ({ ...none, error: null }));
    const result = await exchangeCallback(
      new URL('https://app.test/auth/callback?code=abc-123&redirect=%2Fsettings'),
      clientWith(exchange),
    );
    expect(result.isOk()).toBe(true);
    expect(exchange).toHaveBeenCalledWith('abc-123');
  });

  it('reports a provider refusal without calling the exchange', async () => {
    const exchange = vi.fn(async () => ({ ...none, error: null }));
    const result = await exchangeCallback(
      new URL('https://app.test/auth/callback?error=access_denied&error_description=User+refused'),
      clientWith(exchange),
    );
    expect(result._unsafeUnwrapErr()).toBe('User refused');
    expect(exchange).not.toHaveBeenCalled();
  });

  it('fails when there is no code', async () => {
    const result = await exchangeCallback(
      new URL('https://app.test/auth/callback'),
      clientWith(vi.fn()),
    );
    expect(result._unsafeUnwrapErr()).toBe('missing code');
  });

  it('surfaces the GoTrue error message', async () => {
    const result = await exchangeCallback(
      new URL('https://app.test/auth/callback?code=x'),
      clientWith(async () => ({ ...none, error: { message: 'invalid flow state' } })),
    );
    expect(result._unsafeUnwrapErr()).toBe('invalid flow state');
  });

  it('says whose new session the code made, without its token', async () => {
    const token = ['x', btoa(JSON.stringify({ sub: 'u', session_id: 's' })), 'x'].join('.');
    const session = { user: { id: 'u' }, access_token: token };
    const result = await exchangeCallback(
      new URL('https://app.test/auth/callback?code=x'),
      clientWith(async () => ({ data: { session }, error: null })),
    );
    expect(result._unsafeUnwrap()).toEqual({ owner: 'u', sessionId: 's' });
  });

  it('fails instead of waiting forever when the device cannot store the session', async () => {
    const result = await exchangeCallback(
      new URL('https://app.test/auth/callback?code=x'),
      clientWith(async () => {
        throw new DOMException('full', 'QuotaExceededError');
      }),
    );
    expect(result.isErr()).toBe(true);
  });
});
