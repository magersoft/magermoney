import { onlineManager, QueryClient, useQuery } from '@tanstack/vue-query';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import ConnectionMark from '../src/app/ConnectionMark.vue';
import { ASK_EVERY, HIDE_AFTER, OLD_AFTER, SHOW_AFTER } from '../src/app/connection-mark.js';
import { defaultQueryOptions } from '../src/app/query.js';
import { followShellReads, ScreenReads } from '../src/app/screen-reads.js';
import { ACCOUNTS_KEY, useNamedAccounts } from '../src/modules/accounts/index.js';
import { useSpends } from '../src/modules/spends/application/use-spends.js';
import { spendsApi } from '../src/modules/spends/infrastructure/spends-api.js';
import { createApiClient } from '../src/shared/api/client.js';
import { connectionOf, watchReads } from '../src/shared/api/connection.js';
import { useOldNumbers } from '../src/shared/query/old-numbers.js';
import { useReadRegion } from '../src/shared/query/screen-state.js';
import { mountAt } from './fixtures/income-mount.js';

/**
 * A server that is slow, silent or refuses, met by the app's own client, its
 * own defaults, the line of the shell and a region of a screen. What counts is
 * when the person sees the answer, how often it was asked for, and what is
 * said meanwhile.
 */
const MINUTE = 60_000;
const NEVER = 2 ** 31 - 1;
type Reply = { after?: number; status?: number; lost?: boolean; body?: () => ReadableStream };

let server: (path: string) => Reply;
let asked: { path: string; at: number; signal: AbortSignal }[];
let unmount: (() => void) | undefined;
const count = (path: string) => asked.filter((one) => one.path === path).length;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-20T12:40:00') });
  asked = [];
  server = () => ({});
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const { after = 0, status = 200, lost, body } = server(path);
    asked.push({ path, at: Date.now(), signal: init.signal! });
    return new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(
        () =>
          lost
            ? reject(new TypeError('Failed to fetch'))
            : resolve(new Response(body?.() ?? '["row"]', { status })),
        after,
      );
      init.signal!.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });
  });
});
afterEach(() => {
  unmount?.();
  unmount = undefined;
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flushPromises();
};

/** Home with nothing on the device: the profile is the app's, the rest the screen's. */
async function open(paths = ['/accounts', '/rates']) {
  const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
  connectionOf(qc);
  const api = createApiClient('http://api.test', async () => null, undefined, watchReads(qc));
  const read = (path: string) =>
    useQuery({
      queryKey: [path.slice(1)],
      queryFn: async () => {
        const res = await api.fetch(path);
        if (!res.ok) throw new Error(String(res.status));
        return (await res.json()) as unknown;
      },
    });
  const from = Date.now();
  const heard: Record<string, number> = {};
  const Screen = defineComponent({
    setup() {
      paths.forEach(read);
      const region = useReadRegion({ keys: () => paths.map((path) => [path.slice(1)]) });
      return () => {
        const { state, retrying } = region;
        heard[state.value] ??= Date.now() - from;
        return h(
          'button',
          { 'data-testid': 'region', disabled: retrying.value, onClick: region.retry },
          state.value,
        );
      };
    },
  });
  const { wrapper } = await mountAt(
    defineComponent({
      setup() {
        followShellReads();
        read('/me');
        return () => [h(ConnectionMark), h(ScreenReads, null, { default: () => h(Screen) })];
      },
    }),
    '/',
    async () => new Response('[]'),
    {},
    false,
    qc,
    'ru',
  );
  unmount = () => {
    wrapper.unmount();
    qc.clear();
  };
  const region = () => wrapper.get('[data-testid="region"]');
  return {
    qc,
    heard,
    line: () => wrapper.get('[data-testid="connection"]').text().replace(/\s+/g, ' '),
    region: () => region().text(),
    waiting: () => region().attributes('disabled') !== undefined,
    retry: () => region().trigger('click'),
  };
}

function background() {
  const hidden = vi.spyOn(document, 'hidden', 'get');
  return (away: boolean) => {
    hidden.mockReturnValue(away);
    document.dispatchEvent(new Event('visibilitychange'));
  };
}

describe('a server that is slow', () => {
  it.each([5, 13, 20, 40])('is heard after %i s, from the one request', async (seconds) => {
    server = () => ({ after: seconds * 1000 });
    const { heard, region, line } = await open();
    await pass(seconds * 1000 - 100);
    expect(region()).toBe(seconds > 12 ? 'offline' : 'loading');
    await pass(200);
    expect(heard.ready).toBeLessThanOrEqual(seconds * 1000 + 100);
    expect(asked).toHaveLength(3);
    await pass(HIDE_AFTER);
    expect(line()).toBe('');
    await pass(2 * ASK_EVERY);
    expect(asked).toHaveLength(3);
  });

  it('is said to be silent only while there is no answer', async () => {
    server = () => ({ after: 20_000 });
    const { line, region } = await open();
    await pass(11_900);
    expect(region()).toBe('loading');
    await pass(3000);
    expect(line()).toBe('');
    await pass(200);
    expect(line()).toBe('Сервер не отвечает.');
    expect(region()).toBe('offline');
    await pass(5000);
    expect(region()).toBe('ready');
    await pass(HIDE_AFTER);
    expect(line()).toBe('');
  });

  it('is heard at its first answer when it starts from cold', async () => {
    const up = Date.now() + 14_000;
    server = () => ({ after: Math.max(0, up - Date.now()) });
    const { heard, line } = await open();
    await pass(14_100);
    expect(heard.ready).toBeLessThanOrEqual(14_100);
    await pass(MINUTE);
    expect(line()).toBe('');
    expect(asked).toHaveLength(3);
  });

  it('has spoken once the answer begins, however long the rest of it takes', async () => {
    const piece = (out: ReadableStreamDefaultController, text: string) =>
      out.enqueue(new TextEncoder().encode(text));
    server = () => ({
      after: 20_000,
      body: () => {
        let sent = 0;
        return new ReadableStream({
          async pull(out) {
            if (sent) await new Promise((next) => setTimeout(next, 2000));
            piece(out, ['["row"', ' ', ' ', ' ', ' ', ']'][sent]!);
            if (++sent === 6) out.close();
          },
        });
      },
    });
    const { line, region } = await open();
    await pass(19_000);
    expect([region(), line()]).toEqual(['offline', 'Сервер не отвечает.']);
    await pass(1100 + HIDE_AFTER);
    expect([region(), line()]).toEqual(['loading', '']);
    await pass(10_000);
    expect(region()).toBe('ready');
    expect(asked).toHaveLength(3);
  });

  /* The app goes on asking meanwhile: that must not begin the same wait anew. */
  it('is heard even if it takes longer than the app’s own asking', async () => {
    const { qc, line } = await open();
    await pass(10);
    server = () => ({ after: 3 * ASK_EVERY });
    asked = [];
    void qc.refetchQueries({ queryKey: ['me'] });
    await pass(3 * ASK_EVERY + 10);
    await pass(HIDE_AFTER);
    expect(line()).toBe('');
    expect(count('/me')).toBe(1);
  });

  it('has one slow address, and the shell does not blame the connection', async () => {
    server = (path) => ({ after: path === '/rates' ? 40_000 : 100 });
    const { line, region } = await open();
    for (let s = 0; s < 39; s++) {
      await pass(1000);
      expect(line()).toBe('');
    }
    expect(region()).toBe('offline');
    await pass(2000);
    expect(region()).toBe('ready');
    expect(count('/rates')).toBe(1);
  });
});

describe('«Повторить»', () => {
  it('joins the request that is still on its way', async () => {
    server = () => ({ after: 30_000 });
    const { retry, region, waiting } = await open();
    await pass(15_000);
    expect(region()).toBe('offline');
    await retry();
    expect(waiting()).toBe(true);
    await retry();
    await pass(15_100);
    expect(region()).toBe('ready');
    expect(waiting()).toBe(false);
    expect(asked).toHaveLength(3);
  });

  it('joins it over an answer that is already on the screen, too', async () => {
    const { qc, region, retry } = await open();
    await pass(10);
    server = () => ({ after: 10_000 });
    void qc.refetchQueries({ queryKey: ['accounts'] });
    await pass(1000);
    asked = [];
    await retry();
    await pass(1000);
    expect(region()).toBe('ready');
    expect([count('/accounts'), count('/rates')]).toEqual([0, 1]);
  });

  it('can be pressed again after it has waited, and never takes the screen back to a skeleton', async () => {
    server = () => ({ after: NEVER });
    const { retry, region, waiting } = await open();
    await pass(61_000);
    expect(region()).toBe('offline');
    asked = [];
    await retry();
    expect(waiting()).toBe(true);
    for (let i = 0; i < 65; i++) {
      await pass(200);
      expect(region()).toBe('offline');
    }
    expect(waiting()).toBe(false);
    expect([count('/accounts'), count('/rates')]).toEqual([1, 1]);
  });
});

describe('a server that is silent', () => {
  it('is given up after a minute, and heard once it is back', async () => {
    server = () => ({ after: NEVER });
    const { line, region } = await open();
    await pass(59_900);
    expect(asked.some(({ signal }) => signal.aborted)).toBe(false);
    await pass(200);
    expect(asked.every(({ signal }) => signal.aborted)).toBe(true);
    expect(region()).toBe('offline');
    server = () => ({});
    await pass(ASK_EVERY);
    expect(region()).toBe('ready');
    await pass(HIDE_AFTER);
    expect(line()).toBe('');
  });

  it('has the next request count its own time', async () => {
    server = () => ({ after: NEVER });
    const { qc, region } = await open();
    await pass(61_000);
    server = () => ({ after: 5000 });
    void qc.refetchQueries({ type: 'active' }, { cancelRefetch: false });
    await pass(100);
    expect(region()).toBe('loading');
    await pass(5000);
    expect(region()).toBe('ready');
  });

  it('leaves the reads of a person their second try', async () => {
    const { qc } = await open();
    await pass(10);
    server = () => ({ lost: true });
    void qc.refetchQueries({ queryKey: ['accounts'] });
    await pass(ASK_EVERY + 2000);
    expect(count('/me')).toBeGreaterThan(1);
    asked = [];
    void qc.refetchQueries({ queryKey: ['me'] });
    await pass(1500);
    expect(count('/me')).toBe(2);
  });

  it('is asked once in fifteen seconds, not twice', async () => {
    const { qc } = await open();
    await pass(10);
    server = () => ({ lost: true });
    void qc.refetchQueries({ queryKey: ['accounts'] });
    await pass(SHOW_AFTER);
    asked = [];
    await pass(10 * MINUTE);
    expect(count('/me')).toBe(40);
    expect(asked).toHaveLength(40);
  });
});

describe('back from the background', () => {
  it.each([5, 14])('does not say there is no connection after %i s of waiting', async (seconds) => {
    server = () => ({ after: NEVER });
    const look = background();
    const { heard, region } = await open();
    if (seconds < 12) await pass(seconds * 1000);
    look(true);
    await pass(10 * MINUTE);
    server = () => ({ after: 300 });
    look(false);
    await pass(400);
    expect(region()).toBe('ready');
    expect(heard.offline).toBeUndefined();
    expect(asked).toHaveLength(6);
  });

  /* The timers of a device that slept stood still with it, and nothing told of the return. */
  it('asks anew after a sleep nobody told of', async () => {
    server = () => ({ after: NEVER });
    const { heard, region } = await open();
    await pass(5000);
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    server = () => ({ after: 300 });
    await pass(8000);
    expect(region()).toBe('ready');
    expect(heard.offline).toBeUndefined();
  });

  it('asks for nothing anew once the person has signed out', async () => {
    server = () => ({ after: NEVER });
    const look = background();
    const { qc } = await open();
    await pass(5000);
    unmount!();
    qc.clear();
    look(true);
    await pass(10 * MINUTE);
    look(false);
    await pass(MINUTE);
    expect(asked).toHaveLength(3);
    expect(asked.every(({ signal }) => signal.aborted)).toBe(true);
    expect(connectionOf(qc).value).toBe('online');
  });

  it('keeps waiting for a request that may still be answered', async () => {
    server = () => ({ after: 30_000 });
    const look = background();
    const { heard, region } = await open();
    look(true);
    await pass(20_000);
    look(false);
    await pass(10_100);
    expect(region()).toBe('ready');
    expect(heard.offline).toBeUndefined();
    expect(asked).toHaveLength(3);
  });
});

describe('old data and a server that refuses', () => {
  const goneOld = async () => {
    const opened = await open(['/accounts', '/goals']);
    await pass(1000);
    server = (path) => (path === '/me' ? {} : { status: 500 });
    asked = [];
    await pass(OLD_AFTER);
    return opened;
  };
  const minutes = () =>
    asked.filter(({ path }) => path === '/accounts').map(({ at }) => Math.round(at / MINUTE));
  const gaps = (at: number[]) => at.slice(1).map((one, i) => one - at[i]!);

  it('is asked at once, then after 1, 2, 5 and 15 minutes, and once each time', async () => {
    await goneOld();
    await pass(60 * MINUTE);
    const at = minutes();
    expect(gaps(at).slice(0, 6)).toEqual([1, 2, 5, 15, 15, 15]);
    expect(count('/goals')).toBe(at.length);
  });

  it('is asked as often as at first once a person has asked', async () => {
    const { qc } = await goneOld();
    await pass(30 * MINUTE);
    void qc.refetchQueries({ queryKey: ['accounts'] });
    await pass(5000);
    asked = [];
    await pass(9 * MINUTE);
    expect(gaps(minutes())).toEqual([2, 5]);
  });

  it('is asked as often as at first when somebody is back', async () => {
    const look = background();
    await goneOld();
    await pass(30 * MINUTE);
    look(true);
    await pass(MINUTE);
    asked = [];
    look(false);
    await pass(9 * MINUTE);
    expect(asked.length).toBeGreaterThanOrEqual(6);
  });

  it('is seen to be old the moment somebody is back, not a minute later', async () => {
    const look = background();
    await open();
    await pass(1000);
    look(true);
    vi.setSystemTime(Date.now() + 2 * OLD_AFTER);
    asked = [];
    look(false);
    await pass(500);
    expect(count('/accounts')).toBe(1);
  });

  it('starts from the beginning after an answer', async () => {
    const { line } = await goneOld();
    await pass(10 * MINUTE);
    expect(line()).toContain('Данные');
    server = () => ({});
    await pass(15 * MINUTE + 2 * HIDE_AFTER);
    expect(line()).toBe('');
    server = (path) => (path === '/me' ? {} : { status: 500 });
    asked = [];
    await pass(OLD_AFTER + 5 * MINUTE);
    expect(gaps(minutes()).slice(0, 2)).toEqual([1, 2]);
  });
});

/* A list of Spends is several requests, and a later one may be the one that hangs. */
it('a second page that hangs says so as a first one does, and «Повторить» joins it', async () => {
  const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
  connectionOf(qc);
  const api = createApiClient('http://api.test', async () => null, undefined, watchReads(qc));
  const page = (next: string | null) =>
    new Response(JSON.stringify({ items: [], next })).body as ReadableStream;
  server = () =>
    count('/spends') === 0
      ? { body: () => page('two') }
      : { after: 30_000, body: () => page(null) };
  const { wrapper } = await mountAt(
    defineComponent({
      setup() {
        useQuery({
          queryKey: ['spends'],
          queryFn: () =>
            spendsApi(api).since({ from: '2026-11-01', knownAfter: '2026-11-01T00:00:00Z' }, true),
        });
        const { state, retry, retrying } = useReadRegion({ keys: () => [['spends']] });
        return () => h('button', { disabled: retrying.value, onClick: retry }, state.value);
      },
    }),
    '/',
    api.fetch,
    {},
    false,
    qc,
  );
  unmount = () => {
    wrapper.unmount();
    qc.clear();
  };
  const button = () => wrapper.get('button');
  await pass(11_900);
  expect(count('/spends')).toBe(2);
  expect(button().text()).toBe('loading');
  await pass(300);
  expect(button().text()).toBe('offline');
  await button().trigger('click');
  expect(button().attributes('disabled')).toBeDefined();
  await pass(18_000);
  expect(button().text()).toBe('ready');
  expect(count('/spends')).toBe(2);
});

/* A balance is new and the Spends it was written after are still on their way. */
it('says at once that it reads anew, and after 12 s that there is no list', async () => {
  const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
  connectionOf(qc);
  const api = createApiClient('http://api.test', async () => null, undefined, watchReads(qc));
  const at = (version: string) => [
    { id: 'a', hasSpends: true, current: { id: 'e', version }, balance: '1' },
  ];
  const empty = () =>
    new Response(JSON.stringify({ items: [], next: null })).body as ReadableStream;
  server = (path) =>
    path.startsWith('/spends')
      ? { after: count('/spends') === 0 ? 0 : 30_000, body: empty }
      : { after: 0, body: () => new Response('[]').body as ReadableStream };
  qc.setQueryDefaults(ACCOUNTS_KEY, { staleTime: Number.POSITIVE_INFINITY });
  qc.setQueryData(ACCOUNTS_KEY, at('1'));
  const { wrapper } = await mountAt(
    defineComponent({
      setup() {
        const { spends, isLoading } = useSpends({
          from: '2026-11-01',
          knownAfter: '2026-11-01T00:00:00Z',
        });
        const { state, retry } = useReadRegion({ ready: () => true });
        useOldNumbers(() => isLoading.value);
        return () => [
          h(ConnectionMark),
          h('button', { onClick: retry }, [
            state.value,
            isLoading.value ? 'loading' : spends.value ? 'list' : 'none',
          ]),
        ];
      },
    }),
    '/',
    api.fetch,
    {},
    false,
    qc,
    'ru',
  );
  unmount = () => {
    wrapper.unmount();
    qc.clear();
  };
  const seen = () => [
    wrapper.get('[data-testid="connection"]').text().trim(),
    wrapper.get('button').text(),
  ];
  await pass(1000);
  expect(seen()).toEqual(['', 'readylist']);
  qc.setQueryData(ACCOUNTS_KEY, at('2'));
  await pass(50);
  expect(seen()).toEqual(['Обновляем…', 'readyloading']);
  await pass(11_900);
  expect(seen()[1]).toBe('readyloading');
  await pass(200);
  expect(seen()[1]).toBe('readynone');
  await wrapper.get('button').trigger('click');
  await pass(18_000);
  expect(seen()[1]).toBe('readylist');
  expect(count('/spends')).toBe(2);
});

/* The list on the device does not know the account a form names, and the server is slow to tell. */
it('a form says why it waits for its account, and goes on by itself once it is here', async () => {
  const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
  qc.setQueryData(ACCOUNTS_KEY, []);
  const api = createApiClient('http://api.test', async () => null, undefined, watchReads(qc));
  server = () => ({ after: 30_000 });
  vi.spyOn(Response.prototype, 'json').mockResolvedValue([]);
  const { wrapper } = await mountAt(
    defineComponent({
      setup() {
        const { problem, retry, retrying, gone } = useNamedAccounts(
          () => ['one'],
          () => false,
        );
        return () =>
          h(
            'button',
            { disabled: retrying.value, onClick: retry },
            gone('one') ? 'gone' : String(problem.value),
          );
      },
    }),
    '/',
    api.fetch,
    {},
    false,
    qc,
  );
  unmount = () => {
    wrapper.unmount();
    qc.clear();
  };
  const button = () => wrapper.get('button');
  const accounts = () => count('/accounts');
  await pass(11_900);
  expect(button().text()).toBe('undefined');
  await pass(200);
  expect(button().text()).toBe('offline');
  await button().trigger('click');
  expect(button().attributes('disabled')).toBeDefined();
  await pass(13_000);
  expect(button().text()).toBe('offline');
  expect(button().attributes('disabled')).toBeUndefined();
  await pass(5000);
  expect(button().text()).toBe('gone');
  expect(accounts()).toBe(1);
});
