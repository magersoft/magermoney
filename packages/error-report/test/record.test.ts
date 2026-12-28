import { describe, expect, it } from 'vitest';
import { makeRecord, toEvent, type Source } from '../src/index.js';
import { EVERYTHING, leaksIn, SECRETS } from './support/secrets.js';

const web: Source = {
  app: 'web',
  release: 'e14897470cd5b7f6d2f1a0f7c1f0b0c7f4a7d9e1',
  environment: 'production',
  origin: 'https://money.example',
};
const api: Source = { app: 'api', release: web.release, environment: 'production' };
const at = Date.UTC(2026, 11, 28, 10, 0, 0);

/** An error with a stack of our choosing. */
const failed = (stack: string, error: Error = new TypeError('x is not a function')) =>
  Object.assign(error, { stack });

const V8 = `TypeError: x is not a function
    at Object.render (https://money.example/assets/PlanPage-Bx81_kZ2.js:3:1024)
    at async run (https://money.example/assets/index-DkD3_a-1.js:41:88)`;

describe('makeRecord', () => {
  it('takes the kind, the place, the version and the time', () => {
    expect(makeRecord(web, { error: failed(V8), at, route: '/plan/income/:id' })).toEqual({
      app: 'web',
      release: web.release,
      environment: 'production',
      at,
      type: 'TypeError',
      route: '/plan/income/:id',
      frames: [
        { file: 'assets/PlanPage-Bx81_kZ2.js', line: 3, column: 1024 },
        { file: 'assets/index-DkD3_a-1.js', line: 41, column: 88 },
      ],
    });
  });

  it('reads the stack of Safari and Firefox', () => {
    const stack = `render@https://money.example/assets/PlanPage-Bx81_kZ2.js:3:1024
@https://money.example/assets/index-DkD3_a-1.js?t=1798466453-1:41:88
[native code]`;
    expect(makeRecord(web, { error: failed(stack), at }).frames).toEqual([
      { file: 'assets/PlanPage-Bx81_kZ2.js', line: 3, column: 1024 },
      { file: 'assets/index-DkD3_a-1.js', line: 41, column: 88 },
    ]);
  });

  it('calls the page itself index.html, whatever its address says', () => {
    const page = `TypeError: x\n    at https://money.example/accounts/${SECRETS.userId}?q=${SECRETS.amount}:12:5`;
    const { frames } = makeRecord(web, { error: failed(page, new TypeError('x')), at });
    expect(frames).toEqual([{ file: 'index.html', line: 12, column: 5 }]);
  });

  it('leaves out files that are not the app’s', () => {
    const foreign = `TypeError: x
    at chrome-extension://${SECRETS.userId}/content.js:1:1
    at https://cdn.example/${SECRETS.account.replace(' ', '')}.js:1:1`;
    expect(makeRecord(web, { error: failed(foreign, new TypeError('x')), at }).frames).toEqual([]);
  });

  it('names the file of the function and none of the folders over it', () => {
    const stack = `Error: boom
    at handler (file:///var/task/index.mjs:9120:11)
    at /Users/${SECRETS.account}/apps/api/src/app.ts:7:3
    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)`;
    expect(makeRecord(api, { error: failed(stack, new Error('boom')), at }).frames).toEqual([
      { file: 'index.mjs', line: 9120, column: 11 },
      { file: 'apps/api/src/app.ts', line: 7, column: 3 },
    ]);
  });

  it('does not take a place from the text of the error', () => {
    const lie = `${EVERYTHING}\n    at https://money.example/assets/zoya-12345678.js:4:8213`;
    const stack = `Error: ${lie}\n    at https://money.example/assets/index-DkD3_a-1.js:1:2`;
    expect(makeRecord(web, { error: failed(stack, new Error(lie)), at }).frames).toEqual([
      { file: 'assets/index-DkD3_a-1.js', line: 1, column: 2 },
    ]);
  });

  it('sends a text only from the closed list', () => {
    const known = 'Could not save the cache on the device';
    expect(makeRecord(web, { error: new Error('x'), at, message: known }).message).toBe(known);
    expect(makeRecord(web, { error: new Error('x'), at, message: EVERYTHING }).message).toBe(
      undefined,
    );
    expect(makeRecord(web, { error: new Error(EVERYTHING), at }).message).toBeUndefined();
    expect(
      makeRecord(web, { error: new RangeError('Maximum call stack size exceeded'), at }).message,
    ).toBe('Maximum call stack size exceeded');
  });

  it('sends a code only of a known kind', () => {
    const code = (value: unknown, error: Error = new Error('x')) =>
      makeRecord(api, { error: Object.assign(error, { code: value }), at }).code;
    const postgres = Object.assign(new Error('x'), { name: 'PostgresError' });
    expect(code('23505', postgres)).toBe('23505');
    expect(code('ECONNREFUSED')).toBe('ECONNREFUSED');
    expect(code('48213')).toBeUndefined();
    expect(code(EVERYTHING, postgres)).toBeUndefined();
    expect(makeRecord(web, { error: undefined, at, code: 'PROVIDER_FAILED' }).code).toBe(
      'PROVIDER_FAILED',
    );
    expect(makeRecord(web, { error: undefined, at, code: 'HTTP_503' }).code).toBe('HTTP_503');
    expect(makeRecord(web, { error: undefined, at, code: SECRETS.email }).code).toBeUndefined();
  });

  it('lets nothing through that was put where it does not belong', () => {
    const error = Object.assign(new Error(EVERYTHING, { cause: new Error(EVERYTHING) }), {
      name: EVERYTHING,
      code: EVERYTHING,
      detail: EVERYTHING,
      query: EVERYTHING,
      parameters: Object.values(SECRETS),
    });
    const record = makeRecord(
      { ...web, release: EVERYTHING, environment: EVERYTHING },
      {
        error,
        at,
        route: `/accounts/${SECRETS.userId}`,
        code: EVERYTHING,
        message: EVERYTHING,
        browser: { engine: EVERYTHING as never, version: EVERYTHING },
      },
    );
    expect(leaksIn(JSON.stringify(toEvent(record)))).toEqual([]);
    expect(record).toMatchObject({ type: 'Error', release: 'unknown', environment: 'unknown' });
  });

  it('survives an error that throws when it is looked at', () => {
    const trap = new Proxy(new Error('x'), {
      get() {
        throw new Error(EVERYTHING);
      },
    });
    expect(makeRecord(web, { error: trap, at })).toMatchObject({ type: 'Unknown', frames: [] });
    for (const thrown of [undefined, null, EVERYTHING, 7, { message: EVERYTHING }])
      expect(makeRecord(web, { error: thrown, at })).toMatchObject({ type: 'Unknown', frames: [] });
  });
});

describe('toEvent', () => {
  const record = makeRecord(web, {
    error: failed(V8),
    at,
    route: '/plan',
    browser: { engine: 'WebKit', version: '18' },
  });

  it('is all there is in a report', () => {
    const { event_id, ...rest } = toEvent(record);
    expect(event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(rest).toEqual({
      platform: 'javascript',
      level: 'error',
      timestamp: at / 1000,
      release: web.release,
      environment: 'production',
      transaction: '/plan',
      tags: { app: 'web', 'client.as.number': '0' },
      fingerprint: ['web', 'TypeError', 'assets/PlanPage.js:3:1024', 'assets/index.js:41:88'],
      exception: {
        values: [
          {
            type: 'TypeError',
            stacktrace: {
              frames: [
                {
                  filename: 'app:///assets/index-DkD3_a-1.js',
                  lineno: 41,
                  colno: 88,
                  in_app: true,
                },
                {
                  filename: 'app:///assets/PlanPage-Bx81_kZ2.js',
                  lineno: 3,
                  colno: 1024,
                  in_app: true,
                },
              ],
            },
          },
        ],
      },
      contexts: { browser: { type: 'browser', name: 'WebKit', version: '18' } },
      user: { geo: { region: 'not collected' } },
      sdk: { name: 'magermoney.error-report', version: '11.29.0', settings: { infer_ip: 'never' } },
    });
  });

  it('is a report of the server for the server', () => {
    expect(toEvent(makeRecord(api, { error: new Error('x'), at })).platform).toBe('node');
  });
});
