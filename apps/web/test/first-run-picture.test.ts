import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { onlineManager } from '@tanstack/vue-query';
import { acc, json } from './fixtures/income-mount';
import { privacyDevice } from './fixtures/privacy-tab';

/** TASK-122: the first column comes up out of the ground when there is something new in it, and only then. */
const device = vi.hoisted(() => ({
  session: null as { access_token: string; user: { id: string; email: string } } | null,
  drawn: [] as boolean[],
}));
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: device.session }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  }),
}));
vi.mock('@/shared/relief', async (original) => ({
  ...(await original<object>()),
  /* The stage decides at mount whether to raise the month, so what it is mounted with is the answer. */
  ReliefStage: defineComponent({
    props: { rise: Boolean },
    setup(props) {
      device.drawn.push(props.rise);
      return () => h('i');
    },
  }),
}));

const { $, A, fakeServer, openApp, sessionOf, settle } = await import('./fixtures/first-run-app');
const { ACCOUNTS_KEY } = await import('../src/modules/accounts/index.js');

let server: ReturnType<typeof fakeServer>;
let running: Awaited<ReturnType<typeof openApp>>;
/** What the server has now; `held`, it answers only once the returned function is called. */
function has(balance: string, held = false) {
  let arrive = () => {};
  const free = held ? new Promise<void>((resolve) => (arrive = resolve)) : null;
  server.routes = (path) => {
    if (path !== '/accounts') return undefined;
    const list = () =>
      json([acc('a1111111-1111-4111-8111-111111111111', 'USD', { name: 'Карта', balance })]);
    return free ? free.then(list) : list();
  };
  return arrive;
}
async function goTo(step: string) {
  await running.router.push(`/start/${step}`);
  await settle();
}
async function begin(store = privacyDevice()) {
  running = await openApp({ server, store });
  await vi.waitFor(() => expect($('main h1')).not.toBeNull(), { timeout: 5000 });
}

beforeEach(() => {
  server = fakeServer();
  device.session = sessionOf(A);
  device.drawn = [];
  onlineManager.setOnline(true);
});
afterEach(async () => {
  await running?.close();
});

describe('the first column', () => {
  it('rises once for a total, and again when the total is another', async () => {
    has('1500');
    await begin();
    await goTo('accounts');
    expect(device.drawn).toEqual([true]);
    await goTo('income');
    await goTo('accounts');
    await goTo('ready');
    expect(device.drawn).toEqual([true, false, false]);

    await goTo('income');
    // Something in the shell may read the accounts too, so the new list is held until the step is open.
    const arrive = has('2500', true);
    void running.queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY });
    await goTo('accounts');
    expect(device.drawn.slice(3)).toEqual([false]);
    arrive();
    await settle();
    // The old total was there first, and the new one came to an open step.
    expect(device.drawn.slice(3)).toEqual([false, true]);
  });

  it('stands the same whatever the total does while amounts are hidden', async () => {
    const store = privacyDevice();
    store.rows.set(A, {
      version: 1,
      owner: A,
      hidden: true,
      hideGeneration: 1,
      revision: 0,
      binding: null,
    });
    has('1500');
    await begin(store);
    await goTo('accounts');
    await goTo('income');
    has('2500');
    await running.queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY });
    await settle();
    await goTo('accounts');
    expect(device.drawn).toEqual([false, false]);
  });
});
