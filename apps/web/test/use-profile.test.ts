import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import {
  QueryClient,
  VueQueryPlugin,
  dehydrate,
  hydrate,
  onlineManager,
  type DehydratedState,
} from '@tanstack/vue-query';
import type { ProfileDto } from '@magermoney/contracts';
import { API_KEY } from '../src/shared/api/use-api.js';
import { useProfile } from '../src/modules/profile/application/use-profile.js';
import {
  PROFILE_KEY,
  registerProfileMutations,
} from '../src/modules/profile/application/mutation-defaults.js';
import {
  retryUnsaved,
  unsavedWrites,
  watchUnsavedWrites,
} from '../src/shared/api/unsaved-writes.js';

const profile: ProfileDto = {
  id: '11111111-1111-4111-8111-111111111111',
  displayName: null,
  locale: 'ru',
  defaultCurrency: 'EUR',
  reportingCurrencies: ['EUR', 'USD'],
  onboardingCompletedAt: null,
  avatarEmoji: null,
  avatarColor: null,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A PATCH that never settles until the test lets it, so the optimistic value can be observed. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mountProfile(fetchImpl: (path: string, init?: RequestInit) => Promise<Response>) {
  let api!: ReturnType<typeof useProfile>;
  const Probe = defineComponent({
    setup() {
      api = useProfile();
      return () => h('div');
    },
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = mount(Probe, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
      provide: { [API_KEY as unknown as string]: { fetch: fetchImpl } },
    },
  });
  return { wrapper, api: () => api, queryClient };
}

describe('useProfile', () => {
  it('reads the profile through the API', async () => {
    const { api } = mountProfile(async () => json(profile));
    await flushPromises();

    expect(api().profile.value).toEqual(profile);
  });

  it('shows the new value before the PATCH answers and rolls back when it fails', async () => {
    const patch = deferred<Response>();
    const fetchImpl = vi.fn(async (_path: string, init?: RequestInit) =>
      init?.method === 'PATCH' ? patch.promise : json(profile),
    );
    const { api } = mountProfile(fetchImpl);
    await flushPromises();

    const updated = api().update({ defaultCurrency: 'USD' });
    await nextTick();
    await flushPromises();

    expect(api().profile.value?.defaultCurrency).toBe('USD');

    patch.reject(new Error('offline'));
    await updated.catch(() => undefined);
    await flushPromises();

    expect(api().profile.value?.defaultCurrency).toBe('EUR');
  });

  /*
   * Leafing through the avatar grid with the arrow keys saves on every step.
   * Two PATCHes in flight at once can land in either order, and the server
   * would keep whichever came last rather than the one picked last.
   */
  it('sends one write at a time, in the order they were made', async () => {
    const first = deferred<Response>();
    const bodies: string[] = [];
    const fetchImpl = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method !== 'PATCH') return json(profile);
      bodies.push(String(init.body));
      return bodies.length === 1 ? first.promise : json({ ...profile, avatarEmoji: '🐻' });
    });
    const { api } = mountProfile(fetchImpl);
    await flushPromises();

    const a = api().update({ avatarEmoji: '🦊' });
    const b = api().update({ avatarEmoji: '🐻' });
    await flushPromises();
    expect(bodies).toHaveLength(1);

    first.resolve(json({ ...profile, avatarEmoji: '🦊' }));
    await Promise.all([a, b]);
    expect(bodies.map((body) => JSON.parse(body).avatarEmoji)).toEqual(['🦊', '🐻']);
  });

  /**
   * A server that keeps a profile and holds every PATCH until the test lets it
   * go, so the queue can be looked at in the middle.
   */
  function slowServer(from: Partial<ProfileDto> = {}) {
    let stored = { ...profile, ...from };
    const gates: { body: Partial<ProfileDto>; answer: (status?: number) => Promise<void> }[] = [];
    let reads = 0;
    const fetch = async (_path: string, init?: RequestInit) => {
      if (init?.method !== 'PATCH') {
        reads += 1;
        return json(stored);
      }
      const body = JSON.parse(String(init.body)) as Partial<ProfileDto>;
      const gate = deferred<Response>();
      gates.push({
        body,
        answer: async (status = 200) => {
          if (status === 200) stored = { ...stored, ...body };
          gate.resolve(
            status === 200 ? json(stored) : json({ code: 'INTERNAL', message: 'No' }, status),
          );
          await flushPromises();
        },
      });
      return gate.promise;
    };
    return { fetch, gates, stored: () => stored, reads: () => reads };
  }
  const order = (...codes: string[]) => ({
    reportingCurrencies: codes,
    defaultCurrency: codes[0] as string,
  });

  /*
   * Found on a slow network: the read after the first answer brought back what
   * the server held, the list jumped a step back, and the next press was
   * counted from there. A step of the order was lost without a word.
   */
  it('does not go back a step while the next write is still in the queue', async () => {
    const server = slowServer();
    const { api } = mountProfile(server.fetch);
    await flushPromises();
    const shown = () => api().profile.value?.reportingCurrencies;

    const a = api().update(order('USD', 'EUR'));
    const b = api().update(order('USD', 'EUR', 'PLN'));
    await flushPromises();
    const before = server.reads();
    await server.gates[0]!.answer();
    expect(shown()).toEqual(['USD', 'EUR', 'PLN']);
    expect(server.reads()).toBe(before);

    await server.gates[1]!.answer();
    await Promise.all([a, b]);
    // The queue is empty: now what the server holds is read, once.
    expect(server.reads()).toBe(before + 1);
    expect(shown()).toEqual(['USD', 'EUR', 'PLN']);
  });

  it('keeps a queued write on screen when something else reads the profile meanwhile', async () => {
    const server = slowServer();
    const { api, queryClient } = mountProfile(server.fetch);
    await flushPromises();
    const a = api().update({ locale: 'en' });
    const b = api().update({ avatarEmoji: '🐻' });
    await flushPromises();
    await queryClient.refetchQueries({ queryKey: PROFILE_KEY });
    expect(api().profile.value).toMatchObject({ locale: 'en', avatarEmoji: '🐻' });
    await server.gates[0]!.answer();
    await server.gates[1]!.answer();
    await Promise.all([a, b]);
  });

  /*
   * The second order was worked out from the first one, so it carries the
   * change the server refused. Sent, it would save that change after the
   * person was told it had gone back.
   */
  it('does not send an order built on a refused one, and tells both', async () => {
    const server = slowServer();
    const { api } = mountProfile(server.fetch);
    await flushPromises();
    const a = api().update(order('USD', 'EUR'));
    const b = api().update(order('USD', 'EUR', 'PLN'));
    await flushPromises();
    const outcomes = Promise.allSettled([a, b]);
    await server.gates[0]!.answer(500);

    expect((await outcomes).map((o) => o.status)).toEqual(['rejected', 'rejected']);
    await flushPromises();
    expect(server.gates).toHaveLength(1);
    expect(api().profile.value?.reportingCurrencies).toEqual(['EUR', 'USD']);
    expect(server.stored()).toMatchObject(order('EUR', 'USD'));

    // And the next one goes out as usual.
    const c = api().update(order('USD', 'EUR'));
    await flushPromises();
    await server.gates[1]!.answer();
    await c;
    expect(server.stored().reportingCurrencies).toEqual(['USD', 'EUR']);
  });

  it('still sends a write that owes nothing to the refused one, and keeps it on screen', async () => {
    const server = slowServer();
    const { api } = mountProfile(server.fetch);
    await flushPromises();
    const a = api().update(order('USD', 'EUR'));
    const b = api().update({ avatarEmoji: '🐻' });
    const refused = a.catch(() => 'refused');
    await flushPromises();
    await server.gates[0]!.answer(500);

    expect(await refused).toBe('refused');
    expect(api().profile.value).toMatchObject({ ...order('EUR', 'USD'), avatarEmoji: '🐻' });
    await server.gates[1]!.answer();
    await b;
    expect(server.stored()).toMatchObject({ ...order('EUR', 'USD'), avatarEmoji: '🐻' });
  });

  describe('after a restart', () => {
    const OWNER = profile.id;
    const clients: QueryClient[] = [];
    const client = () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      qc.mount();
      clients.push(qc);
      return qc;
    };
    afterEach(() => {
      onlineManager.setOnline(true);
      for (const qc of clients.splice(0)) qc.unmount();
    });

    /** Two orders made with no connection, and the tab closed on them. */
    async function parkedTwo(): Promise<DehydratedState> {
      const qc = client();
      onlineManager.setOnline(false);
      const down = async () => {
        throw new TypeError('Failed to fetch');
      };
      registerProfileMutations(qc, { fetch: down }, () => OWNER);
      qc.setQueryData(PROFILE_KEY, profile);
      for (const input of [order('USD', 'EUR'), order('USD', 'EUR', 'PLN')]) {
        const m = qc.getMutationCache().build(qc, { mutationKey: [...PROFILE_KEY, 'update'] });
        void m.execute({ ownerId: OWNER, input } as never).catch(() => undefined);
        await flushPromises();
      }
      await vi.waitFor(
        () =>
          expect(
            qc
              .getMutationCache()
              .getAll()
              .map((m) => m.state.isPaused),
          ).toEqual([true, true]),
        { timeout: 3000 },
      );
      const stored = JSON.parse(JSON.stringify(dehydrate(qc))) as DehydratedState;
      onlineManager.setOnline(true);
      qc.clear();
      return stored;
    }
    function restart(server: ReturnType<typeof slowServer>, stored: DehydratedState) {
      const qc = client();
      registerProfileMutations(qc, { fetch: server.fetch }, () => OWNER);
      watchUnsavedWrites(qc, () => OWNER);
      hydrate(qc, stored);
      return { qc, sent: qc.resumePausedMutations() };
    }

    it('sends the queue in order, and the screen never steps back', async () => {
      const server = slowServer();
      const { qc, sent } = restart(server, await parkedTwo());
      const shown = () => qc.getQueryData<ProfileDto>(PROFILE_KEY)?.reportingCurrencies;
      await flushPromises();
      expect(shown()).toEqual(['USD', 'EUR', 'PLN']);
      await server.gates[0]!.answer();
      expect(shown()).toEqual(['USD', 'EUR', 'PLN']);
      await server.gates[1]!.answer();
      await sent;
      expect(server.stored().reportingCurrencies).toEqual(['USD', 'EUR', 'PLN']);
      expect(unsavedWrites(qc)).toEqual([]);
    });

    it('refused at the first, sends neither and keeps both for the person', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const server = slowServer();
      const { qc, sent } = restart(server, await parkedTwo());
      await flushPromises();
      await server.gates[0]!.answer(500);
      await sent;
      expect(server.gates).toHaveLength(1);
      expect(qc.getQueryData<ProfileDto>(PROFILE_KEY)?.reportingCurrencies).toEqual(['EUR', 'USD']);
      expect(server.stored().reportingCurrencies).toEqual(['EUR', 'USD']);
      const kept = unsavedWrites(qc);
      expect(kept).toHaveLength(2);

      // The person may still want it as it was made: sent again, it does go out.
      const again = retryUnsaved(qc, kept[1]!.id);
      await flushPromises();
      expect(server.gates).toHaveLength(2);
      await server.gates[1]!.answer();
      await expect(again).resolves.toBe('sent');
      expect(server.stored().reportingCurrencies).toEqual(['USD', 'EUR', 'PLN']);
      expect(unsavedWrites(qc)).toHaveLength(1);
    });
  });
});
