import { QueryClient, onlineManager, useQuery } from '@tanstack/vue-query';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, KeepAlive, ref } from 'vue';
import ConnectionMark from '../src/app/ConnectionMark.vue';
import { ASK_EVERY, HIDE_AFTER, OLD_AFTER, SHOW_AFTER } from '../src/app/connection-mark.js';
import { REFRESH_AFTER } from '../src/app/refreshing.js';
import { followShellReads, ScreenReads } from '../src/app/screen-reads.js';
import { connectionOf } from '../src/shared/api/connection.js';
import { mountAt } from './fixtures/income-mount.js';

const T0 = new Date('2026-12-20T12:40:00').getTime();
const SETTLE = 200;
type Reply = unknown | Error;

let replies: Record<string, Reply>;
let asked: string[];
let unmount: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  replies = { accounts: ['a'], me: { id: 'me' } };
  asked = [];
});
afterEach(() => {
  unmount?.();
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flushPromises();
};

/**
 * The mark above a screen that reads `keys`. The profile is read by the app
 * itself, as in `AccountApp`, and `shell` by what stands around the screen.
 */
async function open(
  keys: string[][] = [['accounts']],
  locale: 'ru' | 'en' = 'ru',
  qc = client(),
  shell: string[][] = [],
) {
  const screen = ref(keys);
  const locked = ref(false);
  const read = (key: string[]) =>
    defineComponent({
      setup() {
        useQuery({
          queryKey: key,
          queryFn: async () => {
            asked.push(key.join('/'));
            const reply = replies[key.join('/')];
            if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
            if (reply instanceof Error) throw reply;
            return reply;
          },
        });
        return () => null;
      },
    });
  const readers = new Map<string, ReturnType<typeof read>>();
  const reader = (key: string[]) => {
    const id = key.join('/');
    if (!readers.has(id)) readers.set(id, read(key));
    return h(readers.get(id)!, { key: id });
  };
  const around = shell.map(read);
  const Account = defineComponent({
    setup() {
      followShellReads();
      return () => [
        h(ConnectionMark),
        reader(['me']),
        h(ScreenReads, null, { default: () => screen.value.map(reader) }),
        ...around.map((part) => h(part)),
      ];
    },
  });
  const { wrapper } = await mountAt(
    defineComponent({
      setup: () => () => h(KeepAlive, null, { default: () => (locked.value ? null : h(Account)) }),
    }),
    '/',
    async () => new Response('[]'),
    {},
    false,
    qc,
    locale,
  );
  unmount = () => wrapper.unmount();
  await pass(SETTLE);
  const text = () => wrapper.get('[data-testid="connection"]').text().replace(/\s+/g, ' ');
  const said = () => wrapper.get('[role="status"]').text();
  return { wrapper, qc, screen, locked, text, said };
}
const client = () => {
  const qc = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: 60_000,
        gcTime: Number.POSITIVE_INFINITY,
        networkMode: 'offlineFirst',
      },
    },
  });
  connectionOf(qc);
  return qc;
};

describe('the mark of the connection', () => {
  it('says nothing while all is well', async () => {
    const { text, wrapper } = await open();
    await pass(SHOW_AFTER * 2);
    expect(text()).toBe('');
    expect(wrapper.find('[data-mark]').exists()).toBe(false);
  });

  it('names a lost network and when the data was received', async () => {
    const { text } = await open();
    onlineManager.setOnline(false);
    await pass(SHOW_AFTER);
    expect(text()).toBe('Нет связи. Данные на 12:40');
  });

  it('never blinks at a short drop', async () => {
    const { text } = await open();
    onlineManager.setOnline(false);
    await pass(SHOW_AFTER - 100);
    onlineManager.setOnline(true);
    await pass(SHOW_AFTER * 2);
    expect(text()).toBe('');
    onlineManager.setOnline(false);
    await pass(SHOW_AFTER - 100);
    expect(text()).toBe('');
  });

  it('stays through a connection that is back for a moment only', async () => {
    const { text } = await open();
    onlineManager.setOnline(false);
    await pass(SHOW_AFTER);
    onlineManager.setOnline(true);
    await pass(HIDE_AFTER - 100);
    onlineManager.setOnline(false);
    await pass(HIDE_AFTER * 2);
    expect(text()).toContain('Нет связи.');
    onlineManager.setOnline(true);
    await pass(HIDE_AFTER);
    expect(text()).toBe('');
  });

  it('says so from the first frame when the app is opened without a network', async () => {
    onlineManager.setOnline(false);
    replies = { accounts: new TypeError('Failed to fetch'), me: new TypeError('Failed to fetch') };
    const { text } = await open();
    expect(text()).toBe('Нет связи.');
  });

  it('puts no time on data the server never gave', async () => {
    const qc = client();
    qc.setQueryData(['accounts'], ['typed here']);
    const { text } = await open([['accounts']], 'ru', qc);
    onlineManager.setOnline(false);
    await pass(SHOW_AFTER);
    expect(text()).toBe('Нет связи.');
  });

  it('tells a silent server from a lost network', async () => {
    const { text, qc } = await open();
    replies = { accounts: new TypeError('Failed to fetch'), me: new TypeError('Failed to fetch') };
    void qc.refetchQueries({ queryKey: ['accounts'] });
    await pass(SHOW_AFTER);
    expect(text()).toBe('Сервер не отвечает. Данные на 12:40');
  });

  /* One sent before the network was back fails after it, and says nothing of the server. */
  it('does not blame the server for one lost request: it asks once more first', async () => {
    const { text, qc } = await open();
    replies.accounts = new TypeError('Failed to fetch');
    void qc.refetchQueries({ queryKey: ['accounts'] });
    await pass(0);
    replies.accounts = ['a'];
    asked = [];
    for (let i = 0; i < 40; i++) {
      await pass(500);
      expect(text()).toBe('');
    }
    expect(asked).toEqual(['me', 'accounts']);
  });

  it('does not hammer a server that answers for the profile and for nothing else', async () => {
    const { text, qc } = await open();
    replies.accounts = new TypeError('Failed to fetch');
    void qc.refetchQueries({ queryKey: ['accounts'] });
    await pass(ASK_EVERY);
    asked = [];
    for (let i = 0; i < 8; i++) {
      await pass(ASK_EVERY / 2);
      expect(text()).toBe('Сервер не отвечает. Данные на 12:40');
    }
    expect(asked.length).toBeLessThanOrEqual(10);
  });

  it('asks a silent server again by itself, and reads the screen anew once it answers', async () => {
    const { text, qc } = await open();
    replies = { accounts: new TypeError('Failed to fetch'), me: new TypeError('Failed to fetch') };
    void qc.refetchQueries({ queryKey: ['accounts'] });
    await pass(SHOW_AFTER);
    asked = [];
    await pass(ASK_EVERY);
    expect(asked).toEqual(['me']);
    replies = { accounts: ['a'], me: { id: 'me' } };
    asked = [];
    await pass(ASK_EVERY);
    expect(asked).toEqual(['me', 'accounts']);
    await pass(HIDE_AFTER);
    expect(text()).toBe('');
    asked = [];
    await pass(ASK_EVERY * 2);
    expect(asked).toEqual([]);
  });

  it('dates data that is old though there is a connection, once asking again did not help', async () => {
    const { text, said } = await open();
    replies.accounts = new Error('500');
    await pass(OLD_AFTER - 60_000);
    expect(text()).toBe('');
    asked = [];
    await pass(3 * 60_000);
    expect(asked).toContain('accounts');
    expect(said()).toBe('Данные давно не обновлялись.');
    expect(text()).toBe('Данные давно не обновлялись. Данные на 12:40');
  });

  it('reads an open screen anew once it has grown old, and says nothing when that helps', async () => {
    const { text } = await open();
    await pass(OLD_AFTER + 3 * 60_000);
    expect(asked.filter((key) => key === 'accounts')).toHaveLength(2);
    expect(text()).toBe('');
  });
});

describe('asking again', () => {
  const lost = () => new TypeError('Failed to fetch');
  const silence = () => (replies = { accounts: lost(), me: lost() });

  /* The clock of a laptop that slept: the timers stood, and TanStack marked nothing stale. */
  it('reads anew after the clock has leapt, and says nothing when that helps', async () => {
    const { text } = await open();
    asked = [];
    vi.setSystemTime(T0 + 8 * OLD_AFTER);
    await pass(60_000);
    expect(asked).toContain('accounts');
    await pass(SHOW_AFTER);
    expect(text()).toBe('');
  });

  it('goes on trying to renew what is old, less and less often, and only what is old', async () => {
    replies.goals = [];
    const { text, qc } = await open([['accounts'], ['goals']]);
    replies.accounts = new Error('500');
    await pass(OLD_AFTER + 2 * 60_000);
    expect(text()).toContain('Данные на 12:40');
    void qc.refetchQueries({ queryKey: ['goals'] });
    await pass(0);
    asked = [];
    await pass(5 * 60_000);
    /* A minute after the person’s own read, and two after that. */
    expect(asked).toEqual(Array(2).fill('accounts'));
    replies.accounts = ['a'];
    await pass(3 * 60_000 + 2 * HIDE_AFTER);
    expect(text()).toBe('');
    asked = [];
    await pass(5 * 60_000);
    expect(asked).toEqual([]);
  });

  it('asks nothing behind the lock, and goes on once it opens', async () => {
    const { text, qc, locked } = await open();
    silence();
    void qc.refetchQueries({ queryKey: ['accounts'] });
    await pass(SHOW_AFTER);
    locked.value = true;
    await pass(100);
    asked = [];
    await pass(4 * ASK_EVERY);
    expect(asked).toEqual([]);
    locked.value = false;
    await pass(2000);
    expect(asked).toEqual(['me']);
    expect(text()).toBe('Сервер не отвечает. Данные на 12:40');
    replies = { accounts: ['a'], me: { id: 'me' } };
    await pass(ASK_EVERY + HIDE_AFTER);
    expect(text()).toBe('');
  });

  it('stops while nobody looks at the app, and goes on when they are back', async () => {
    const { qc } = await open();
    const hidden = vi.spyOn(document, 'hidden', 'get');
    const look = (away: boolean) => {
      hidden.mockReturnValue(away);
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      silence();
      void qc.refetchQueries({ queryKey: ['accounts'] });
      await pass(SHOW_AFTER);
      look(true);
      asked = [];
      await pass(4 * ASK_EVERY);
      expect(asked).toEqual([]);
      look(false);
      await pass(2000);
      expect(asked).toEqual(['me']);
    } finally {
      hidden.mockRestore();
    }
  });

  it('keeps its pace when the clock is put back', async () => {
    const { qc } = await open();
    silence();
    void qc.refetchQueries({ queryKey: ['accounts'] });
    await pass(SHOW_AFTER);
    replies = { accounts: ['a'], me: { id: 'me' } };
    await pass(ASK_EVERY + HIDE_AFTER);
    vi.setSystemTime(Date.now() - 2 * OLD_AFTER);
    silence();
    void qc.refetchQueries({ queryKey: ['accounts'] });
    await pass(0);
    asked = [];
    await pass(4 * ASK_EVERY);
    expect(asked.length).toBeGreaterThanOrEqual(3);
  });

  it('says so in an app built when the server was silent already and nothing is kept', async () => {
    const qc = client();
    silence();
    await qc.fetchQuery({ queryKey: ['x'], queryFn: () => Promise.reject(lost()) }).catch(() => 0);
    qc.removeQueries();
    const { text } = await open([['accounts']], 'ru', qc);
    await pass(SHOW_AFTER);
    expect(text()).toBe('Сервер не отвечает.');
  });
});

describe('the time of a screen', () => {
  it('is not that of what the shell around it holds', async () => {
    replies = { ...replies, goals: [] };
    const { text, screen } = await open([['accounts']], 'ru', client(), [['accounts']]);
    await pass(10 * 60_000);
    screen.value = [['goals']];
    await pass(SETTLE);
    onlineManager.setOnline(false);
    await pass(SHOW_AFTER);
    expect(text()).toContain('12:50');
    /* The same answer on a screen that is made of it. */
    screen.value = [['goals'], ['accounts']];
    await pass(SETTLE);
    expect(text()).toContain('12:40');
  });

  it('is that of the oldest answer it is made of, and follows the screen', async () => {
    replies = { ...replies, 'balances/1': [], goals: [] };
    const { text, screen } = await open([['balances', '1']]);
    screen.value = [];
    await pass(10 * 60_000);
    screen.value = [['accounts']];
    await pass(SETTLE);
    onlineManager.setOnline(false);
    await pass(SHOW_AFTER);
    expect(text()).toContain('12:50');
    screen.value = [['accounts'], ['balances', '1']];
    await pass(SETTLE);
    expect(text()).toContain('12:40');
  });

  it('is not that of a rate or of a list of currencies', async () => {
    replies = { ...replies, rates: [], currencies: [] };
    const { text, screen } = await open([['rates'], ['currencies']]);
    screen.value = [];
    await pass(10 * 60_000);
    /* Read ten minutes later, and the reference lists then fail to refresh. */
    replies = { ...replies, rates: new Error('500'), currencies: new Error('500') };
    screen.value = [['rates'], ['currencies'], ['accounts']];
    await pass(SETTLE);
    onlineManager.setOnline(false);
    await pass(SHOW_AFTER);
    expect(text()).toContain('12:50');
  });

  it('is not there for a screen whose money never came', async () => {
    replies.goals = new TypeError('Failed to fetch');
    replies.me = { id: 'me' };
    const { text } = await open([['goals']]);
    onlineManager.setOnline(false);
    await pass(SHOW_AFTER);
    expect(text()).toBe('Нет связи.');
  });

  it('is that of the profile on a screen without money', async () => {
    const { text } = await open([]);
    onlineManager.setOnline(false);
    await pass(SHOW_AFTER);
    expect(text()).toContain('12:40');
  });

  it('takes the day with it on another day', async () => {
    const { text } = await open();
    onlineManager.setOnline(false);
    await pass(24 * 60 * 60 * 1000);
    expect(text()).toBe('Нет связи. Данные на 20 декабря, 12:40');
  });

  it('is written in the language of the reader', async () => {
    const { text } = await open([['accounts']], 'en');
    onlineManager.setOnline(false);
    await pass(24 * 60 * 60 * 1000);
    expect(text()).toMatch(/^No connection\. Data as of Dec 20, 12:40\sPM$/);
  });
});

it('announces the state once: neither the time nor another screen is read out', async () => {
  const { wrapper, screen, said } = await open();
  const heard: string[] = [];
  const region = wrapper.get('[role="status"]').element;
  /*
   * Read at every step and not by a MutationObserver: happy-dom keeps its listener by
   * a WeakRef alone, so a garbage collection on the way leaves nothing heard.
   */
  const listen = async (ms: number) => {
    for (let at = 0; at < ms; at += 1000) {
      await pass(1000);
      const text = region.textContent!.trim();
      if (text !== (heard.at(-1) ?? '')) heard.push(text);
    }
  };
  onlineManager.setOnline(false);
  await listen(SHOW_AFTER);
  replies.goals = [];
  screen.value = [['goals']];
  await listen(5 * 60_000);
  expect(heard).toEqual(['Нет связи.']);
  expect(said()).not.toContain('Данные');
});

describe('a screen read anew', () => {
  const slowly = (ms: number) => new Promise((resolve) => setTimeout(() => resolve(['b']), ms));

  it('says so once it takes a while, to the eye alone, and is quiet again after', async () => {
    const { qc, wrapper, text, said } = await open();
    replies.accounts = slowly(REFRESH_AFTER * 2);
    void qc.invalidateQueries({ queryKey: ['accounts'] });
    await pass(REFRESH_AFTER - 100);
    expect(text()).toBe('');
    await pass(200);
    expect(text()).toBe('Обновляем…');
    expect(said()).toBe('');
    expect(wrapper.get('[data-mark]').attributes('data-mark')).toBe('refreshing');
    await pass(REFRESH_AFTER);
    expect(text()).toBe('');
    expect(wrapper.find('[data-mark]').exists()).toBe(false);
  });

  it('is not one that has nothing yet, nor one the shell alone reads', async () => {
    replies.accounts = slowly(REFRESH_AFTER * 3);
    const first = await open();
    await pass(REFRESH_AFTER * 2);
    expect(first.text()).toBe('');
    first.wrapper.unmount();
    replies.accounts = ['a'];
    const { qc, text } = await open([['goals']], 'ru', client(), [['accounts']]);
    replies.accounts = slowly(REFRESH_AFTER * 3);
    void qc.invalidateQueries({ queryKey: ['accounts'] });
    await pass(REFRESH_AFTER * 2);
    expect(text()).toBe('');
  });

  it('gives way to what there is to say of the connection', async () => {
    const { qc, text } = await open();
    replies.accounts = slowly(SHOW_AFTER * 3);
    void qc.invalidateQueries({ queryKey: ['accounts'] });
    await pass(REFRESH_AFTER + 100);
    expect(text()).toBe('Обновляем…');
    onlineManager.setOnline(false);
    await pass(SHOW_AFTER);
    expect(text()).toBe('Нет связи. Данные на 12:40');
  });
});
