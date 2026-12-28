import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { CurrencyDto, CurrencyUsage, ProfileDto } from '@magermoney/contracts';
import { defaultQueryOptions } from '../src/app/query.js';
import { routes } from '../src/app/router.js';
import { NotSentError } from '../src/shared/api/client.js';
import CurrenciesPage from '../src/modules/currencies/ui/CurrenciesPage.vue';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { said as told } from './fixtures/toasts.js';

const toast = vi.fn();
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const cur = (code: string, over: Partial<CurrencyDto> = {}): CurrencyDto => ({
  code,
  kind: 'fiat',
  scale: 2,
  symbol: null,
  nameRu: null,
  nameEn: code === 'COP' ? 'Colombian Peso' : code,
  icon: null,
  rateSource: 'open-er-api',
  ...over,
});

const CONNECTED = [cur('USD'), cur('EUR')];

const profile = (reporting: string[], main = reporting[0]!): ProfileDto => ({
  id: '11111111-1111-4111-8111-111111111111',
  displayName: null,
  locale: 'en',
  defaultCurrency: main,
  reportingCurrencies: reporting,
  onboardingCompletedAt: null,
  avatarEmoji: null,
  avatarColor: null,
});
const CATALOGUE = [...CONNECTED, cur('COP'), cur('KPW', { rateSource: null })];

const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

afterEach(() => {
  document.body.innerHTML = '';
  toast.mockClear();
});

function mountPage(
  fetch: (path: string, init?: RequestInit) => Promise<Response>,
  connected = CONNECTED,
  reporting = ['USD'],
  /** The app's own policy, for what happens with no connection. */
  offline = false,
) {
  const queryClient = new QueryClient({
    defaultOptions: offline
      ? { ...defaultQueryOptions, queries: { retry: false } }
      : { queries: { retry: false }, mutations: { retry: false } },
  });
  queryClient.setQueryData(['currencies', 'connected'], connected);
  queryClient.setQueryData(['me'], profile(reporting));

  return mount(CurrenciesPage, {
    global: {
      plugins: [
        [VueQueryPlugin, { queryClient }],
        createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages: { ru, en } }),
        createRouter({ history: createMemoryHistory(), routes }),
      ],
      provide: { api: { fetch } },
    },
    attachTo: document.body,
  });
}

/** The API's refusal to take a currency off, holding whatever `usage` says. */
const inUseBy = (usage: Partial<CurrencyUsage>) =>
  json(
    {
      code: 'CURRENCY_IN_USE',
      message: 'EUR is still used by 2 accounts',
      usage: {
        accounts: 0,
        archivedAccounts: 0,
        incomeSources: 0,
        inflows: 0,
        expenses: 0,
        budgets: 0,
        goals: 0,
        assets: 0,
        ...usage,
      } satisfies CurrencyUsage,
    },
    409,
  );

/** Something a request waits for until the test lets it go. */
function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}

const listed = () =>
  [...document.querySelectorAll('[data-slot="combobox-item"]')].map((el) =>
    el.getAttribute('data-testid')?.replace('currency-option-', ''),
  );

async function openPicker(w: ReturnType<typeof mountPage>) {
  await w
    .get('[data-testid="currencies-picker"] [data-testid="currency-trigger"]')
    .trigger('click');
  await flushPromises();
}

/** Everything but the choice itself waits behind the row's "⋯". Reka opens it from the keyboard too. */
async function openMenu(w: ReturnType<typeof mountPage>, code: string) {
  await w.get(`[data-testid="currency-more-${code}"]`).trigger('keydown', { key: 'Enter' });
  await flushPromises();
}
const inMenu = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
async function choose(w: ReturnType<typeof mountPage>, code: string, id: string) {
  if (!inMenu(id)) await openMenu(w, code);
  const item = inMenu(id);
  if (!item) throw new Error(`no ${id} in the menu of ${code}`);
  item.click();
  await flushPromises();
}

describe('CurrenciesPage', () => {
  it('lists what is connected, with each currency’s name', async () => {
    const w = mountPage(async () => json([]));
    await flushPromises();

    // USD is in the switch, so it sits in that section; EUR is below.
    expect(w.find('[data-testid="switch-row-USD"]').exists()).toBe(true);
    expect(w.find('[data-testid="currency-row-EUR"]').exists()).toBe(true);
    expect(w.find('[data-testid="currency-row-COP"]').exists()).toBe(false);
    w.unmount();
  });

  it('fetches the catalogue, which no other screen asks for', async () => {
    const paths: string[] = [];
    const w = mountPage(async (path) => {
      paths.push(path);
      return json(path === '/currencies' ? CATALOGUE : CONNECTED);
    });
    await flushPromises();
    expect(paths).toContain('/currencies');
    w.unmount();
  });

  it('offers the whole catalogue, and marks what is already there', async () => {
    const w = mountPage(async (path) => json(path === '/currencies' ? CATALOGUE : CONNECTED));
    await flushPromises();
    await openPicker(w);

    expect(listed()).toEqual(expect.arrayContaining(['USD', 'EUR', 'COP', 'KPW']));
    const usd = document.querySelector('[data-testid="currency-option-USD"]')!;
    expect(usd.getAttribute('data-disabled')).not.toBeNull();
    expect(usd.textContent).toContain('added');
    w.unmount();
  });

  it('adds a currency and shows it in the list straight away', async () => {
    let connected = CONNECTED;
    const w = mountPage(async (path, init) => {
      if (path === '/currencies') return json(CATALOGUE);
      if (init?.method === 'POST') {
        connected = [...CONNECTED, cur('COP')];
        return json(connected);
      }
      return json(connected);
    });
    await flushPromises();
    await openPicker(w);

    document.querySelector<HTMLElement>('[data-testid="currency-option-COP"]')!.click();
    await flushPromises();

    expect(w.find('[data-testid="currency-row-COP"]').exists()).toBe(true);
    w.unmount();
  });

  it('says so when a currency has no rate source, rather than letting it read as zero', async () => {
    const w = mountPage(async () => json([]), [...CONNECTED, cur('KPW', { rateSource: null })]);
    await flushPromises();

    const row = w.get('[data-testid="currency-row-KPW"]');
    expect(row.text()).toContain('No rate available');
    expect(w.get('[data-testid="currency-row-EUR"]').text()).not.toContain('No rate available');
    w.unmount();
  });

  it('removes a currency nothing uses', async () => {
    const calls: string[] = [];
    const w = mountPage(async (path, init) => {
      if (init?.method === 'DELETE') {
        calls.push(path);
        return json(null, 204);
      }
      return json(CONNECTED.filter((c) => c.code !== 'EUR'));
    });
    await flushPromises();

    await choose(w, 'EUR', 'currency-remove-EUR');
    expect(calls).toEqual(['/me/currencies/EUR']);
    w.unmount();
  });

  /* In the row it is about and in the person's language: the API's sentence is English, for the log. */
  it('says in the row why a currency in use stays, and clears it at the next try', async () => {
    let inUse = true;
    const w = mountPage(async (path, init) => {
      if (init?.method === 'DELETE')
        return inUse
          ? json({ code: 'CURRENCY_IN_USE', message: 'EUR is still used by 2 accounts' }, 409)
          : json(null, 204);
      if (path === '/me') return json(profile(['USD']));
      return json(inUse ? CONNECTED : [cur('USD')]);
    });
    await flushPromises();

    await choose(w, 'EUR', 'currency-remove-EUR');
    const reason = w.get('[data-testid="currency-row-EUR"] [role="alert"]');
    expect(reason.text()).toBe(en.errors.currencyInUse);
    expect(w.text()).not.toContain('2 accounts');
    expect(toast).not.toHaveBeenCalled();

    inUse = false;
    await choose(w, 'EUR', 'currency-remove-EUR');
    expect(w.find('[role="alert"]').exists()).toBe(false);
    expect(w.find('[data-testid="currency-row-EUR"]').exists()).toBe(false);
    w.unmount();
  });

  it('names every place that holds the currency, with a way there', async () => {
    const w = mountPage(async (path, init) => {
      if (init?.method === 'DELETE')
        return inUseBy({
          accounts: 2,
          archivedAccounts: 1,
          incomeSources: 1,
          inflows: 4,
          expenses: 3,
          budgets: 5,
          goals: 6,
          assets: 7,
        });
      return json(path === '/me' ? profile(['USD']) : CONNECTED);
    });
    await flushPromises();
    await choose(w, 'EUR', 'currency-remove-EUR');

    const places = w.findAll('[data-testid="currency-row-EUR"] [role="alert"] a');
    expect(places.map((a) => [a.text(), a.attributes('href')])).toEqual([
      ['Accounts: 2', '/accounts'],
      ['Archived accounts: 1', '/accounts?archive=open'],
      ['Income sources: 1', '/plan?tab=income'],
      ['Inflows: 4', '/plan?tab=income'],
      ['Expenses: 3', '/plan?tab=expenses'],
      ['Budgets: 5', '/plan?tab=budgets'],
      ['Goals: 6', '/goals?tab=goals'],
      ['Assets: 7', '/goals?tab=assets'],
    ]);
    expect(w.text()).toContain(en.currencies.usedIn.ended);
    w.unmount();
  });

  /* The case that used to send the person to a list where the account is not. */
  it('sends nobody to the list of accounts when only an archived one holds it', async () => {
    const w = mountPage(async (path, init) => {
      if (init?.method === 'DELETE') return inUseBy({ archivedAccounts: 1 });
      return json(path === '/me' ? profile(['USD']) : CONNECTED);
    });
    await flushPromises();
    await choose(w, 'EUR', 'currency-remove-EUR');

    const refusal = w.get('[data-testid="currency-row-EUR"] [role="alert"]');
    expect(refusal.findAll('a').map((a) => a.text())).toEqual(['Archived accounts: 1']);
    expect(refusal.text()).not.toContain(en.currencies.usedIn.ended);
    w.unmount();
  });

  it('will not let the last currency go: a list of none shows nothing', async () => {
    const w = mountPage(async () => json([]), [cur('USD')], ['USD']);
    await flushPromises();
    await openMenu(w, 'USD');
    const remove = inMenu('currency-remove-USD')!;
    expect(remove.getAttribute('data-disabled')).not.toBeNull();
    expect(remove.textContent).toContain(en.errors.lastCurrency);
    w.unmount();
  });

  /*
   * A row is a name, a code and one choice. What takes a currency off the list
   * is two steps away from it, so a finger that misses the choice opens a menu
   * at worst.
   */
  it('keeps one choice and one menu in a row, both named by the currency', async () => {
    const w = mountPage(async () => json([]), [...CONNECTED, cur('COP')], ['USD', 'EUR']);
    await flushPromises();

    for (const id of ['switch-row-USD', 'switch-row-EUR', 'currency-row-COP']) {
      const row = w.get(`[data-testid="${id}"]`);
      expect(row.findAll('input')).toHaveLength(1);
      expect(row.findAll('button')).toHaveLength(1);
    }
    const cop = w.get('[data-testid="currency-row-COP"]');
    const label = cop.get('label');
    expect(label.find('input[type="checkbox"]').exists()).toBe(true);
    expect(label.text()).toContain('Colombian Peso');
    expect(label.text()).toContain('COP');
    expect(cop.get('button').attributes('aria-label')).toBe('Actions for Colombian Peso');
    expect(cop.html()).not.toMatch(/truncate|line-clamp/);
    expect(inMenu('currency-remove-COP')).toBeNull();
    w.unmount();
  });

  it('leaves focus on the next row when a currency goes', async () => {
    let connected = [...CONNECTED, cur('COP')];
    const w = mountPage(async (path, init) => {
      if (init?.method === 'DELETE') {
        connected = connected.filter((c) => c.code !== 'EUR');
        return json(null, 204);
      }
      if (path === '/me') return json(profile(['USD']));
      return json(connected);
    }, connected);
    await flushPromises();
    await choose(w, 'EUR', 'currency-remove-EUR');
    await vi.waitFor(() =>
      expect(document.activeElement?.getAttribute('data-testid')).toBe('currency-more-COP'),
    );
    expect(w.get('[data-testid="currencies-said"]').text()).toBe('Removed EUR from the list');
    w.unmount();
  });
});

describe('CurrenciesPage, the display switch', () => {
  /* The GET has to answer with the same switch the test seeded, or the refetch
     on mount replaces it and the rows under test are gone. */
  const patched = (
    calls: { path: string; body: unknown }[],
    reporting: string[],
    connected = CONNECTED,
  ) => {
    let stored = profile(reporting);
    return async (path: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        calls.push({ path, body });
        stored = { ...stored, ...body };
        return json(stored);
      }
      if (path === '/currencies') return json(CATALOGUE);
      if (path === '/me') return json(stored);
      return json(connected);
    };
  };

  it('shows the switch currencies on top, in the order the switch uses', async () => {
    const w = mountPage(async () => json([]), [...CONNECTED, cur('COP')], ['EUR', 'USD']);
    await flushPromises();

    const order = [...w.element.querySelectorAll('[data-testid^="switch-row-"]')].map((el) =>
      el.getAttribute('data-testid'),
    );
    expect(order).toEqual(['switch-row-EUR', 'switch-row-USD']);
    // Everything not in the switch is below it, not repeated above.
    expect(w.find('[data-testid="currency-row-COP"]').exists()).toBe(true);
    expect(w.find('[data-testid="currency-row-USD"]').exists()).toBe(false);
    w.unmount();
  });

  it('counts what is in the switch out of the maximum', async () => {
    const w = mountPage(async () => json([]), [...CONNECTED, cur('COP')], ['USD', 'EUR']);
    await flushPromises();
    expect(w.get('[data-testid="switch-count"]').text()).toBe('2 of 5');
    w.unmount();
  });

  it('greys out the rest once the switch is full, and says what to do about it', async () => {
    const full = ['USD', 'EUR', 'COP', 'GEL', 'KZT'];
    const w = mountPage(async () => json([]), [...full.map((c) => cur(c)), cur('KPW')], full);
    await flushPromises();

    expect(w.get('[data-testid="switch-count"]').text()).toBe('5 of 5');
    expect(w.get('[data-testid="switch-toggle-KPW"]').attributes('disabled')).toBeDefined();
    expect(w.text()).toContain('Deselect one to choose another.');
    w.unmount();
  });

  it('will not let the last one out of the switch, and says so once', async () => {
    const w = mountPage(async () => json([]), CONNECTED, ['USD']);
    await flushPromises();

    expect(w.get('[data-testid="switch-toggle-USD"]').attributes('disabled')).toBeDefined();
    expect(w.get('[data-testid="switch-last-note"]').text()).toBe('Keep at least one.');
    w.unmount();
  });

  it('adds a currency to the switch at the end', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const w = mountPage(patched(calls, ['USD']), CONNECTED, ['USD']);
    await flushPromises();

    await w.get('[data-testid="switch-toggle-EUR"]').trigger('change');
    await flushPromises();
    expect(calls.at(-1)?.body).toMatchObject({ reportingCurrencies: ['USD', 'EUR'] });
    w.unmount();
  });

  /*
   * Two named steps instead of a drag: they work the same under a finger, a key
   * and a screen reader. The menu closes each time, because its row moves away
   * from under the finger. Each step says where the currency stands now.
   */
  it('moves a currency a place at a time, and says the place', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const three = [...CONNECTED, cur('COP')];
    const w = mountPage(patched(calls, ['USD', 'EUR', 'COP'], three), three, ['USD', 'EUR', 'COP']);
    await flushPromises();

    await choose(w, 'COP', 'switch-up-COP');
    expect(calls.at(-1)?.body).toMatchObject({ reportingCurrencies: ['USD', 'COP', 'EUR'] });
    expect(w.get('[data-testid="currencies-said"]').text()).toBe('Colombian Peso: 2 of 3');

    expect(inMenu('switch-up-COP')).toBeNull();
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(w.get('[data-testid="currency-more-COP"]').element),
    );
    await choose(w, 'COP', 'switch-up-COP');
    expect(calls.at(-1)?.body).toMatchObject({ reportingCurrencies: ['COP', 'USD', 'EUR'] });

    // At the top there is nowhere further to go, and nothing is sent.
    await openMenu(w, 'COP');
    expect(inMenu('switch-up-COP')?.getAttribute('data-disabled')).not.toBeNull();
    const before = calls.length;
    await choose(w, 'COP', 'switch-up-COP');
    expect(calls).toHaveLength(before);
    await choose(w, 'COP', 'switch-down-COP');
    expect(calls.at(-1)?.body).toMatchObject({ reportingCurrencies: ['USD', 'COP', 'EUR'] });
    w.unmount();
  });

  it('puts a currency first in one step', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const three = [...CONNECTED, cur('COP')];
    const w = mountPage(patched(calls, ['USD', 'EUR', 'COP'], three), three, ['USD', 'EUR', 'COP']);
    await flushPromises();
    await choose(w, 'COP', 'switch-first-COP');
    expect(calls.map((c) => c.body)).toEqual([
      { reportingCurrencies: ['COP', 'USD', 'EUR'], defaultCurrency: 'USD' },
    ]);
    expect(w.get('[data-testid="currencies-said"]').text()).toBe('Colombian Peso: 1 of 3');
    await openMenu(w, 'COP');
    expect(inMenu('switch-first-COP')?.getAttribute('data-disabled')).not.toBeNull();
    w.unmount();
  });

  /*
   * A browser drops the focus of a row it moves; this DOM does not, so the test
   * drops it.
   */
  it('gives focus back to the menu of a row that has moved', async () => {
    const net = deferred();
    const answer = patched([], ['USD', 'EUR']);
    const w = mountPage(
      async (path, init) => {
        if (init?.method === 'PATCH') await net.promise;
        return answer(path, init);
      },
      CONNECTED,
      ['USD', 'EUR'],
    );
    await flushPromises();
    await openMenu(w, 'EUR');
    const row = w.get('[data-testid="switch-row-EUR"]').element;
    const moved = new MutationObserver(() => {
      if (row.previousElementSibling === null) (document.activeElement as HTMLElement).blur();
    });
    moved.observe(row.parentElement!, { childList: true });
    inMenu('switch-up-EUR')!.click();
    await vi.waitFor(() => expect(row.previousElementSibling).toBeNull());
    await new Promise((r) => setTimeout(r, 0));
    moved.disconnect();
    (document.activeElement as HTMLElement).blur();
    net.release();
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(w.get('[data-testid="currency-more-EUR"]').element),
    );
    w.unmount();
  });

  /*
   * The server takes a removed currency out of the switch as well, and may name
   * another one main. The screen has to know before the next press.
   */
  it('counts, orders and names the main currency as the server does after a removal', async () => {
    const all = [...CONNECTED, cur('COP'), cur('GEL'), cur('KZT'), cur('KPW')];
    let connected = all;
    let stored = profile(['USD', 'EUR', 'COP', 'GEL', 'KZT']);
    const patches: unknown[] = [];
    const w = mountPage(
      async (path, init) => {
        if (init?.method === 'DELETE') {
          connected = connected.filter((c) => c.code !== 'USD');
          stored = profile(['EUR', 'COP', 'GEL', 'KZT']);
          return json(null, 204);
        }
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body));
          patches.push(body);
          if (body.reportingCurrencies.includes('USD'))
            return json({ code: 'VALIDATION', message: 'USD is not connected' }, 400);
          stored = { ...stored, ...body };
          return json(stored);
        }
        if (path === '/currencies') return json(all);
        return json(path === '/me' ? stored : connected);
      },
      connected,
      stored.reportingCurrencies,
    );
    await flushPromises();
    expect(w.get('[data-testid="switch-count"]').text()).toBe('5 of 5');

    await choose(w, 'USD', 'currency-remove-USD');
    await vi.waitFor(() => expect(w.get('[data-testid="switch-count"]').text()).toBe('4 of 5'));
    expect(w.find('[data-testid="main-note-EUR"]').exists()).toBe(true);
    expect(w.get('[data-testid="switch-toggle-KPW"]').attributes('disabled')).toBeUndefined();
    expect(w.get('[data-testid="currencies-said"]').text()).toBe(
      'Removed USD from the list. Default currency: EUR',
    );

    await choose(w, 'KZT', 'switch-up-KZT');
    expect(patches).toEqual([
      { reportingCurrencies: ['EUR', 'COP', 'KZT', 'GEL'], defaultCurrency: 'EUR' },
    ]);
    expect(toast).not.toHaveBeenCalled();
    w.unmount();
  });

  it('holds a press made while a currency is leaving until the server has let it go', async () => {
    const net = deferred();
    let connected = [...CONNECTED, cur('COP')];
    let stored = profile(['USD', 'EUR', 'COP']);
    const patches: unknown[] = [];
    const w = mountPage(
      async (path, init) => {
        if (init?.method === 'DELETE') {
          await net.promise;
          connected = connected.filter((c) => c.code !== 'EUR');
          stored = profile(['USD', 'COP']);
          return json(null, 204);
        }
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body));
          patches.push(body);
          stored = { ...stored, ...body };
          return json(stored);
        }
        if (path === '/currencies') return json(CATALOGUE);
        return json(path === '/me' ? stored : connected);
      },
      connected,
      stored.reportingCurrencies,
    );
    await flushPromises();
    await choose(w, 'EUR', 'currency-remove-EUR');
    await choose(w, 'COP', 'switch-first-COP');
    expect(patches).toEqual([]);
    net.release();
    await vi.waitFor(() =>
      expect(patches).toEqual([{ reportingCurrencies: ['COP', 'USD'], defaultCurrency: 'USD' }]),
    );
    w.unmount();
  });

  it('says which currency became the main one, chosen or by itself', async () => {
    const w = mountPage(patched([], ['USD', 'EUR']), CONNECTED, ['USD', 'EUR']);
    await flushPromises();
    const said = () => w.get('[data-testid="currencies-said"]').text();
    await choose(w, 'EUR', 'switch-main-EUR');
    await vi.waitFor(() => expect(said()).toBe('Default currency: EUR'));
    await w.get('[data-testid="switch-toggle-EUR"]').setValue(false);
    await vi.waitFor(() => expect(said()).toBe('Default currency: USD'));
    w.unmount();
  });

  /*
   * The ticked row leaves for the other list, and the one below is under the
   * finger a moment later: the second tap of a double tap would untick that.
   */
  it('lets a second quick tap go when another row has come under the finger', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const three = [...CONNECTED, cur('COP')];
    const w = mountPage(patched(calls, ['USD', 'EUR', 'COP'], three), three, ['USD', 'EUR', 'COP']);
    await flushPromises();
    const tap = (code: string, detail = 1) =>
      w
        .get(`[data-testid="currency-choice-${code}"]`)
        .element.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, detail }),
        );
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(1000);
    tap('EUR');
    await flushPromises();
    now.mockReturnValue(1140);
    tap('COP');
    await flushPromises();
    expect(calls.map((c) => c.body)).toEqual([
      { reportingCurrencies: ['USD', 'COP'], defaultCurrency: 'USD' },
    ]);
    // Aimed at on purpose, a little later, it counts.
    now.mockReturnValue(1500);
    tap('COP');
    await flushPromises();
    expect(calls).toHaveLength(2);
    now.mockRestore();
    w.unmount();
  });

  it('offers a place and the main role only to the currencies amounts are shown in', async () => {
    const w = mountPage(async () => json([]), [...CONNECTED, cur('COP')], ['USD', 'EUR']);
    await flushPromises();
    await openMenu(w, 'COP');
    expect(inMenu('currency-remove-COP')).not.toBeNull();
    for (const id of ['switch-first-COP', 'switch-up-COP', 'switch-down-COP', 'switch-main-COP'])
      expect(inMenu(id), id).toBeNull();
    w.unmount();
  });

  /* The row leaves for the other list under the person's hand, and the key press after it belongs to the same currency. */
  it('keeps focus on the choice when it moves the row to the other list, before the server answers', async () => {
    const net = deferred();
    const answer = patched([], ['USD']);
    const w = mountPage(
      async (path, init) => {
        if (init?.method === 'PATCH') await net.promise;
        return answer(path, init);
      },
      CONNECTED,
      ['USD'],
    );
    await flushPromises();
    const tick = w.get<HTMLInputElement>('[data-testid="switch-toggle-EUR"]');
    tick.element.focus();
    await tick.setValue(true);
    await vi.waitFor(() => expect(w.find('[data-testid="switch-row-EUR"]').exists()).toBe(true));
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(w.get('[data-testid="switch-toggle-EUR"]').element),
    );
    net.release();
    await flushPromises();
    w.unmount();
  });

  it('says in words which currency is the main one, on that row alone', async () => {
    const w = mountPage(async () => json([]), CONNECTED, ['USD', 'EUR']);
    await flushPromises();

    expect(w.get('[data-testid="main-note-USD"]').text()).toBe('default currency');
    expect(w.find('[data-testid="main-note-EUR"]').exists()).toBe(false);
    await openMenu(w, 'USD');
    expect(inMenu('switch-main-USD')).toBeNull();
    w.unmount();
  });

  /* What the server refused goes back to how it was, in the person's language. */
  it('puts the choice back and says so when the server refuses it', async () => {
    const w = mountPage(
      async (path, init) => {
        if (init?.method === 'PATCH') return json({ code: 'X', message: 'Too many' }, 409);
        if (path === '/me') return json(profile(['USD']));
        return json(path === '/currencies' ? CATALOGUE : CONNECTED);
      },
      CONNECTED,
      ['USD'],
    );
    await flushPromises();
    await w.get('[data-testid="switch-toggle-EUR"]').setValue(true);
    await vi.waitFor(() => expect(told(toast)).toContain(en.currencies.switchFailed));
    const tick = w.get<HTMLInputElement>('[data-testid="switch-toggle-EUR"]');
    expect(tick.element.checked).toBe(false);
    expect(w.find('[data-testid="currency-row-EUR"]').exists()).toBe(true);
    w.unmount();
  });

  it('shows the saved choice, order and main currency when opened again', async () => {
    const three = [...CONNECTED, cur('COP')];
    const server = patched([], ['USD'], three);
    const first = mountPage(server, three, ['USD']);
    await flushPromises();
    await first.get('[data-testid="switch-toggle-EUR"]').setValue(true);
    await flushPromises();
    await choose(first, 'EUR', 'switch-up-EUR');
    await choose(first, 'EUR', 'switch-main-EUR');
    first.unmount();
    document.body.innerHTML = '';

    const again = mountPage(server, three, ['USD']);
    await flushPromises();
    const order = [...again.element.querySelectorAll('[data-testid^="switch-row-"]')].map((el) =>
      el.getAttribute('data-testid'),
    );
    expect(order).toEqual(['switch-row-EUR', 'switch-row-USD']);
    expect(again.find('[data-testid="main-note-EUR"]').exists()).toBe(true);
    again.unmount();
  });

  it('moves the main currency without reordering the switch', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const w = mountPage(patched(calls, ['USD', 'EUR']), CONNECTED, ['USD', 'EUR']);
    await flushPromises();

    await choose(w, 'EUR', 'switch-main-EUR');
    expect(calls.at(-1)?.body).toMatchObject({
      reportingCurrencies: ['USD', 'EUR'],
      defaultCurrency: 'EUR',
    });
    w.unmount();
  });

  it('takes the main currency along when it is the one removed', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const w = mountPage(patched(calls, ['USD', 'EUR']), CONNECTED, ['USD', 'EUR']);
    await flushPromises();

    await w.get('[data-testid="switch-toggle-USD"]').trigger('change');
    await flushPromises();
    expect(calls.at(-1)?.body).toMatchObject({
      reportingCurrencies: ['EUR'],
      defaultCurrency: 'EUR',
    });
    w.unmount();
  });

  describe('with no connection', () => {
    afterEach(() => onlineManager.setOnline(true));

    const offlineFetch = async (path: string, init?: RequestInit) => {
      if (init?.method !== undefined && init.method !== 'GET') throw new NotSentError();
      return json(path === '/currencies' ? CATALOGUE : CONNECTED);
    };
    const notSaved = "No connection, so nothing was saved. Try again when you're back online.";

    it('says a currency was not added', async () => {
      const w = mountPage(offlineFetch, CONNECTED, ['USD'], true);
      await flushPromises();
      onlineManager.setOnline(false);
      await openPicker(w);

      document.querySelector<HTMLElement>('[data-testid="currency-option-COP"]')!.click();

      await vi.waitFor(() => expect(told(toast)).toContain(notSaved), { timeout: 3000 });
      expect(w.find('[data-testid="currency-row-COP"]').exists()).toBe(false);
      w.unmount();
    }, 10000);

    it('says a currency was not removed', async () => {
      const w = mountPage(offlineFetch, CONNECTED, ['USD'], true);
      await flushPromises();
      onlineManager.setOnline(false);

      await choose(w, 'EUR', 'currency-remove-EUR');

      await vi.waitFor(() => expect(w.get('[role="alert"]').text()).toBe(notSaved), {
        timeout: 3000,
      });
      expect(w.find('[data-testid="currency-row-EUR"]').exists()).toBe(true);
      w.unmount();
    }, 10000);

    /*
     * The switch is the profile, and a profile change is kept on the device
     * until the network is back (ADR 0012): the screen says so at once and
     * already shows it, rather than waiting on a write that cannot answer.
     */
    function switchServer(reporting: string[]) {
      const net = { down: false };
      let stored = profile(reporting);
      const patches: unknown[] = [];
      const fetch = async (path: string, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          if (net.down) throw new TypeError('Failed to fetch');
          const body = JSON.parse(String(init.body));
          patches.push(body);
          stored = { ...stored, ...body };
          return json(stored);
        }
        if (path === '/me') return json(stored);
        return json(path === '/currencies' ? CATALOGUE : CONNECTED);
      };
      return {
        fetch,
        patches,
        goOffline: () => {
          net.down = true;
          onlineManager.setOnline(false);
        },
        goOnline: () => {
          net.down = false;
          onlineManager.setOnline(true);
        },
      };
    }
    const saved = en.offline.saved;
    const said = (message: string) => toast.mock.calls.filter(([m]) => m === message);
    const order = (w: ReturnType<typeof mountPage>) =>
      [...w.element.querySelectorAll('[data-testid^="switch-row-"]')].map((el) =>
        el.getAttribute('data-testid')?.replace('switch-row-', ''),
      );

    it('says a new order is kept on the device, and sends it once the connection is back', async () => {
      const server = switchServer(['USD', 'EUR']);
      const w = mountPage(server.fetch, CONNECTED, ['USD', 'EUR'], true);
      await flushPromises();
      server.goOffline();

      await choose(w, 'EUR', 'switch-up-EUR');

      await vi.waitFor(() => expect(said(saved)).toHaveLength(1), { timeout: 3000 });
      expect(order(w)).toEqual(['EUR', 'USD']);
      expect(server.patches).toEqual([]);

      server.goOnline();
      await vi.waitFor(
        () =>
          expect(server.patches).toEqual([
            { reportingCurrencies: ['EUR', 'USD'], defaultCurrency: 'USD' },
          ]),
        { timeout: 3000 },
      );
      w.unmount();
    }, 10000);

    it('says a new main currency is kept on the device', async () => {
      const server = switchServer(['USD', 'EUR']);
      const w = mountPage(server.fetch, CONNECTED, ['USD', 'EUR'], true);
      await flushPromises();
      server.goOffline();

      await choose(w, 'EUR', 'switch-main-EUR');

      await vi.waitFor(() => expect(said(saved)).toHaveLength(1), { timeout: 3000 });
      expect(w.find('[data-testid="main-note-EUR"]').exists()).toBe(true);
      w.unmount();
    }, 10000);
  });
});
