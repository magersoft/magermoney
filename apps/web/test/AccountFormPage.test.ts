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
import { said } from './fixtures/toasts.js';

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
  api: { profile?: unknown; currencies?: unknown[]; offline?: boolean } = {},
) {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    // With no connection the screen still has what it read before; only a write finds no network.
    if (api.offline && init?.method !== undefined && init.method !== 'GET')
      throw new TypeError('Failed to fetch');
    if (path === '/me/currencies') return json(api.currencies ?? currencies);
    if (path === '/me' && api.profile !== undefined) return json(await api.profile);
    if (path === '/accounts' && init?.method === 'POST') return json(created);
    if (path === '/accounts' && editing) return json([editing]);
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

  it('asks every question as a row rather than a bordered field', async () => {
    const { w } = await mountForm();
    await flushPromises();

    const rows = w.findAll('[data-slot="form-field-row"]');
    expect(rows.length).toBeGreaterThan(5);
    // The row is the label of the control inside it, so nothing needs an id.
    expect(w.get('[data-testid="form-name"]').element.closest('label')).not.toBeNull();
  });

  it('creates the account from what the rows hold', async () => {
    const { w, fetch } = await mountForm();
    await flushPromises();

    await w.get('[data-testid="form-name"]').setValue('Карман');
    await w.get('[data-testid="form-bank"]').setValue('Bank');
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

    await w.get('[data-testid="form-name"]').setValue('Карман');
    await w.get('[data-testid="form-bank"]').setValue('Bank');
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

    await w.get('[data-testid="form-name"]').setValue('Карман');
    await w.get('[data-testid="form-bank"]').setValue('Bank');
    await w.get('[data-testid="account-form"]').trigger('submit');
    await flushPromises();

    expect(fetch.mock.calls.find(([, init]) => init?.method === 'POST')).toBeUndefined();
    expect(w.get('[data-testid="country-trigger"]').attributes('aria-invalid')).toBe('true');
    expect(w.text()).toContain(ru.accounts.form.countryRequired);
  });

  /*
   * The bar's corner is the form's save button, and it has to say what the form
   * is: refusing while a required answer is missing, busy while the save is in
   * flight. The button at the foot of the form stays — this is the same action
   * in a second place, not a move.
   */
  it('saves from the top bar, and the bar shows what the form is doing', async () => {
    const { w, fetch } = await mountForm(undefined, true);
    await flushPromises();

    const action = () => w.get('[data-testid="account-form-action"]');
    expect(action().text()).toBe(ru.accounts.form.create);
    expect(action().attributes('disabled')).toBeDefined();
    expect(w.find('[data-testid="form-submit"]').exists()).toBe(true);

    await w.get('[data-testid="form-name"]').setValue('Карман');
    await w.get('[data-testid="form-bank"]').setValue('Bank');
    await pickCountry(w, 'Росс', 'RU');
    expect(action().attributes('disabled')).toBeUndefined();

    await action().trigger('click');
    await flushPromises();

    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ name: 'Карман', country: 'RU' });
  });

  /*
   * The colour is chosen on the card itself, so the test drives what a person
   * drives: the card in front of them repaints, and what is saved is the colour
   * that was on it.
   */
  it('does not create an account from the last good prefix of ambiguous input', async () => {
    const { w, fetch } = await mountForm();
    await flushPromises();
    await w.get('[data-testid="form-name"]').setValue('Pocket');
    await w.get('[data-testid="form-bank"]').setValue('Bank');
    await pickCountry(w, 'Росс', 'RU');
    const opening = w.get('[data-testid="form-opening"]');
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

    await w.get('[data-testid="form-name"]').setValue('Карман');
    await w.get('[data-testid="form-bank"]').setValue('Bank');
    await pickCountry(w, 'Росс', 'RU');
    await w.get('[data-testid="account-form"]').trigger('submit');
    await flushPromises();

    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ colorway: 'red' });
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

    expect(w.get('[data-testid="country-value"]').text()).toBe(ru.country.PT);
  });
  /*
   * A new account opens in the currency the screens already report in — the
   * same rule the expense and income forms follow — not in whichever currency
   * happens to be first in the list.
   */
  it('opens a new account in the currency the screens already report in', async () => {
    const { w } = await mountForm(undefined, false, { profile: profileOf('EUR', ['EUR', 'USD']) });
    await flushPromises();

    expect(currencyShown(w)).toBe('EUR');
    const opening = w.get('[data-testid="form-opening"]').element.closest('label')!;
    expect(opening.textContent?.trim()).toBe(`${ru.accounts.form.openingBalance} · EUR`);
  });

  it('opens on the first connected currency when the report one is not connected', async () => {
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
  it('follows the display currency until the person picks one, and never after', async () => {
    let answer!: (profile: unknown) => void;
    const profile = new Promise((resolve) => (answer = resolve));
    const { w } = await mountForm(undefined, false, {
      profile,
      currencies: ['USD', 'EUR', 'RUB'].map(currency),
    });
    await flushPromises();
    expect(currencyShown(w)).toBe('USD');

    answer(profileOf('EUR', ['EUR', 'RUB']));
    await flushPromises();
    expect(currencyShown(w)).toBe('EUR');

    useDisplayCurrency().set('RUB');
    await flushPromises();
    expect(currencyShown(w)).toBe('RUB');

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

    await w.get('[data-testid="form-name"]').setValue('Карман');
    await w.get('[data-testid="form-bank"]').setValue('Bank');
    await pickCountry(w, 'Росс', 'RU');
    expect(w.get('[data-testid="account-form-action"]').attributes('disabled')).toBeDefined();

    await w.get('[data-testid="account-form"]').trigger('submit');
    await flushPromises();
    expect(fetch.mock.calls.find(([, init]) => init?.method === 'POST')).toBeUndefined();
  });

  it('names the opening balance without a currency until there is one to name', async () => {
    const { w } = await mountForm(undefined, false, { currencies: [] });
    await flushPromises();

    const label = w.get('[data-testid="form-opening"]').element.closest('label')!;
    expect(label.textContent?.trim()).toBe(ru.accounts.form.openingBalance);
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

      await w.get('[data-testid="form-name"]').setValue('Карман 2');
      await w.get('[data-testid="account-form"]').trigger('submit');

      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(ru.offline.saved), {
        timeout: 3000,
      });
      await flushPromises();
      expect(router.currentRoute.value.path).toBe(`/accounts/${created.id}`);
    }, 10000);

    /* A new account is not kept anywhere: the form says so and keeps what was typed. */
    it('says a new account was not saved, and keeps what was typed', async () => {
      const { w, router } = await mountForm(undefined, false, { offline: true });
      await flushPromises();
      onlineManager.setOnline(false);

      await w.get('[data-testid="form-name"]').setValue('Карман');
      await w.get('[data-testid="form-bank"]').setValue('Bank');
      await pickCountry(w, 'Росс', 'RU');
      await w.get('[data-testid="account-form"]').trigger('submit');

      await vi.waitFor(() => expect(said(toast)).toContain(ru.offline.notSaved), {
        timeout: 3000,
      });
      expect(router.currentRoute.value.path).toBe('/accounts/new');
      expect((w.get('[data-testid="form-name"]').element as HTMLInputElement).value).toBe('Карман');
    }, 10000);
  });
});
