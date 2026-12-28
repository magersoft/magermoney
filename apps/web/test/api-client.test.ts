import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onlineManager } from '@tanstack/vue-query';
import { ErrorDtoSchema } from '@magermoney/contracts';
import { lateAnswers } from '../src/shared/api/late-answers.js';
import {
  ApiError,
  NotSentError,
  OwnerNotSignedInError,
  createApiClient,
  isNetworkFailure,
  isSessionLost,
  isUnanswered,
  listOf,
  parse,
  sendAs,
} from '../src/shared/api/client.js';
import { GIVE_UP_AFTER, NoAnswerError, TELL_AFTER } from '../src/shared/api/read-time.js';
import { isSilentWrite, SilentWriteError } from '../src/shared/api/write-time.js';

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
    const said: string[] = [];
    const client = createApiClient(
      'http://api.test',
      async () => null,
      undefined,
      () => ({
        wanted: () => true,
        late: () => said.push('late'),
        heard: () => said.push('heard'),
      }),
    );
    return (init?: RequestInit, path = '/accounts') => {
      const read = { ended: undefined as unknown, said };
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

  it('is told of in twelve seconds, and given up in a minute', async () => {
    const server = answersAfter(NEVER);
    const read = asking(server)();
    await pass(TELL_AFTER - 1);
    expect(read.said).toEqual([]);
    await pass(1);
    expect(read.said).toEqual(['late']);
    await pass(GIVE_UP_AFTER - TELL_AFTER - 1);
    expect(server.mock.calls[0]![1].signal!.aborted).toBe(false);
    expect(read.ended).toBeUndefined();
    await pass(1);
    expect(read.ended).toBeInstanceOf(NoAnswerError);
    expect(isNetworkFailure(read.ended)).toBe(true);
    expect(server.mock.calls[0]![1].signal!.aborted).toBe(true);
    expect(read.said).toEqual(['late']);
    expect(server).toHaveBeenCalledTimes(1);
  });

  it('is heard if the answer comes after all, from the same request', async () => {
    const server = answersAfter(GIVE_UP_AFTER - 1);
    const read = asking(server)();
    await pass(GIVE_UP_AFTER - 1);
    expect(read.ended).toBe(200);
    expect(read.said).toEqual(['late', 'heard']);
    expect(server).toHaveBeenCalledTimes(1);
  });

  /** A body that comes a piece at a time; after `stops` pieces no more of it does. */
  const flowing = (pieces: number, every: number, stops = Infinity) =>
    vi.fn((_url: string, init: RequestInit) => {
      let sent = 0;
      const body = new ReadableStream({
        async pull(out) {
          await new Promise((next) => setTimeout(next, sent < stops ? every : NEVER));
          if (init.signal?.aborted) return;
          out.enqueue(new TextEncoder().encode('1'));
          if (++sent === pieces) out.close();
        },
      });
      return Promise.resolve(new Response(body));
    });

  it('takes as long as it takes once the answer flows', async () => {
    const server = flowing(40, 3000);
    const read = asking(server as never)();
    await pass(119_000);
    expect(read.ended).toBeUndefined();
    await pass(1500);
    expect(read.ended).toBe(200);
    expect(read.said).toEqual([]);
    expect(server).toHaveBeenCalledTimes(1);
  });

  it('is given up when the answer stops half way', async () => {
    const read = asking(flowing(40, 3000, 5) as never)();
    await pass(15_000 + TELL_AFTER - 100);
    expect(read.said).toEqual([]);
    await pass(200);
    expect(read.said).toEqual(['late']);
    await pass(GIVE_UP_AFTER - TELL_AFTER - 300);
    expect(read.ended).toBeUndefined();
    await pass(300);
    expect(read.ended).toBeInstanceOf(NoAnswerError);
  });

  it('leaves nothing listening behind', async () => {
    const [on, off] = [
      vi.spyOn(document, 'addEventListener'),
      vi.spyOn(document, 'removeEventListener'),
    ];
    const ask = asking(answersAfter(100));
    ask();
    ask();
    await pass(100);
    expect(on).toHaveBeenCalledTimes(2);
    expect(off.mock.calls).toEqual(on.mock.calls);
    vi.restoreAllMocks();
  });

  it('counts the wait for the session in', async () => {
    const server = answersAfter(0);
    vi.stubGlobal('fetch', server);
    const client = createApiClient('http://api.test', () => new Promise(() => undefined));
    const ended = vi.fn();
    client.fetch('/accounts').catch(ended);
    await pass(GIVE_UP_AFTER);
    expect(ended).toHaveBeenCalledWith(expect.any(NoAnswerError));
    expect(server).not.toHaveBeenCalled();
  });

  it('goes on being told of on time when the clock is put back', async () => {
    const read = asking(answersAfter(NEVER))();
    vi.setSystemTime(Date.now() - 3_600_000);
    await pass(TELL_AFTER);
    expect(read.said).toEqual(['late']);
    await pass(GIVE_UP_AFTER);
    expect(read.ended).toBeInstanceOf(NoAnswerError);
  });

  it.each(['POST', 'PATCH', 'PUT', 'DELETE'])('never gives up a %s', async (method) => {
    const server = answersAfter(180_000);
    const write = asking(server)({ method, body: '{}' });
    await pass(179_000);
    expect(write.said).toEqual([]);
    expect(server.mock.calls[0]![1].signal ?? null).toBeNull();
  });
});

describe('a write the server takes and does not answer', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    lateAnswers.value = [];
  });
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const no = () => json({ code: 'VALIDATION', message: 'No' }, 400);

  /** Every request in turn, answered by hand. */
  function make(signedIn: () => string | null = () => null) {
    const answers: ((answer: Response) => void)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => void answers.push(resolve))),
    );
    const client = createApiClient('http://api.test', async () => null, signedIn);
    return {
      client,
      answers,
      send: (init: Parameters<typeof client.fetch>[1] = {}) => {
        const write = { ended: undefined as unknown };
        client.fetch('/goals/1', { method: 'PATCH', ...init }).then(
          (res) => (write.ended = res.status),
          (error: unknown) => (write.ended = error),
        );
        return write;
      },
    };
  }
  /** Sent, and its form let go of. */
  async function silent(init?: Parameters<ReturnType<typeof make>['send']>[0]) {
    const server = make();
    const write = server.send(init);
    await pass(46_000);
    expect(write.ended).toBeInstanceOf(SilentWriteError);
    return server;
  }

  it('is waited for up to its limit, and is then a lost answer and not a refusal', async () => {
    const { send } = make();
    const write = send();
    await pass(44_000);
    expect(write.ended).toBeUndefined();
    await pass(2000);
    expect(isSilentWrite(write.ended)).toBe(true);
    expect(isUnanswered(write.ended)).toBe(true);
    expect(isNetworkFailure(write.ended)).toBe(true);
    expect(lateAnswers.value).toEqual([]);
  });

  it('answered in time has nothing more to be told', async () => {
    const { send, answers } = make();
    const write = send();
    await pass(44_000);
    answers[0]!(json({}));
    await pass(45_000);
    expect(write.ended).toBe(200);
    expect(lateAnswers.value).toEqual([]);
  });

  it('is heard after its form was let go of: saved', async () => {
    const { answers } = await silent();
    answers[0]!(json({}));
    await pass(0);
    expect(lateAnswers.value).toEqual([{ kind: 'goal', deletes: false, failure: undefined }]);
  });

  it('is heard after its form was let go of: refused, and why', async () => {
    const { answers } = await silent();
    answers[0]!(no());
    await pass(0);
    expect(lateAnswers.value).toMatchObject([
      { kind: 'goal', failure: { status: 400, code: 'VALIDATION' } },
    ]);
  });

  it('counts a record that is gone as deleted, and only for a delete', async () => {
    const gone = () => json({ code: 'NOT_FOUND', message: 'No' }, 404);
    (await silent({ method: 'DELETE' })).answers[0]!(gone());
    await pass(0);
    expect(lateAnswers.value).toEqual([{ kind: 'goal', deletes: true, failure: undefined }]);
    lateAnswers.value = [];
    (await silent()).answers[0]!(gone());
    await pass(0);
    expect(lateAnswers.value).toMatchObject([{ deletes: false, failure: { status: 404 } }]);
  });

  it('calls a goal put away deleted: that is what the person asked for', async () => {
    const body = JSON.stringify({ archivedAt: '2026-12-01T00:00:00.000Z' });
    (await silent({ body })).answers[0]!(json({}));
    await pass(0);
    expect(lateAnswers.value).toMatchObject([{ kind: 'goal', deletes: true }]);
  });

  it('loses none of several, in the order they came', async () => {
    const { send, answers } = await silent();
    send({ method: 'DELETE' });
    await pass(46_000);
    answers[0]!(no());
    await pass(0);
    answers[1]!(json({}));
    await pass(0);
    expect(lateAnswers.value).toMatchObject([
      { deletes: false, failure: { status: 400 } },
      { deletes: true, failure: undefined },
    ]);
  });

  it('says nothing of a late answer that leaves it open', async () => {
    const { answers } = await silent();
    answers[0]!(new Response('', { status: 504 }));
    await pass(0);
    expect(lateAnswers.value).toEqual([]);
  });

  it('leaves the outcome to the try that was sent after it', async () => {
    const { send, answers } = await silent();
    const again = send();
    await pass(0);
    answers[0]!(no());
    await pass(0);
    expect(lateAnswers.value).toEqual([]);
    answers[1]!(json({}));
    await pass(0);
    expect(again.ended).toBe(200);
    expect(lateAnswers.value).toEqual([]);
  });

  it('is not told to the person who has signed in since', async () => {
    let me = A;
    const { send, answers } = make(() => me);
    send();
    await pass(46_000);
    me = B;
    answers[0]!(json({}));
    await pass(0);
    expect(lateAnswers.value).toEqual([]);
  });

  it('is not told of by a write of the queue, which has a list of its own', async () => {
    const answers: ((answer: Response) => void)[] = [];
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => void answers.push(resolve)));
    const client = sendAs(
      createApiClient('http://api.test', async () => tokenOf(A)),
      A,
    );
    const failed = client.fetch('/goals/1', { method: 'PATCH' }).catch((e: unknown) => e);
    await pass(46_000);
    expect(await failed).toBeInstanceOf(SilentWriteError);
    answers[0]!(json({}));
    await pass(0);
    expect(lateAnswers.value).toEqual([]);
  });

  it('hears an answer out before it is one: a body can stop half way', async () => {
    const { send, answers } = make();
    const write = send();
    await pass(0);
    let end!: () => void;
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('{'));
        end = () => stream.close();
      },
    });
    answers[0]!(new Response(body, { status: 200 }));
    await pass(44_000);
    expect(write.ended).toBeUndefined();
    await pass(2000);
    expect(write.ended).toBeInstanceOf(SilentWriteError);
    end();
    await pass(0);
    expect(lateAnswers.value).toHaveLength(1);
  });

  describe('a change that newer values were sent over', () => {
    const patch = (values: object) => ({ body: JSON.stringify(values) });
    const OVERTOOK = [{ kind: 'goal', deletes: false, overtook: true, record: '/goals/1' }];
    /** The first one silent, the second answered, and then the first after all. */
    async function late(first: object, second: object, method = 'PATCH') {
      const { send, answers } = await silent({ method, ...patch(first) });
      send({ method, ...patch(second) });
      await pass(0);
      answers[1]!(json({}));
      await pass(0);
      expect(lateAnswers.value).toEqual([]);
      answers[0]!(json({}));
      await pass(0);
      return lateAnswers.value;
    }

    it('is told of when it is answered last: it may lie over them', async () => {
      expect(await late({ amount: '600' }, { amount: '700' })).toEqual(OVERTOOK);
    });

    it.each([
      ['the same change was sent again', { amount: '600' }, { amount: '600' }, 'PATCH'],
      ['the newer one was of something else', { amount: '600' }, { name: 'B' }, 'PATCH'],
      ['the record was deleted since', { archivedAt: '1' }, { archivedAt: '2' }, 'PATCH'],
      [
        'the rate was of another currency',
        { base: 'EUR', date: '2026-12-01', value: '1' },
        { base: 'GEL', date: '2026-12-01', value: '2' },
        'PUT',
      ],
    ])('is not when %s', async (_why, first, second, method) => {
      expect(await late(first, second, method)).toEqual([]);
    });

    it('is not when it said which version it changes: the server does not write it over them', async () => {
      const over = { headers: { 'record-version': '7' } };
      const { send, answers } = await silent({ ...patch({ amount: '600' }), ...over });
      send({ ...patch({ amount: '700' }), ...over });
      await pass(0);
      answers[1]!(json({}));
      answers[0]!(json({}));
      await pass(0);
      expect(lateAnswers.value).toEqual([]);
    });

    it('is told of though the same change was repeated in between', async () => {
      const { send, answers } = await silent(patch({ amount: '200' }));
      for (const [i, amount] of ['200', '300'].entries()) {
        send(patch({ amount }));
        await pass(0);
        answers[i + 1]!(json({}));
        await pass(0);
      }
      answers[0]!(json({}));
      await pass(0);
      expect(lateAnswers.value).toEqual(OVERTOOK);
    });

    it('is not when it was refused', async () => {
      const { send, answers } = await silent(patch({ amount: '600' }));
      send(patch({ amount: '700' }));
      await pass(0);
      answers[0]!(no());
      await pass(0);
      expect(lateAnswers.value).toEqual([]);
    });

    it('is told of from the queue as well, and to nobody else', async () => {
      const answers: ((answer: Response) => void)[] = [];
      vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => void answers.push(resolve)));
      let me = A;
      const client = sendAs(
        createApiClient(
          'http://api.test',
          async () => tokenOf(A),
          () => me,
        ),
        A,
      );
      const change = async (amount: string, wait: number) => {
        client
          .fetch('/balances/1', { method: 'PATCH', ...patch({ amount }) })
          .catch(() => undefined);
        await pass(wait);
      };
      await change('200', 46_000);
      await change('250', 46_000);
      await change('300', 0);
      answers[2]!(json({}));
      await pass(0);
      answers[0]!(json({}));
      await pass(0);
      expect(lateAnswers.value).toEqual([
        { kind: 'balance', deletes: false, overtook: true, record: '/balances/1' },
      ]);
      lateAnswers.value = [];
      me = B;
      answers[1]!(json({}));
      await pass(0);
      expect(lateAnswers.value).toEqual([]);
    });
  });
});
