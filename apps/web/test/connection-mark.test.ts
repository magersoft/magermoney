import { QueryClient, onlineManager, useQuery } from '@tanstack/vue-query';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import ConnectionMark from '../src/app/ConnectionMark.vue';
import { ASK_EVERY, HIDE_AFTER, OLD_AFTER, SHOW_AFTER } from '../src/app/connection-mark.js';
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

/** The mark above a screen that reads `keys`; the profile is read by the app itself, as in `AccountApp`. */
async function open(keys: string[][] = [['accounts']], locale: 'ru' | 'en' = 'ru', qc = client()) {
  const screen = ref(keys);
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
  const { wrapper } = await mountAt(
    defineComponent({
      setup: () => () => [h(ConnectionMark), reader(['me']), ...screen.value.map(reader)],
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
  return { wrapper, qc, screen, text, said };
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
    expect(text()).toBe('Нет сети. Данные на 12:40');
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
    expect(text()).toContain('Нет сети.');
    onlineManager.setOnline(true);
    await pass(HIDE_AFTER);
    expect(text()).toBe('');
  });

  it('says so from the first frame when the app is opened without a network', async () => {
    onlineManager.setOnline(false);
    replies = { accounts: new TypeError('Failed to fetch'), me: new TypeError('Failed to fetch') };
    const { text } = await open();
    expect(text()).toBe('Нет сети.');
  });

  it('puts no time on data the server never gave', async () => {
    const qc = client();
    qc.setQueryData(['accounts'], ['typed here']);
    const { text } = await open([['accounts']], 'ru', qc);
    onlineManager.setOnline(false);
    await pass(SHOW_AFTER);
    expect(text()).toBe('Нет сети.');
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

describe('the time of a screen', () => {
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
    expect(text()).toBe('Нет сети. Данные на 20 декабря, 12:40');
  });

  it('is written in the language of the reader', async () => {
    const { text } = await open([['accounts']], 'en');
    onlineManager.setOnline(false);
    await pass(24 * 60 * 60 * 1000);
    expect(text()).toMatch(/^No network\. Data as of Dec 20, 12:40\sPM$/);
  });
});

it('announces the state once: neither the time nor another screen is read out', async () => {
  const { wrapper, screen, said } = await open();
  const heard: string[] = [];
  const region = wrapper.get('[role="status"]').element;
  const live = new MutationObserver(() => heard.push(region.textContent!.trim()));
  live.observe(region, { childList: true, characterData: true, subtree: true });
  onlineManager.setOnline(false);
  await pass(SHOW_AFTER);
  replies.goals = [];
  screen.value = [['goals']];
  await pass(5 * 60_000);
  live.disconnect();
  expect(heard).toEqual(['Нет сети.']);
  expect(said()).not.toContain('Данные');
});
