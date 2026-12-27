import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onlineManager } from '@tanstack/vue-query';
import { ErrorDtoSchema } from '@magermoney/contracts';
import {
  ApiError,
  NotSentError,
  OwnerNotSignedInError,
  createApiClient,
  isNetworkFailure,
  isSessionLost,
  listOf,
  parse,
  sendAs,
} from '../src/shared/api/client.js';

/**
 * A write names the account that made it, and the token comes from the session
 * store every tab on the device shares. The client puts the two together: a
 * write leaves the device only with a token issued to its owner.
 */

const A = '99999999-9999-4999-8999-999999999999';
const B = '88888888-8888-4888-8888-888888888888';

const base64url = (value: string) =>
  btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jwt = (claims: object) =>
  [base64url('{"alg":"HS256","typ":"JWT"}'), base64url(JSON.stringify(claims)), 'sig'].join('.');
const tokenOf = (sub: string) => jwt({ sub, role: 'authenticated' });

const network = vi.fn(async () => new Response('{}', { status: 200 }));
const sentWith = () =>
  network.mock.calls.map(([, init]: unknown[]) =>
    new Headers((init as RequestInit).headers).get('authorization'),
  );

beforeEach(() => {
  network.mockClear();
  vi.stubGlobal('fetch', network);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a request that names its owner', () => {
  it('goes with the owner’s token', async () => {
    const client = sendAs(
      createApiClient('http://api.test', async () => tokenOf(A)),
      A,
    );
    await client.fetch('/accounts/x/balances', { method: 'POST', body: '{}' });

    expect(sentWith()).toEqual([`Bearer ${tokenOf(A)}`]);
  });

  it.each([
    ['someone else’s', tokenOf(B)],
    ['no', null],
    ['a token that is not a JWT as its', 'not-a-jwt'],
    ['a JWT with no subject as its', jwt({ role: 'anon' })],
    ['a JWT whose payload is not JSON as its', `x.${base64url('nope')}.sig`],
  ])('never leaves the device with %s token', async (_what, token) => {
    const client = sendAs(
      createApiClient('http://api.test', async () => token),
      A,
    );

    await expect(client.fetch('/accounts/x/balances', { method: 'POST' })).rejects.toBeInstanceOf(
      OwnerNotSignedInError,
    );
    expect(network).not.toHaveBeenCalled();
  });

  it('never leaves the device when it names nobody', async () => {
    const client = sendAs(
      createApiClient('http://api.test', async () => tokenOf(A)),
      null,
    );

    await expect(client.fetch('/me', { method: 'PATCH' })).rejects.toBeInstanceOf(
      OwnerNotSignedInError,
    );
    expect(network).not.toHaveBeenCalled();
  });

  it('waits for its owner as a write waits for a lost session', () => {
    expect(isSessionLost(new OwnerNotSignedInError())).toBe(true);
  });
});

describe('a request that names no owner', () => {
  it('goes as the person the tab follows', async () => {
    const client = createApiClient(
      'http://api.test',
      async () => tokenOf(A),
      () => A,
    );
    await client.fetch('/expenses', { method: 'POST', body: '{}' });

    expect(sentWith()).toEqual([`Bearer ${tokenOf(A)}`]);
  });

  it('never leaves the device with someone else’s token', async () => {
    const client = createApiClient(
      'http://api.test',
      async () => tokenOf(B),
      () => A,
    );

    await expect(client.fetch('/expenses', { method: 'POST' })).rejects.toBeInstanceOf(
      OwnerNotSignedInError,
    );
    expect(network).not.toHaveBeenCalled();
  });

  it('goes as the person the tab followed when it was made, even if reading the token moves the tab on', async () => {
    let following = A;
    const client = createApiClient(
      'http://api.test',
      async () => {
        // What `getAccessToken` does when the device now holds B's session.
        following = B;
        return tokenOf(B);
      },
      () => following,
    );

    await expect(client.fetch('/expenses', { method: 'POST' })).rejects.toBeInstanceOf(
      OwnerNotSignedInError,
    );
    expect(network).not.toHaveBeenCalled();
  });

  it('goes with no token, as it always did, when the device has none to give', async () => {
    // Offline with an expired token the refresh fails and there is no token:
    // a request without one cannot go as anyone else, and its network failure
    // is what tells the screen it is offline.
    const client = createApiClient(
      'http://api.test',
      async () => null,
      () => A,
    );
    await client.fetch('/accounts', { method: 'GET' });

    expect(sentWith()).toEqual([null]);
  });

  it('goes with whatever token the device has while the tab follows nobody', async () => {
    const client = createApiClient('http://api.test', async () => tokenOf(B));
    await client.fetch('/accounts', { method: 'GET' });

    expect(sentWith()).toEqual([`Bearer ${tokenOf(B)}`]);
  });
});

describe('private reads', () => {
  const client = createApiClient('http://api.test', async () => tokenOf(A));

  it('bypasses the browser HTTP cache even if requested otherwise', async () => {
    await client.fetch('/accounts', { cache: 'force-cache' });
    expect(network).toHaveBeenCalledWith(
      'http://api.test/accounts',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('fails a read under a silent old worker, without blocking writes or a later retry', async () => {
    const serviceWorker = { controller: { postMessage: vi.fn() } };
    vi.stubGlobal('navigator', { serviceWorker });
    vi.useFakeTimers();
    try {
      const result = expect(client.fetch('/accounts')).rejects.toBeInstanceOf(TypeError);
      await vi.advanceTimersByTimeAsync(3000);
      await result;
      expect(network).not.toHaveBeenCalled();
      await client.fetch('/accounts', { method: 'POST' });
      expect(network).toHaveBeenCalledOnce();
      serviceWorker.controller = {
        postMessage: vi.fn((_message, [port]) => port.postMessage('shell-only')),
      };
      await client.fetch('/accounts', { method: 'get' });
      expect(network).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

it('rejects a reply other than the shell-only acknowledgement before sending a GET', async () => {
  const controller = { postMessage: vi.fn((_message, [port]) => port.postMessage('wrong')) };
  vi.stubGlobal('navigator', { serviceWorker: { controller } });
  const client = createApiClient('http://api.test', async () => tokenOf(A));
  await expect(client.fetch('/accounts')).rejects.toBeInstanceOf(TypeError);
  expect(controller.postMessage).toHaveBeenCalledOnce();
  expect(network).not.toHaveBeenCalled();
});

it('checks the controller again if it changed while reading the token', async () => {
  const controller = { postMessage: vi.fn((_message, [port]) => port.postMessage('shell-only')) };
  const serviceWorker = { controller };
  vi.stubGlobal('navigator', { serviceWorker });
  const getToken = vi.fn(async () => {
    serviceWorker.controller = { postMessage: vi.fn() };
    return tokenOf(A);
  });
  const client = createApiClient('http://api.test', getToken);
  await expect(client.fetch('/accounts')).rejects.toBeInstanceOf(TypeError);
  expect(getToken).toHaveBeenCalledOnce();
  expect(network).not.toHaveBeenCalled();
});

/* A server older or newer than the page may count other places: what they were is lost, why it refused is not. */
describe('a refusal whose detail does not match the contract', () => {
  const refusal = (usage: unknown) =>
    parse(
      new Response(JSON.stringify({ code: 'CURRENCY_IN_USE', message: 'in use', usage }), {
        status: 409,
      }),
      listOf(ErrorDtoSchema),
    ).catch((e: unknown) => e);

  it.each([[{ accounts: 2 }], ['many'], [null]])('keeps its code with usage %j', async (usage) => {
    const error = (await refusal(usage)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect([error.status, error.code, error.message, error.usage]).toEqual([
      409,
      'CURRENCY_IN_USE',
      'in use',
      undefined,
    ]);
  });
});

/* TASK-152: only a request that stayed on the device may be called «nothing saved». */
describe('a write that got no answer', () => {
  const failed = () => network.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  const make = () => createApiClient('http://api.test', async () => null);
  const post = (key: string) => ({
    method: 'POST',
    body: '{}',
    headers: { 'idempotency-key': key },
  });
  const why = (sent: Promise<unknown>) => sent.then(String, (e: unknown) => e);
  afterEach(() => onlineManager.setOnline(true));

  it('never left a device with no connection', async () => {
    onlineManager.setOnline(false);
    failed();
    const error = await why(make().fetch('/goals', post('k')));
    expect(error).toBeInstanceOf(NotSentError);
    /* The queue and its retries still see a network failure. */
    expect(isNetworkFailure(error)).toBe(true);
  });

  it('may have arrived when the connection went under it', async () => {
    network.mockImplementationOnce(async () => {
      onlineManager.setOnline(false);
      throw new TypeError('Failed to fetch');
    });
    expect(await why(make().fetch('/goals', post('k')))).not.toBeInstanceOf(NotSentError);
  });

  it.each([
    ['a create, by its key', '/goals', post('k'), post('other')],
    ['a change, by its record', '/goals/1', { method: 'PATCH' }, { method: 'DELETE' }],
  ])(
    'may have arrived the first time, whatever became of the repeat: %s',
    async (_w, path, init, other) => {
      const client = make();
      failed();
      await why(client.fetch(path, init));
      onlineManager.setOnline(false);
      failed();
      expect(await why(client.fetch(path, init))).not.toBeInstanceOf(NotSentError);
      failed();
      expect(await why(client.fetch(path, other))).toBeInstanceOf(NotSentError);
    },
  );

  it('is settled by any answer that comes after', async () => {
    const client = make();
    const init = { method: 'PATCH' };
    failed();
    await why(client.fetch('/goals/1', init));
    await client.fetch('/goals/1', init);
    onlineManager.setOnline(false);
    failed();
    expect(await why(client.fetch('/goals/1', init))).toBeInstanceOf(NotSentError);
  });
});
