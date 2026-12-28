import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import type { Component } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import ru from '../src/locales/ru.json';
import { defaultQueryOptions } from '../src/app/query.js';
import { API_KEY } from '../src/shared/api/use-api.js';
import RecordBalanceSheet from '../src/modules/accounts/ui/RecordBalanceSheet.vue';
import InflowSheet from '../src/modules/income/ui/InflowSheet.vue';
import TransferSheet from '../src/modules/transfers/ui/TransferSheet.vue';
import { inflowDto, sourceDto } from './fixtures/income.js';
import { acc, apiOf, json } from './fixtures/income-mount.js';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const A = '33333333-3333-4333-8333-333333333333';
const B = '66666666-6666-4666-8666-666666666666';
const entry = {
  id: '22222222-2222-4222-8222-222222222222',
  accountId: A,
  amount: '100',
  recordedAt: '2026-09-11T00:00:00.000Z',
  origin: 'manual' as const,
  transferId: null,
  inflowId: null,
  note: null,
};
const transfer = {
  id: '55555555-5555-4555-8555-555555555555',
  fromAccountId: A,
  toAccountId: B,
  amountSent: '7',
  amountReceived: '7',
  occurredAt: '2026-09-11T00:00:00.000Z',
  note: null,
  realisedRate: null,
  fee: '0',
};
const credited = { ...inflowDto, accountId: A, creditedAmount: '500' };

/** Reads answer; every write fails the way `fetch` fails with no network. */
const offlineApi = apiOf((path, init) => {
  if (init?.method && init.method !== 'GET') throw new TypeError('Failed to fetch');
  if (path === '/income-sources') return json([sourceDto]);
  if (path === '/accounts') return json([acc(A, 'USD'), acc(B, 'USD')]);
  return undefined;
});

const body = () => new DOMWrapper(document.body);
const amount = () => body().get('[data-slot="quick-action-amount"] input');
const confirm = () => body().get('[data-slot="quick-action-confirm"]');

async function mountOffline(component: Component, props: Record<string, unknown>) {
  const blank = { template: '<i />' };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: blank }],
  });
  await router.push('/');
  await router.isReady();
  const w = mount(component, {
    props: { open: true, ...props },
    global: {
      plugins: [
        [VueQueryPlugin, { queryClient: new QueryClient({ defaultOptions: defaultQueryOptions }) }],
        createI18n({ legacy: false, locale: 'ru', messages: { ru } }),
        router,
      ],
      provide: { [API_KEY as unknown as string]: { fetch: offlineApi } },
    },
    attachTo: document.body,
  });
  await flushPromises();
  onlineManager.setOnline(false);
  return w;
}
/** The write pauses only after the retryer's back-off. */
async function untilClosed(w: VueWrapper) {
  for (let i = 0; i < 400 && !w.emitted('update:open'); i++) {
    await new Promise((r) => setTimeout(r, 10));
    await flushPromises();
  }
}
const edit = async () => {
  await amount().setValue('120');
  await confirm().trigger('click');
};
/** «Delete» asks first, and it is the answer that deletes. */
async function removeBy(id: string) {
  await body().get(`[data-testid="${id}"]`).trigger('click');
  await flushPromises();
  await body().get(`[data-testid="${id}-confirm"]`).trigger('click');
}

const sheets = [
  {
    name: 'a balance',
    component: RecordBalanceSheet,
    props: { accountId: A, entry },
    edit,
    remove: () => removeBy('balance-delete'),
  },
  {
    name: 'an inflow',
    component: InflowSheet,
    props: { inflow: credited },
    edit,
    remove: () => removeBy('inflow-delete'),
  },
  {
    name: 'a transfer',
    component: TransferSheet,
    props: { transfer },
    edit,
    remove: () => removeBy('transfer-delete'),
  },
];

afterEach(() => {
  onlineManager.setOnline(true);
  toast.mockClear();
  document.body.innerHTML = '';
});

describe('a sheet with no connection', () => {
  it.each(sheets)(
    'closes when $name is corrected and says the change is kept on the device',
    async ({ component, props, edit }) => {
      const w = await mountOffline(component, props);

      await edit();
      await untilClosed(w);

      expect(w.emitted('update:open')?.at(-1)).toEqual([false]);
      expect(toast).toHaveBeenCalledWith(ru.offline.saved);
      w.unmount();
    },
    15000,
  );

  it.each(sheets)(
    'closes when $name is deleted and says the delete goes out later',
    async ({ component, props, remove }) => {
      const w = await mountOffline(component, props);

      await remove();
      await untilClosed(w);

      expect(w.emitted('update:open')?.at(-1)).toEqual([false]);
      expect(toast).toHaveBeenCalledWith(ru.offline.deleted);
      w.unmount();
    },
    15000,
  );
});
