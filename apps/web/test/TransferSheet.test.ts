import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import ru from '../src/locales/ru.json';
import { API_KEY } from '../src/shared/api/use-api.js';
import { defaultQueryOptions } from '../src/app/query.js';
import { toLocalInput } from '../src/shared/dates/format.js';
import TransferSheet from '../src/modules/transfers/ui/TransferSheet.vue';
import { said } from './fixtures/toasts.js';

/**
 * `vue-sonner` isn't a direct dependency of `apps/web` (only of
 * `@magermoney/ui`, which re-exports its `toast` through `useToast`), so stub
 * `useToast` on the package and keep every other export real.
 */
const { toast } = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn() }) }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const USD_ID = '11111111-1111-4111-8111-111111111111';
const USD2_ID = '22222222-2222-4222-8222-222222222222';
const EUR_ID = '33333333-3333-4333-8333-333333333333';
const TRANSFER_ID = '44444444-4444-4444-8444-444444444444';

const acc = (id: string, currency: string) => ({
  id,
  name: id,
  bank: 'B',
  country: 'RU',
  currency,
  kind: 'cash',
  cardType: null,
  isSpending: false,
  isPinned: false,
  cardLast4: null,
  cardNetwork: null,
  cardTier: null,
  cardExpires: null,
  colorway: null,
  note: null,
  sortOrder: 0,
  archivedAt: null,
  goalId: null,
  balance: '100',
  balanceRecordedAt: null,
});
const cur = (code: string) => ({
  code,
  kind: 'fiat',
  scale: 2,
  symbol: null,
  nameRu: null,
  nameEn: null,
  icon: null,
  rateSource: 'open-er-api',
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Fetch = (path: string, init?: RequestInit) => Promise<Response>;
function mountSheet(fetch: Fetch, props: Record<string, unknown> = { fromAccountId: USD_ID }) {
  return mount(TransferSheet, {
    props: { open: true, ...props },
    global: {
      plugins: [
        [
          VueQueryPlugin,
          {
            queryClient: new QueryClient({
              defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
            }),
          },
        ],
        createI18n({ legacy: false, locale: 'ru', messages: { ru } }),
      ],
      provide: { [API_KEY as unknown as string]: { fetch } },
    },
    attachTo: document.body,
  });
}

describe('TransferSheet', () => {
  it.each(['', '0'])(
    'sends the full received amount when clearing a fee (case %#)',
    async (cleared) => {
      const transfer = {
        id: TRANSFER_ID,
        fromAccountId: USD_ID,
        toAccountId: USD2_ID,
        amountSent: '10',
        amountReceived: '9',
        fee: '1',
        occurredAt: '2026-09-11T00:00:00.000Z',
        note: null,
      };
      const patches: unknown[] = [];
      const w = mountSheet(
        async (path, init) => {
          if (path === '/me/currencies') return json([cur('USD')]);
          if (path.startsWith('/rates')) return json([]);
          if (init?.method === 'PATCH') {
            patches.push(JSON.parse(String(init.body)));
            return json(transfer);
          }
          return json([acc(USD_ID, 'USD'), acc(USD2_ID, 'USD')]);
        },
        { transfer },
      );
      try {
        await flushPromises();
        const body = new DOMWrapper(document.body);
        await body.get('[data-testid="transfer-fee"] input').setValue(cleared);
        await body.get('[data-slot="quick-action-confirm"]').trigger('click');
        await flushPromises();
        expect(patches[0]).toMatchObject({
          amountSent: transfer.amountSent,
          amountReceived: transfer.amountSent,
        });
      } finally {
        w.unmount();
      }
    },
  );

  it('keeps the original pair when editing the note and checks newly entered fractions', async () => {
    const transfer = {
      id: TRANSFER_ID,
      fromAccountId: USD_ID,
      toAccountId: EUR_ID,
      amountSent: '12.3456',
      amountReceived: '13.4567',
      fee: null,
      occurredAt: '2026-09-11T00:00:00.000Z',
      note: null,
    };
    const patches: unknown[] = [];
    const w = mountSheet(
      async (path, init) => {
        if (path === '/me/currencies') return json([cur('USD'), cur('EUR')]);
        if (path.startsWith('/rates')) return json([]);
        if (init?.method === 'PATCH') {
          patches.push(JSON.parse(String(init.body)));
          return json(transfer);
        }
        return json([acc(USD_ID, 'USD'), acc(EUR_ID, 'EUR')]);
      },
      { transfer },
    );
    try {
      await flushPromises();
      const body = new DOMWrapper(document.body);
      const confirm = body.get('[data-slot="quick-action-confirm"]');
      const received = body.get('[data-testid="transfer-received"] input');
      await body.get('input[maxlength="200"]').setValue('Updated');
      await confirm.trigger('click');
      await flushPromises();
      expect(patches).toEqual([{ note: 'Updated' }]);
      await received.setValue('13,4568');
      await confirm.trigger('click');
      await flushPromises();
      expect(patches).toHaveLength(1);
      expect(received.attributes('aria-invalid')).toBe('true');
      await received.setValue('13,45');
      await confirm.trigger('click');
      await flushPromises();
      // The note was not saved anywhere here: the answer above still holds the old one.
      expect(patches[1]).toEqual({ amountReceived: '13.45', note: 'Updated' });
    } finally {
      w.unmount();
    }
  });

  it('shows the received field only when currencies differ and posts both amounts', async () => {
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/me/currencies') return json([cur('USD'), cur('EUR')]);
      if (path.startsWith('/rates'))
        return json([
          { base: 'EUR', quote: 'USD', value: '1.16', date: '2026-09-11', source: 'api' },
        ]);
      if (path === '/me')
        return json({
          id: 'u',
          displayName: null,
          locale: 'ru',
          defaultCurrency: 'USD',
          reportingCurrencies: ['USD'],
          onboardingCompletedAt: null,
          avatarEmoji: null,
          avatarColor: null,
        });
      if (init?.method === 'POST')
        return json(
          {
            id: TRANSFER_ID,
            fromAccountId: USD_ID,
            toAccountId: EUR_ID,
            amountSent: '100',
            amountReceived: '86',
            occurredAt: '2026-09-11T00:00:00.000Z',
            note: null,
            realisedRate: '0.86',
            fee: null,
          },
          201,
        );
      return json([acc(USD_ID, 'USD'), acc(USD2_ID, 'USD'), acc(EUR_ID, 'EUR')]);
    });
    const w = mountSheet(fetch);
    await flushPromises();
    // The sheet's content is teleported to `document.body` (reka-ui's
    // DialogPortal), outside `w.element` — query the body, not the wrapper.
    const body = new DOMWrapper(document.body);
    await body.get('[data-testid="transfer-to"] select').setValue(USD2_ID);
    expect(body.find('[data-testid="transfer-received"] input').exists()).toBe(false);
    await body.get('[data-testid="transfer-to"] select').setValue(EUR_ID);
    expect(body.find('[data-testid="transfer-received"] input').exists()).toBe(true);
    await body.get('[data-slot="quick-action-amount"] input').setValue('100');
    expect(body.get('[data-testid="transfer-hint"]').text()).toContain('86');
    await body.get('[data-slot="quick-action-amount"] input').setValue('3');
    await body.get('[data-testid="transfer-received"] input').setValue('2');
    expect(body.text()).toContain('1 USD = 0,6667 EUR');
    await body.get('[data-slot="quick-action-amount"] input').setValue('100');
    await body.get('[data-testid="transfer-received"] input').setValue('86');
    expect(body.text()).toContain('1 USD = 0,8600 EUR');
    await body.get('[data-slot="quick-action-confirm"]').trigger('click');
    await flushPromises();
    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    const postBody = JSON.parse(post?.[1]?.body as string);
    expect(postBody).toMatchObject({
      fromAccountId: USD_ID,
      toAccountId: EUR_ID,
      amountSent: '100',
      amountReceived: '86',
    });
    // The date field was never touched: the server should stamp the real
    // "now" rather than receive the coarse (minute-precision) default value.
    expect(postBody).not.toHaveProperty('occurredAt');
    expect(w.emitted('update:open')?.at(-1)).toEqual([false]);
    w.unmount();
  });

  /*
   * A transfer leaves the account in the account's own currency, so there is
   * nothing to choose. A picker holding one value reads as a choice not yet
   * made; the currency is stated instead — and it is named, so it is not a
   * three-letter code floating beside a number for a screen reader.
   */
  it('states the sending currency rather than offering a list of one', async () => {
    const fetch = vi.fn(async (path: string) => {
      if (path === '/me/currencies') return json([cur('USD'), cur('EUR')]);
      if (path.startsWith('/rates')) return json([]);
      if (path === '/me')
        return json({
          id: 'u',
          displayName: null,
          locale: 'ru',
          defaultCurrency: 'USD',
          reportingCurrencies: ['USD'],
          onboardingCompletedAt: null,
          avatarEmoji: null,
          avatarColor: null,
        });
      return json([acc(USD_ID, 'USD'), acc(EUR_ID, 'EUR')]);
    });
    const w = mountSheet(fetch);
    await flushPromises();
    const body = new DOMWrapper(document.body);
    const field = body.get('[data-slot="quick-action-amount"]');
    expect(field.find('[data-slot="quick-action-currency"]').exists()).toBe(false);
    expect(field.find('[data-testid="currency-trigger"]').exists()).toBe(false);
    expect(field.get('[data-slot="amount-lead"]').text()).toBe('$');
    expect(field.get('label').text()).toContain('USD');
    w.unmount();
  });

  it('sends occurredAt only once the date field has been edited', async () => {
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/me/currencies') return json([cur('USD'), cur('EUR')]);
      if (path.startsWith('/rates'))
        return json([
          { base: 'EUR', quote: 'USD', value: '1.16', date: '2026-09-11', source: 'api' },
        ]);
      if (path === '/me')
        return json({
          id: 'u',
          displayName: null,
          locale: 'ru',
          defaultCurrency: 'USD',
          reportingCurrencies: ['USD'],
          onboardingCompletedAt: null,
          avatarEmoji: null,
          avatarColor: null,
        });
      if (init?.method === 'POST')
        return json(
          {
            id: TRANSFER_ID,
            fromAccountId: USD_ID,
            toAccountId: USD2_ID,
            amountSent: '100',
            amountReceived: '100',
            occurredAt: '2026-09-01T10:00:00.000Z',
            note: null,
            realisedRate: null,
            fee: null,
          },
          201,
        );
      return json([acc(USD_ID, 'USD'), acc(USD2_ID, 'USD'), acc(EUR_ID, 'EUR')]);
    });
    const w = mountSheet(fetch);
    await flushPromises();
    const body = new DOMWrapper(document.body);
    await body.get('[data-testid="transfer-to"] select').setValue(USD2_ID);
    await body.get('[data-slot="quick-action-amount"] input').setValue('100');
    await body.get('[data-testid="transfer-occurred-at"] input').setValue('2026-09-01T10:00');
    await body.get('[data-slot="quick-action-confirm"]').trigger('click');
    await flushPromises();
    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    const postBody = JSON.parse(post?.[1]?.body as string);
    expect(postBody).toHaveProperty('occurredAt');
    w.unmount();
  });

  it('closes and says the transfer is parked when there is no network', async () => {
    toast.mockClear();
    onlineManager.setOnline(false);
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/me/currencies') return json([cur('USD'), cur('EUR')]);
      if (path.startsWith('/rates')) return json([]);
      if (path === '/me')
        return json({
          id: 'u',
          displayName: null,
          locale: 'ru',
          defaultCurrency: 'USD',
          reportingCurrencies: ['USD'],
          onboardingCompletedAt: null,
          avatarEmoji: null,
          avatarColor: null,
        });
      if (init?.method === 'POST') throw new TypeError('Failed to fetch');
      return json([acc(USD_ID, 'USD'), acc(USD2_ID, 'USD'), acc(EUR_ID, 'EUR')]);
    });
    const w = mount(TransferSheet, {
      props: { open: true, fromAccountId: USD_ID },
      global: {
        plugins: [
          [
            VueQueryPlugin,
            { queryClient: new QueryClient({ defaultOptions: defaultQueryOptions }) },
          ],
          createI18n({ legacy: false, locale: 'ru', messages: { ru } }),
        ],
        provide: { [API_KEY as unknown as string]: { fetch } },
      },
      attachTo: document.body,
    });
    await flushPromises();
    const body = new DOMWrapper(document.body);
    await body.get('[data-testid="transfer-to"] select').setValue(USD2_ID);
    await body.get('[data-slot="quick-action-amount"] input').setValue('10');
    await body.get('[data-slot="quick-action-confirm"]').trigger('click');
    for (let i = 0; i < 400 && !w.emitted('update:open'); i++) {
      await new Promise((r) => setTimeout(r, 10));
      await flushPromises();
    }

    expect(w.emitted('update:open')?.at(-1)).toEqual([false]);
    expect(said(toast)).toEqual([ru.offline.saved]);
    /* Opened for the next one, the sheet does not wait for the parked one. */
    await w.setProps({ open: false });
    await w.setProps({ open: true });
    await flushPromises();
    expect(body.get('[data-slot="quick-action-confirm"]').attributes('disabled')).toBeUndefined();
    onlineManager.setOnline(true);
    w.unmount();
  }, 15000);

  it('tells a new transfer its date is too early, not to edit it', async () => {
    toast.mockClear();
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/me/currencies') return json([cur('USD'), cur('EUR')]);
      if (path.startsWith('/rates')) return json([]);
      if (init?.method === 'POST')
        return json({ code: 'transfer_not_latest', message: 'Newer balances exist' }, 409);
      return json([acc(USD_ID, 'USD'), acc(USD2_ID, 'USD'), acc(EUR_ID, 'EUR')]);
    });
    const w = mountSheet(fetch);
    await flushPromises();
    const body = new DOMWrapper(document.body);
    await body.get('[data-testid="transfer-to"] select').setValue(USD2_ID);
    await body.get('[data-slot="quick-action-amount"] input').setValue('10');
    await body.get('[data-slot="quick-action-confirm"]').trigger('click');
    await flushPromises();

    expect(said(toast)).toContain(ru.errors.transferBackdated);
    expect(said(toast)).not.toContain(ru.errors.transferNotLatest);
    w.unmount();
  });

  describe('opened with a transfer the server refused', () => {
    /** Unmounted after each test, passed or failed: a sheet left open would answer the next test's queries. */
    const mounted: { unmount(): void }[] = [];
    afterEach(() => {
      for (const w of mounted.splice(0)) w.unmount();
    });
    /** The accounts and currencies, and whatever a test answers to the POST. */
    const world = (post: () => Response): Fetch =>
      vi.fn(async (path: string, init?: RequestInit) => {
        if (path === '/me/currencies') return json([cur('USD'), cur('EUR')]);
        if (path.startsWith('/rates')) return json([]);
        if (init?.method === 'POST') return post();
        return json([acc(USD_ID, 'USD'), acc(USD2_ID, 'USD'), acc(EUR_ID, 'EUR')]);
      });
    const created = () =>
      json(
        {
          id: TRANSFER_ID,
          fromAccountId: USD_ID,
          toAccountId: EUR_ID,
          amountSent: '100',
          amountReceived: '86',
          occurredAt: '2026-09-11T05:00:00.000Z',
          note: null,
          realisedRate: '0.86',
          fee: null,
        },
        201,
      );
    const posted = (fetch: Fetch) =>
      JSON.parse(
        vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'POST')?.[1]
          ?.body as string,
      );
    const body = () => new DOMWrapper(document.body);
    const valueOf = (selector: string) =>
      (body().get<HTMLInputElement>(selector).element as HTMLInputElement).value;

    it('shows what it held and sends it as a new transfer', async () => {
      // Seconds the date field cannot show: the instant goes back as it was made.
      const occurredAt = '2026-09-11T05:00:30.250Z';
      const fetch = world(created);
      const w = mountSheet(fetch, {
        draft: {
          fromAccountId: USD_ID,
          toAccountId: EUR_ID,
          amountSent: '100',
          amountReceived: '86',
          occurredAt,
          note: 'Обмен',
        },
      });
      mounted.push(w);
      await flushPromises();

      expect(valueOf('[data-testid="transfer-from"] select')).toBe(USD_ID);
      expect(valueOf('[data-testid="transfer-to"] select')).toBe(EUR_ID);
      expect(valueOf('[data-slot="quick-action-amount"] input')).toBe('100');
      expect(valueOf('[data-testid="transfer-received"] input')).toBe('86');
      expect(valueOf('[data-testid="transfer-occurred-at"] input')).toBe(toLocalInput(occurredAt));

      await body().get('[data-slot="quick-action-confirm"]').trigger('click');
      await flushPromises();
      expect(posted(fetch)).toEqual({
        fromAccountId: USD_ID,
        toAccountId: EUR_ID,
        amountSent: '100',
        amountReceived: '86',
        occurredAt,
        note: 'Обмен',
      });
      expect(w.emitted('saved')).toHaveLength(1);
    });

    it('shows the fee a same-currency transfer lost on the way, and sends what arrived', async () => {
      const fetch = world(created);
      const w = mountSheet(fetch, {
        draft: {
          fromAccountId: USD_ID,
          toAccountId: USD2_ID,
          amountSent: '100',
          amountReceived: '98.5',
        },
      });
      mounted.push(w);
      await flushPromises();

      expect(valueOf('[data-testid="transfer-fee"] input')).toBe('1,5');
      await body().get('[data-slot="quick-action-confirm"]').trigger('click');
      await flushPromises();
      expect(posted(fetch)).toMatchObject({ amountSent: '100', amountReceived: '98.5' });
    });

    it('has no fee for a transfer between currencies, even once it is sent within one', async () => {
      // What arrived in euros says nothing about a fee in dollars: a person who
      // points it at a dollar account types the fee, if there is one.
      const fetch = world(created);
      const w = mountSheet(fetch, {
        draft: {
          fromAccountId: USD_ID,
          toAccountId: EUR_ID,
          amountSent: '100',
          amountReceived: '86',
        },
      });
      mounted.push(w);
      await flushPromises();
      await body().get('[data-testid="transfer-to"] select').setValue(USD2_ID);

      expect(valueOf('[data-testid="transfer-fee"] input')).toBe('');
      await body().get('[data-slot="quick-action-confirm"]').trigger('click');
      await flushPromises();
      expect(posted(fetch)).toMatchObject({ toAccountId: USD2_ID, amountSent: '100' });
      expect(posted(fetch)).not.toHaveProperty('amountReceived');
    });

    it('does not say it saved when it is refused again', async () => {
      const fetch = world(() => json({ code: 'NOT_FOUND', message: 'Account not found' }, 404));
      const w = mountSheet(fetch, {
        draft: { fromAccountId: USD_ID, toAccountId: USD2_ID, amountSent: '10' },
      });
      mounted.push(w);
      await flushPromises();
      await body().get('[data-slot="quick-action-confirm"]').trigger('click');
      await flushPromises();

      expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true);
      expect(w.emitted('saved')).toBeUndefined();
    });
  });
});
