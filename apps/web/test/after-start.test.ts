import { QueryClient } from '@tanstack/vue-query';
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { makeRecord, toEvent } from '@magermoney/error-report';
import { EVERYTHING, leaksIn, SECRETS } from '@magermoney/error-report/test/secrets';
import { startReports } from '@/app/after-start';
import { ApiError, NotSentError, OwnerNotSignedInError } from '@/shared/api/client';
import { RecordChangedError } from '@/shared/api/edits';
import { NoAnswerError } from '@/shared/api/read-time';
import { SilentWriteError } from '@/shared/api/write-time';
import { seen, type Caught } from '@/shared/errors/caught';

const ENTRY = '/assets/index-DkD3_a-1.js';
const PLAN = '/assets/PlanPage-Bx81_kZ2.js';
const LOCK = '/assets/device-lock-eQxIXVyM.js';
const at = Date.UTC(2026, 11, 28, 10, 0, 0);

let sent: { url: string; init: RequestInit }[];
let client: QueryClient;
let online: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  Object.assign((window as unknown as { happyDOM: { settings: object } }).happyDOM.settings, {
    disableJavaScriptFileLoading: true,
    handleDisabledFileLoadingAsSuccess: true,
  });
  document.head.innerHTML = `<script type="module" src="${ENTRY}"></script>`;
  history.replaceState(null, '', `/accounts/${SECRETS.userId}?note=${SECRETS.amount}`);
  sent = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return new Response('{}');
  });
  online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  client = new QueryClient();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  client.clear();
});

/** An error with a stack as the built app would give it. */
const failure = (message = EVERYTHING, file = PLAN, type: new (m: string) => Error = TypeError) => {
  const error = new type(message);
  error.stack = `${error.name}: ${message}\n    at x (${location.origin}${file}:3:1024)`;
  return error;
};
const one = (error: unknown, over: Partial<Caught> = {}): Caught => ({
  error,
  at,
  route: '/accounts/:id',
  closed: false,
  loose: false,
  ...over,
});

/** A page: the reports of one start, and what was caught in it. */
function page() {
  let tell!: (caught: Caught) => void;
  startReports(client, {
    dsn: 'http://key@localhost:1/1',
    release: 'e1489747',
    environment: 'test',
    take: (next) => (tell = next),
  });
  return tell;
}
/** Everything that has left: the address asked, the headers and the body. */
const bytes = () => JSON.stringify(sent);
const events = () =>
  sent.map(({ init }) => JSON.parse(String(init.body).split('\n')[2]!) as Record<string, unknown>);
const settle = () => new Promise((resolve) => setTimeout(resolve));

it('tells an unexpected error by its place, and nothing private', async () => {
  page()(one(failure()));
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  expect(events()[0]).toMatchObject({
    release: 'e1489747',
    environment: 'test',
    timestamp: at / 1000,
    transaction: '/accounts/:id',
    exception: {
      values: [
        {
          type: 'TypeError',
          stacktrace: { frames: [{ filename: `app://${PLAN}`, lineno: 3, colno: 1024 }] },
        },
      ],
    },
  });
  expect(leaksIn(bytes())).toEqual([]);
  // The browser is told to add nothing of its own either.
  expect(sent[0]!.init).toMatchObject({ referrerPolicy: 'no-referrer', credentials: 'omit' });
});

it('says nothing of the props of the component that failed', async () => {
  const tell = page();
  const Card = defineComponent({
    props: {
      name: { type: String, required: true },
      amount: { type: String, required: true },
      note: { type: String, required: true },
    },
    setup: (props) => () => {
      throw failure(`${props.name} ${props.amount} ${props.note}`);
    },
  });
  // The test utils throw it once more after the app has heard it.
  expect(() =>
    mount(() => h(Card, { name: SECRETS.account, amount: SECRETS.amount, note: SECRETS.note }), {
      global: {
        config: { errorHandler: (error) => tell(one(error)), warnHandler: () => undefined },
      },
    }),
  ).toThrow();
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  expect(leaksIn(bytes())).toEqual([]);
});

it('says nothing of the record that a refused edit carries', async () => {
  const record = { ...SECRETS, name: SECRETS.account };
  const changed = (status: number) => {
    const refusal = new ApiError(status, 'record_changed', EVERYTHING, ...none, record);
    const both = { mine: record, rest: record, fields: Object.keys(record), again: [EVERYTHING] };
    const error = new RecordChangedError(refusal, record, both);
    error.stack = failure().stack!;
    return error;
  };
  const none = [undefined, undefined, undefined] as const;
  // The person is asked about it, so it is not reported at all.
  const tell = page();
  tell(one(changed(409)));
  await settle();
  expect(sent).toHaveLength(0);
  // Whatever would let it through, only its name and its place get out.
  tell(one(changed(500)));
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  expect(events()[0]).toMatchObject({ exception: { values: [{ type: 'RecordChangedError' }] } });
  expect(leaksIn(bytes())).toEqual([]);
  const source = { app: 'web', release: 'e1489747', environment: 'test' } as const;
  expect(leaksIn(JSON.stringify(toEvent(makeRecord(source, { error: changed(409), at }))))).toEqual(
    [],
  );
});

it('tells one of a hundred, and none of them again after a reload', async () => {
  for (let reload = 0; reload < 5; reload++) {
    const tell = page();
    for (let i = 0; i < 100; i++) tell(one(failure(`${EVERYTHING} ${i}`)));
  }
  await settle();
  expect(sent).toHaveLength(1);
  expect(leaksIn(JSON.stringify({ ...localStorage, ...sessionStorage }))).toEqual([]);
});

/** Failures of so many places in the code. */
const different = (many: number) =>
  Array.from({ length: many }, (_, line) => {
    const error = failure();
    error.stack = `${error.name}: x\n    at x (${location.origin}${PLAN}:${line + 1}:1)`;
    return one(error);
  });

it('tells all of eight different failures of one moment', async () => {
  different(8).forEach(page());
  await vi.waitFor(() => expect(sent).toHaveLength(8));
});

it('tells twenty different ones a day, and no more after a reload', async () => {
  different(25).forEach(page());
  await settle();
  expect(sent).toHaveLength(20);
  different(25).forEach(page());
  await settle();
  expect(sent).toHaveLength(20);
});

it('tells where the browser has no `URL.parse`, as Safari before 18', async () => {
  const own = Object.getOwnPropertyDescriptor(URL, 'parse');
  Object.defineProperty(URL, 'parse', { value: undefined, configurable: true });
  try {
    const error = failure();
    error.stack += '\n    at y (nonsense:1:2)';
    page()(one(error));
    await settle();
  } finally {
    if (own) Object.defineProperty(URL, 'parse', own);
    else Reflect.deleteProperty(URL, 'parse');
  }
  expect(events()).toMatchObject([
    { exception: { values: [{ stacktrace: { frames: [{ filename: `app://${PLAN}` }] } }] } },
  ]);
});

it('tells the same error object once, whoever caught it', async () => {
  const tell = page();
  const error = failure();
  tell(one(error, { message: 'Could not restore the session' }));
  tell(one(error, { loose: true }));
  await settle();
  expect(sent).toHaveLength(1);
});

it('sends and keeps nothing without a connection, then tells what happens after', async () => {
  const tell = page();
  online.mockReturnValue(false);
  tell(one(failure()));
  await settle();
  expect(sent).toHaveLength(0);
  expect({ ...localStorage, ...sessionStorage }).toEqual({});
  online.mockReturnValue(true);
  window.dispatchEvent(new Event('online'));
  await settle();
  expect(sent).toHaveLength(0);
  tell(one(failure()));
  await settle();
  expect(sent).toHaveLength(1);
});

it('says nothing of the screen under the lock', async () => {
  const tell = page();
  const error = failure();
  error.stack += `\n    at y (${location.origin}${LOCK}:1:2)\n    at z (${location.origin}${ENTRY}:5:6)`;
  tell(one(error, { closed: true }));
  await settle();
  expect(events()[0]).not.toHaveProperty('transaction');
  expect(bytes()).toContain('device-lock');
  expect(bytes()).toContain('index-DkD3_a-1.js');
  expect(bytes()).not.toMatch(/PlanPage|accounts/);
  expect(leaksIn(bytes())).toEqual([]);
});

it('leaves alone what the app tells the person of, and what was called off', async () => {
  const tell = page();
  const known = [
    new ApiError(400, 'VALIDATION', EVERYTHING),
    new ApiError(401, 'UNAUTHORIZED', EVERYTHING),
    new ApiError(409, 'CURRENCY_IN_USE', EVERYTHING),
    new ApiError(404, 'UNKNOWN', EVERYTHING),
    new NotSentError(),
    new NoAnswerError(),
    new SilentWriteError(),
    new OwnerNotSignedInError(),
    new TypeError('Failed to fetch'),
    new TypeError('Load failed'),
    new TypeError('NetworkError when attempting to fetch resource.'),
    new DOMException('x', 'AbortError'),
    new DOMException('x', 'NotAllowedError'),
  ];
  for (const error of known) tell(one(error));
  await settle();
  expect(sent).toHaveLength(0);
});

it('leaves alone the errors of extensions', async () => {
  const tell = page();
  const theirs = failure();
  theirs.stack = `TypeError: x\n    at f (chrome-extension://abcdef/content.js:1:1)`;
  const called = failure();
  called.stack = `TypeError: x\n    at f (chrome-extension://abcdef/content.js:1:1)\n    at g (${location.origin}${ENTRY}:1:1)`;
  for (const error of [theirs, called, EVERYTHING, { code: 4001 }, undefined])
    tell(one(error, { loose: true }));
  await settle();
  expect(sent).toHaveLength(0);
});

it('tells a failure of the server that a screen has met, once for all screens', async () => {
  page();
  for (const [i, status] of [500, 500, 500].entries())
    await client
      .fetchQuery({
        queryKey: [SECRETS.account, i],
        retry: false,
        queryFn: () => Promise.reject(new ApiError(status, 'INTERNAL', EVERYTHING)),
      })
      .catch(() => undefined);
  await settle();
  expect(events()).toMatchObject([{ tags: { code: 'INTERNAL' } }]);
  expect(leaksIn(bytes())).toEqual([]);
});

it('tells a failure of the server that a write has met', async () => {
  page();
  await client
    .getMutationCache()
    .build(client, {
      mutationKey: [SECRETS.account],
      mutationFn: () => Promise.reject(new ApiError(502, 'UNKNOWN', EVERYTHING)),
    })
    .execute({ amount: SECRETS.amount })
    .catch(() => undefined);
  await settle();
  expect(events()).toMatchObject([{ tags: { code: 'HTTP_502' } }]);
  expect(leaksIn(bytes())).toEqual([]);
});

it('tells a failure of the server that came before the reports were there', async () => {
  await client
    .fetchQuery({
      queryKey: ['early'],
      retry: false,
      queryFn: () => Promise.reject(new ApiError(200, 'MALFORMED_RESPONSE', EVERYTHING)),
    })
    .catch(() => undefined);
  page();
  await settle();
  expect(events()).toMatchObject([{ tags: { code: 'MALFORMED_RESPONSE' } }]);
});

it('names no screen for a failure from before the reports, for the lock may have been shut', async () => {
  const { route, closed } = seen;
  // What stands there now, and not when it happened.
  Object.assign(seen, { route: () => '/plan', closed: () => false });
  try {
    const error = failure(
      EVERYTHING,
      PLAN,
      class extends ApiError {
        constructor(text: string) {
          super(500, 'INTERNAL', text);
        }
      },
    );
    await client
      .fetchQuery({ queryKey: ['early'], retry: false, queryFn: () => Promise.reject(error) })
      .catch(() => undefined);
    page();
    await settle();
  } finally {
    Object.assign(seen, { route, closed });
  }
  expect(events()).toMatchObject([{ tags: { code: 'INTERNAL' } }]);
  expect(events()[0]).not.toHaveProperty('transaction');
  expect(bytes()).not.toMatch(/PlanPage|\/plan/);
});

it('tells of a file only once the way out has not helped', async () => {
  const lost = () =>
    new TypeError(`Failed to fetch dynamically imported module: ${location.origin}${PLAN}`);
  page()(one(lost()));
  await settle();
  expect(sent).toHaveLength(0);
  // The router has loaded the page again, and it is still not there.
  page()(one(lost()));
  await settle();
  expect(events()).toMatchObject([
    {
      exception: {
        values: [
          {
            value: 'A file of the app did not load',
            stacktrace: { frames: [{ filename: `app://${PLAN}` }] },
          },
        ],
      },
    },
  ]);
  expect(leaksIn(bytes())).toEqual([]);
});

it('tells of a file the router has already loaded the page again for', async () => {
  // Left by the page before. This one has not arrived anywhere either.
  sessionStorage.setItem('mm:chunk-reload', '/plan');
  page()(one(new TypeError('Importing a module script failed.')));
  await settle();
  expect(sent).toHaveLength(1);
});

it.each([
  [
    'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.7499.40 Safari/537.36',
    'Chromium',
    '143',
  ],
  [
    'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
    'WebKit',
    '26',
  ],
  // An installed app on a phone does not name its version, and Chrome there is WebKit too.
  [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
    'WebKit',
    '18',
  ],
  [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 CriOS/143.0.1 Mobile/15E148 Safari/604.1',
    'WebKit',
    '18',
  ],
  ['Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0', 'Gecko', '146'],
])('names the engine and its version: %s', async (agent, name, version) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
  page()(one(failure()));
  await settle();
  expect(events()[0]!.contexts).toEqual({ browser: { type: 'browser', name, version } });
  expect(bytes()).not.toContain('Mozilla');
});

it('works where the device keeps nothing', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('Denied', 'SecurityError');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Denied', 'SecurityError');
  });
  const tell = page();
  tell(one(failure()));
  tell(one(failure()));
  await settle();
  expect(sent).toHaveLength(1);
});

it('is quiet when the service is not there', async () => {
  const complain = vi.spyOn(console, 'error');
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
  const tell = page();
  tell(one(failure()));
  tell(one(failure('x', ENTRY)));
  await settle();
  expect(complain).not.toHaveBeenCalled();
});

it.each(['AbortError', 'NotAllowedError', 'UnknownError', 'InvalidStateError', 'SecurityError'])(
  'identifies a failed restore and the resulting unavailable cache by %s, without its text',
  async (name) => {
    const tell = page();
    const cause = new DOMException(EVERYTHING, name);
    tell(one(cause, { closed: true, message: 'Could not restore the device cache' }));
    tell(
      one(new Error(EVERYTHING, { cause }), { closed: true, message: 'Device cache unavailable' }),
    );
    await settle();
    expect(leaksIn(bytes())).toEqual([]);
    expect(events()).toMatchObject([
      {
        tags: { cache_error: name },
        exception: { values: [{ type: name, value: 'Could not restore the device cache' }] },
      },
      {
        tags: { cache_error: name },
        exception: { values: [{ value: 'Device cache unavailable' }] },
      },
    ]);
    for (const event of events()) expect(event).not.toHaveProperty('transaction');
  },
);

it('does not trust an arbitrary storage error name or a nested object', async () => {
  const tell = page();
  tell(
    one(new DOMException(EVERYTHING, EVERYTHING), {
      message: 'Could not restore the device cache',
    }),
  );
  tell(
    one(new Error(EVERYTHING, { cause: { name: EVERYTHING } }), {
      message: 'Device cache unavailable',
    }),
  );
  await settle();
  expect(events()).toHaveLength(2);
  expect(leaksIn(bytes())).toEqual([]);
  for (const event of events()) expect(event.tags).not.toHaveProperty('cache_error');
});
