import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import { createRouter, createMemoryHistory } from 'vue-router';
import ru from '../src/locales/ru.json';
import { defaultQueryOptions } from '../src/app/query.js';
import { API_KEY } from '../src/shared/api/use-api.js';
import AccountFormPage from '../src/modules/accounts/ui/AccountFormPage.vue';
import AppShell from '../src/shared/layout/AppShell.vue';
import {
  resetDisplayCurrency,
  useDisplayCurrency,
} from '../src/modules/rates/application/use-display-currency.js';
import { pickCurrency } from './fixtures/currency-picker.js';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const currency = (code: string) => ({
  code,
  kind: 'fiat',
  scale: 2,
  symbol: null,
  nameRu: null,
  nameEn: null,
  icon: null,
  rateSource: 'open-er-api',
});
const currencies = ['USD', 'EUR'].map(currency);
/** What `/me` answers with: the display currency comes from here. */
const profileOf = (defaultCurrency: string, reportingCurrencies: string[]) => ({
  id: '22222222-2222-4222-8222-222222222222',
  displayName: null,
  locale: 'ru',
  defaultCurrency,
  reportingCurrencies,
  onboardingCompletedAt: null,
  avatarEmoji: null,
  avatarColor: null,
});
const created = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Карман',
  bank: 'Bank',
  country: 'RU',
  currency: 'EUR',
  kind: 'cash',
  cardType: null,
  isSpending: true,
  isPinned: false,
  cardLast4: null,
  cardNetwork: null,
  cardTier: null,
  cardExpires: null,
  colorway: null as string | null,
  note: null,
  sortOrder: 0,
  archivedAt: null,
  goalId: null,
  balance: null,
  balanceRecordedAt: null,
};
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

/**
 * `profile` may be a promise the test settles itself, so it can decide which
 * of the currency list and the profile arrives first.
 */
async function mountForm(
  editing?: typeof created,
  inShell = false,
  api: { accounts?: unknown[]; profile?: unknown; currencies?: unknown[]; offline?: boolean } = {},
) {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    // With no connection the screen still has what it read before; only a write finds no network.
    if (api.offline && init?.method !== undefined && init.method !== 'GET')
      throw new TypeError('Failed to fetch');
    if (path === '/me/currencies') return json(api.currencies ?? currencies);
    if (path === '/me') return json(await (api.profile ?? profileOf('USD', ['USD', 'EUR'])));
    if (path === '/accounts' && init?.method === 'POST') return json(created);
    if (path === '/accounts') return json(api.accounts ?? (editing ? [editing] : []));
    return json([]);
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/accounts/new', component: AccountFormPage },
      { path: '/accounts/:id', component: { template: '<div />' } },
      { path: '/accounts/:id/edit', component: AccountFormPage },
    ],
  });
  await router.push(editing ? `/accounts/${editing.id}/edit` : '/accounts/new');
  const w = mount(inShell ? AppShell : AccountFormPage, {
    ...(inShell ? { slots: { default: () => h(AccountFormPage) } } : {}),
    global: {
      plugins: [
        [
          VueQueryPlugin,
          {
            queryClient: new QueryClient({
              // Offline, the app's own policy decides what is parked and what is refused.
              defaultOptions: api.offline
                ? { ...defaultQueryOptions, queries: { retry: false } }
                : { queries: { retry: false } },
            }),
          },
        ],
        createI18n({ legacy: false, locale: 'ru', messages: { ru } }),
        router,
      ],
      provide: { [API_KEY as unknown as string]: { fetch } },
      stubs: { Motion: { template: '<div><slot /></div>' } },
    },
    /* The combobox list is portalled, so it has to have a document to go to. */
    attachTo: document.body,
  });
  return { w, fetch, router };
}

/** Opens the country row, types, and takes the country by its code. */
async function pickCountry(
  w: Awaited<ReturnType<typeof mountForm>>['w'],
  query: string,
  code: string,
) {
  await w.get('[data-testid="country-trigger"]').trigger('click');
  await flushPromises();
  const search = document.querySelector<HTMLInputElement>('[data-slot="combobox-input"]')!;
  search.value = query;
  search.dispatchEvent(new Event('input'));
  await flushPromises();
  document.querySelector<HTMLElement>(`[data-testid="country-option-${code}"]`)!.click();
  await flushPromises();
}

/** The value the currency row shows, which is what the form will send. */
const currencyShown = (w: Awaited<ReturnType<typeof mountForm>>['w']) =>
  w.get('[data-testid="form-currency"] [data-testid="currency-value"]').text();

describe('AccountFormPage', () => {
  // The display currency is one instance for the whole app; each mount gets its own.
  beforeEach(() => resetDisplayCurrency());

  it('asks every question in the shared field, and each is named by its label', async () => {
    const { w } = await mountForm();
    await flushPromises();

    const fields = w.findAll<HTMLInputElement>('[data-field-shell] input:not([type="checkbox"])');
    expect(fields.length).toBeGreaterThan(2);
    for (const field of fields)
      expect(
        field.element.labels?.[0]?.textContent ?? field.attributes('aria-labelledby'),
      ).toBeTruthy();
  });

  it('creates the account from what the rows hold', async () => {
    const { w, fetch } = await mountForm();
    await flushPromises();

    await w.get('[data-testid="form-name"] input').setValue('Карман');
    await w.get('[data-testid="form-bank"] input').setValue('Bank');
    await pickCountry(w, 'Росс', 'RU');
    await pickCurrency(w.get('[data-testid="form-currency"]').element, 'EUR');
    await w.get('[data-testid="account-form"]').trigger('submit');
    await flushPromises();

    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(post).toBeDefined();
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      name: 'Карман',
      bank: 'Bank',
      country: 'RU',
      currency: 'EUR',
    });
  });

  /*
   * Whether the account is on Home is the star on its own screen, so the form
   * must not carry an answer of its own: a stale `isPinned` in the PATCH would
   * quietly undo whatever the star was last tapped to say.
   */
  it('leaves the home-screen answer to the star, and sends none of its own', async () => {
    const { w, fetch } = await mountForm();
    await flushPromises();

    expect(w.find('[data-testid="form-pinned"]').exists()).toBe(false);

    await w.get('[data-testid="form-name"] input').setValue('Карман');
    await w.get('[data-testid="form-bank"] input').setValue('Bank');
    await pickCountry(w, 'Росс', 'RU');
    await w.get('[data-testid="account-form"]').trigger('submit');
    await flushPromises();

    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).not.toHaveProperty('isPinned');
  });

  /*
   * A combobox is not an input with `required`, so nothing but the form stops a
   * save with no country — and the API would only answer with a 422 anyway.
   */
  it('will not save an account with nowhere to be held', async () => {
    const { w, fetch } = await mountForm();
    await flushPromises();

    await w.get('[data-testid="form-name"] input').setValue('Карман');
    await w.get('[data-testid="form-bank"] input').setValue('Bank');
    await w.get('[data-testid="account-form"]').trigger('submit');
    await flushPromises();

    expect(fetch.mock.calls.find(([, init]) => init?.method === 'POST')).toBeUndefined();
    expect(w.get('[data-testid="country-trigger"]').attributes('aria-invalid')).toBe('true');
    expect(w.text()).toContain(ru.accounts.form.countryRequired);
  });

  /*
   * The button never refuses in silence (Q-6): pressed on an empty form it
   * marks every required field at once, puts the cursor in the first, and lets
   * a field go as soon as it is right. The bar carries no second «Создать».
   */
  it('marks everything missing at once, starts at the first, and has one button', async () => {
    const { w, fetch } = await mountForm(undefined, true);
    await flushPromises();
    const submit = w.get('[data-testid="form-submit"]');
    expect(w.findAll('button').filter((b) => b.text() === ru.accounts.form.create)).toHaveLength(1);
    expect(submit.attributes('disabled')).toBeUndefined();

    await w.get('[data-testid="account-form"]').trigger('submit');
    await flushPromises();
    const name = w.get('[data-testid="form-name"] input');
    expect(w.findAll('[aria-invalid="true"]')).toHaveLength(3);
    expect(document.activeElement).toBe(name.element);
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);

    await name.setValue('Карман');
    expect(name.attributes('aria-invalid')).toBeUndefined();
    expect(w.findAll('[aria-invalid="true"]')).toHaveLength(2);
    w.unmount();
  });

  /*
   * The colour is chosen on the card itself, so the test drives what a person
   * drives: the card in front of them repaints, and what is saved is the colour
   * that was on it.
   */
  it('does not create an account from the last good prefix of ambiguous input', async () => {
    const { w, fetch } = await mountForm();
    await flushPromises();
    await w.get('[data-testid="form-name"] input').setValue('Pocket');
    await w.get('[data-testid="form-bank"] input').setValue('Bank');
    await pickCountry(w, 'Росс', 'RU');
    const opening = w.get('[data-testid="form-opening"] input');
    await opening.setValue('1');
    await opening.setValue('1,000');
    await w.get('[data-testid="account-form"]').trigger('submit');
    await flushPromises();
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('paints the card as the colour is picked, and saves the colour that is on it', async () => {
    const { w, fetch } = await mountForm();
    await flushPromises();

    const preview = () => w.get('[data-testid="colorway-preview"]');
    expect(preview().attributes('data-colorway')).toBeUndefined();

    await w.get('[data-testid="colorway-red"]').trigger('click');
    expect(preview().attributes('data-colorway')).toBe('red');

    await w.get('[data-testid="form-name"] input').setValue('Карман');
    await w.get('[data-testid="form-bank"] input').setValue('Bank');
    await pickCountry(w, 'Росс', 'RU');
    await w.get('[data-testid="account-form"]').trigger('submit');
    await flushPromises();

    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ colorway: 'red' });
  });

  it('previews the bank colour while the name is being typed', async () => {
    const { w } = await mountForm();
    const style = () => w.get('[data-testid="colorway-preview"]').attributes('style');
    await flushPromises();
    expect(w.get('[data-testid="colorway-default"]').attributes('aria-label')).toBe('Цвет банка');
    expect(style()).toContain('--mm-card-hue: 265');
    await w.get('[data-testid="form-bank"] input').setValue('Lake');
    expect(style()).toContain('--mm-card-hue: 242');
    await w.get('[data-testid="form-bank"] input').setValue('');
    expect(style()).toContain('--mm-card-hue: 265');
  });

  it('previews the replacement in the full order, including archived banks', async () => {
    const account = {
      ...created,
      kind: 'card',
      firstBalance: { amount: '1', createdAt: '2025-01-03T00:00:00.000Z' },
    };
    const peer = {
      ...account,
      bank: 'Earlier',
      id: '21111111-1111-4111-8111-111111111111',
      archivedAt: '2025-01-05T00:00:00.000Z',
      firstBalance: { amount: '1', createdAt: '2025-01-02T00:00:00.000Z' },
    };
    const later = {
      ...account,
      bank: 'Later',
      id: '31111111-1111-4111-8111-111111111111',
      firstBalance: { amount: '1', createdAt: '2025-01-04T00:00:00.000Z' },
    };
    const { w } = await mountForm(account, false, { accounts: [later, account, peer] });
    await flushPromises();
    const style = () => w.get('[data-testid="colorway-preview"]').attributes('style');
    expect(style()).toContain('--mm-card-hue: 335');
    await w.get('[data-testid="form-bank"] input').setValue('Z');
    expect(style()).toContain('--mm-card-hue: 335');
    await w.get('[data-testid="form-bank"] input').setValue('Earlier');
    expect(style()).toContain('--mm-card-hue: 242');
  });

  it('inserts a new bank before undated banks only once an opening balance is typed', async () => {
    const { w } = await mountForm(undefined, false, {
      accounts: [{ ...created, kind: 'card', bank: 'Alpha' }],
    });
    await flushPromises();
    const style = () => w.get('[data-testid="colorway-preview"]').attributes('style');
    await w.get('[data-testid="form-bank"] input').setValue('Zulu');
    expect(style()).toContain('--mm-card-hue: 335');
    await w.get('[data-testid="form-opening"] input').setValue('5');
    expect(style()).toContain('--mm-card-hue: 242');
  });

  it('opens an account on the colour it is already painted in', async () => {
    const { w } = await mountForm({ ...created, colorway: 'teal' });
    await flushPromises();

    expect(w.get('[data-testid="colorway-preview"]').attributes('data-colorway')).toBe('teal');
    expect(w.get('[data-testid="colorway-teal"]').attributes('aria-checked')).toBe('true');
  });

  it('opens on the country the account is already held in', async () => {
    const { w } = await mountForm({ ...created, country: 'PT' });
    await flushPromises();

    expect(w.get('[data-testid="country-value"]').text()).toBe('Португалия');
  });
  /*
   * A new account opens in the main currency — the same rule every new record
   * follows — not in whichever currency happens to be first in the list.
   */
  it('opens a new account in the main currency', async () => {
    const { w } = await mountForm(undefined, false, { profile: profileOf('EUR', ['EUR', 'USD']) });
    await flushPromises();

    expect(currencyShown(w)).toBe('EUR');
  });

  it('opens on the first connected currency when the main one is not connected', async () => {
    const { w } = await mountForm(undefined, false, {
      profile: profileOf('RUB', ['RUB']),
      currencies: ['EUR', 'USD'].map(currency),
    });
    await flushPromises();

    expect(currencyShown(w)).toBe('EUR');
  });

  /*
   * The currency list and the profile arrive in either order, so the field
   * keeps following them until someone claims it — and once the person has
   * picked, nothing that arrives later moves it.
   */
  it('follows the main currency until the person picks one, not the one amounts are shown in', async () => {
    let answer!: (profile: unknown) => void;
    const profile = new Promise((resolve) => (answer = resolve));
    const { w } = await mountForm(undefined, false, {
      profile,
      currencies: ['USD', 'EUR', 'RUB'].map(currency),
    });
    await flushPromises();
    expect(currencyShown(w)).toBe(ru.currencySelect.placeholder);

    answer(profileOf('EUR', ['EUR', 'RUB']));
    await flushPromises();
    expect(currencyShown(w)).toBe('EUR');

    useDisplayCurrency().set('RUB');
    await flushPromises();
    expect(currencyShown(w)).toBe('EUR');

    await pickCurrency(w.get('[data-testid="form-currency"]').element, 'USD');
    expect(currencyShown(w)).toBe('USD');

    useDisplayCurrency().set('EUR');
    await flushPromises();
    expect(currencyShown(w)).toBe('USD');
  });

  /*
   * The account being edited owns its currency. The profile is held back until
   * the account is on screen, so a default arriving late has its chance to
   * overwrite it — and must not.
   */
  it('keeps the currency of the account being edited when the profile comes late', async () => {
    let answer!: (profile: unknown) => void;
    const profile = new Promise((resolve) => (answer = resolve));
    const { w } = await mountForm({ ...created, currency: 'EUR' }, false, {
      profile,
      currencies: ['USD', 'EUR', 'RUB'].map(currency),
    });
    await flushPromises();
    expect(currencyShown(w)).toBe('EUR');

    answer(profileOf('RUB', ['RUB', 'USD']));
    await flushPromises();
    expect(currencyShown(w)).toBe('EUR');
  });

  /*
   * With no currency list there is no currency to open on, and an empty one is
   * not something to send: the API would only refuse it.
   */
  it('will not save before there is a currency to save the account in', async () => {
    const { w, fetch } = await mountForm(undefined, true, { currencies: [] });
    await flushPromises();

    await w.get('[data-testid="form-name"] input').setValue('Карман');
    await w.get('[data-testid="form-bank"] input').setValue('Bank');
    await pickCountry(w, 'Росс', 'RU');
    await w.get('[data-testid="account-form"]').trigger('submit');
    await flushPromises();
    expect(fetch.mock.calls.find(([, init]) => init?.method === 'POST')).toBeUndefined();
    expect(w.get('[data-testid="form-currency"]').text()).toContain(ru.form.currencyRequired);
  });

  describe('with no connection', () => {
    afterEach(() => onlineManager.setOnline(true));

    /*
     * An edit is kept on the device and sent when the network is back, so the
     * form says so and goes back to the account, as the balance sheet does.
     */
    it('says an edit is kept on the device, and goes back to the account', async () => {
      const { w, router } = await mountForm(created, false, { offline: true });
      await flushPromises();
      onlineManager.setOnline(false);

      await w.get('[data-testid="form-name"] input').setValue('Карман 2');
      await w.get('[data-testid="account-form"]').trigger('submit');

      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(ru.offline.saved), {
        timeout: 3000,
      });
      await flushPromises();
      expect(router.currentRoute.value.path).toBe(`/accounts/${created.id}`);
    }, 10000);
  });
});
