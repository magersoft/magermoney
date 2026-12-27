import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorDtoSchema } from '@magermoney/contracts';
import {
  ApiError,
  NoAnswerError,
  OwnerNotSignedInError,
  READ_LIMIT,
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

describe('a read the server takes and does not answer', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** A server that answers after `ms`, and one whose request can be given up. */
  const answersAfter = (ms: number) =>
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(() => resolve(new Response('[]')), ms);
          init.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
  function asking(fetch: ReturnType<typeof answersAfter>) {
    vi.stubGlobal('fetch', fetch);
    const client = createApiClient('http://api.test', async () => null);
    return (init?: RequestInit, path = '/accounts') => {
      const read = { ended: undefined as unknown };
      client.fetch(path, init).then(
        (res) => (read.ended = res.status),
        (error: unknown) => (read.ended = error),
      );
      return read;
    };
  }
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  /** As long as a timer can be. */
  const NEVER = 2 ** 31 - 1;

  it('ends as a lost request, and is not left hanging', async () => {
    const server = answersAfter(NEVER);
    const read = asking(server)();
    await pass(READ_LIMIT - 1);
    expect(read.ended).toBeUndefined();
    await pass(1);
    expect(read.ended).toBeInstanceOf(NoAnswerError);
    expect(isNetworkFailure(read.ended)).toBe(true);
    expect(server.mock.calls[0]![1].signal!.aborted).toBe(true);
  });

  it('ends so too when the answer stops half way', async () => {
    const half = new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('[')) });
    const read = asking(vi.fn(async () => new Response(half)) as never)();
    await pass(READ_LIMIT);
    expect(read.ended).toBeInstanceOf(NoAnswerError);
  });

  it('counts the wait for the session in', async () => {
    const server = answersAfter(0);
    vi.stubGlobal('fetch', server);
    const client = createApiClient('http://api.test', () => new Promise(() => undefined));
    const ended = vi.fn();
    client.fetch('/accounts').catch(ended);
    await pass(READ_LIMIT);
    expect(ended).toHaveBeenCalledWith(expect.any(NoAnswerError));
    expect(server).not.toHaveBeenCalled();
  });

  it.each(['POST', 'PATCH', 'PUT', 'DELETE'])('never gives up a %s', async (method) => {
    const server = answersAfter(180_000);
    const write = asking(server)({ method, body: '{}' });
    await pass(179_000);
    expect(write.ended).toBeUndefined();
    expect(server.mock.calls[0]![1].signal ?? null).toBeNull();
    await pass(1000);
    expect(write.ended).toBe(200);
  });

  it('waits longer the next time, so a slow server is heard and not asked for ever', async () => {
    const server = answersAfter(READ_LIMIT * 1.7);
    const ask = asking(server);
    const first = ask();
    await pass(READ_LIMIT);
    expect(first.ended).toBeInstanceOf(NoAnswerError);
    /* What the first attempt taught holds for the reads after the answer too. */
    for (let i = 0; i < 3; i++) {
      const next = ask();
      await pass(READ_LIMIT * 1.7);
      expect(next.ended).toBe(200);
    }
    /* Another address has its own pace. */
    const other = ask({}, '/goals');
    await pass(READ_LIMIT);
    expect(other.ended).toBeInstanceOf(NoAnswerError);
  });

  it('is back to the usual wait once the server is quick again, and never waits past a minute', async () => {
    let ms = NEVER;
    const ask = asking(
      vi.fn((url: string, init: RequestInit) => answersAfter(ms)(url, init)) as never,
    );
    for (const limit of [READ_LIMIT, READ_LIMIT * 2, READ_LIMIT * 4, 60_000, 60_000]) {
      const read = ask();
      await pass(limit - 1);
      expect(read.ended).toBeUndefined();
      await pass(1);
      expect(read.ended).toBeInstanceOf(NoAnswerError);
    }
    ms = 100;
    const quick = ask();
    await pass(100);
    expect(quick.ended).toBe(200);
    ms = NEVER;
    const read = ask();
    await pass(READ_LIMIT);
    expect(read.ended).toBeInstanceOf(NoAnswerError);
  });
});
