import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import type { CurrencyDto, ProfileDto } from '@magermoney/contracts';
import { colourOf, contrast, formPlacements, paint, surfaces } from '@magermoney/ui/test/paint';
import { defaultQueryOptions } from '../src/app/query.js';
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
      ],
      provide: { api: { fetch } },
    },
    attachTo: document.body,
  });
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

    await w.get('[data-testid="currency-remove-EUR"]').trigger('click');
    await flushPromises();
    expect(calls).toEqual(['/me/currencies/EUR']);
    w.unmount();
  });

  it('shows the API’s own explanation when the currency is still in use', async () => {
    const w = mountPage(async (path, init) => {
      if (init?.method === 'DELETE')
        return json({ code: 'CURRENCY_IN_USE', message: 'EUR is still used by 2 accounts' }, 409);
      return json(CONNECTED);
    });
    await flushPromises();

    await w.get('[data-testid="currency-remove-EUR"]').trigger('click');
    await flushPromises();
    expect(told(toast)).toContain('EUR is still used by 2 accounts');
    w.unmount();
  });

  it('will not let the last currency go: a list of none shows nothing', async () => {
    const w = mountPage(async () => json([]), [cur('USD')], ['USD']);
    await flushPromises();
    expect(w.get('[data-testid="currency-remove-USD"]').attributes('disabled')).toBeDefined();
    w.unmount();
  });
});

describe('CurrenciesPage, the display switch', () => {
  /* The GET has to answer with the same switch the test seeded, or the refetch
     on mount replaces it and the rows under test are gone. */
  const patched =
    (calls: { path: string; body: unknown }[], reporting: string[]) =>
    async (path: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        calls.push({ path, body });
        return json({ ...profile(reporting), ...body });
      }
      if (path === '/currencies') return json(CATALOGUE);
      if (path === '/me') return json(profile(reporting));
      return json(CONNECTED);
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
    expect(w.text()).toContain('Take one off to add another.');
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

  it('reorders the switch from the keyboard, without a pointer', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const w = mountPage(patched(calls, ['USD', 'EUR']), CONNECTED, ['USD', 'EUR']);
    await flushPromises();

    await w.get('[data-testid="switch-drag-EUR"]').trigger('keydown', { key: 'ArrowUp' });
    await flushPromises();
    expect(calls.at(-1)?.body).toMatchObject({ reportingCurrencies: ['EUR', 'USD'] });

    // The top row stays put rather than sending a move the API would refuse.
    const first = w.element
      .querySelector('[data-testid^="switch-row-"]')
      ?.getAttribute('data-testid')
      ?.replace('switch-row-', '');
    const before = calls.length;
    await w.get(`[data-testid="switch-drag-${first}"]`).trigger('keydown', { key: 'ArrowUp' });
    await flushPromises();
    expect(calls.length).toBe(before);
    w.unmount();
  });

  it('says in words which currency the star means, on that row alone', async () => {
    const w = mountPage(async () => json([]), CONNECTED, ['USD', 'EUR']);
    await flushPromises();

    expect(w.get('[data-testid="main-note-USD"]').text()).toBe('main currency');
    expect(w.find('[data-testid="main-note-EUR"]').exists()).toBe(false);
    w.unmount();
  });

  /*
   * The filled star is the only thing that shows which radio is on, so as a
   * graphic it owes 3:1 to whatever the row stands on (WCAG 1.4.11). It has no
   * fill under it; measured as the screen paints it, the brand fill in that
   * role read 3.17:1 on a dark card and 2.71:1 on a dark sheet.
   */
  it.each(formPlacements)(
    'draws the star of the main currency at 3:1, in %s, on the %s',
    async (theme, surface) => {
      const w = mountPage(async () => json([]), CONNECTED, ['USD', 'EUR']);
      try {
        await flushPromises();
        const radio = w.get<HTMLInputElement>('[data-testid="switch-main-USD"]');
        expect(radio.element.checked).toBe(true);
        const star = radio.element.parentElement?.querySelector('svg');
        if (!star) throw new Error('the main currency has no star beside its radio');

        const ink = colourOf([...star.classList], theme, '', 'text');
        if (!ink) throw new Error('the star sets no colour');
        const under = surfaces(theme)[surface];
        expect(contrast(paint([...under, ink]), paint(under))).toBeGreaterThanOrEqual(3);
      } finally {
        w.unmount();
      }
    },
  );

  /*
   * The outline star is the only thing on a row that says the row can become
   * the main currency, so it owes the same 3:1 as the filled one. At 60 % of
   * the muted tone it read 2.27:1 on the light canvas.
   */
  it.each(formPlacements)(
    'draws the star of a currency that is not the main one at 3:1, in %s, on the %s',
    async (theme, surface) => {
      const w = mountPage(async () => json([]), CONNECTED, ['USD', 'EUR']);
      try {
        await flushPromises();
        const radio = w.get<HTMLInputElement>('[data-testid="switch-main-EUR"]');
        expect(radio.element.checked).toBe(false);
        const star = radio.element.parentElement?.querySelector('svg');
        if (!star) throw new Error('a currency that is not the main one has no star');

        const ink = colourOf([...star.classList], theme, '', 'text');
        if (!ink) throw new Error('the star sets no colour');
        const under = surfaces(theme)[surface];
        expect(contrast(paint([...under, ink]), paint(under))).toBeGreaterThanOrEqual(3);
      } finally {
        w.unmount();
      }
    },
  );

  /*
   * Colour is not what tells the two stars apart (WCAG 1.4.1): the main
   * currency's star is filled, every other one is an outline, and the radio
   * under each says which one is on.
   */
  it('tells the main star from the others by its fill, not by colour alone', async () => {
    const w = mountPage(async () => json([]), CONNECTED, ['USD', 'EUR']);
    try {
      await flushPromises();
      const starOf = (code: string) => {
        const radio = w.get<HTMLInputElement>(`[data-testid="switch-main-${code}"]`);
        const star = radio.element.parentElement?.querySelector('svg');
        if (!star) throw new Error(`${code} has no star beside its radio`);
        return { checked: radio.element.checked, star };
      };
      const main = starOf('USD');
      const other = starOf('EUR');

      expect(main.checked).toBe(true);
      expect(main.star.classList).toContain('fill-current');
      expect(other.checked).toBe(false);
      expect([...other.star.classList].filter((c) => c.startsWith('fill-'))).toEqual([]);
      expect(other.star.getAttribute('fill')).toBe('none');
    } finally {
      w.unmount();
    }
  });

  it('moves the main currency without reordering the switch', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const w = mountPage(patched(calls, ['USD', 'EUR']), CONNECTED, ['USD', 'EUR']);
    await flushPromises();

    await w.get('[data-testid="switch-main-EUR"]').trigger('change');
    await flushPromises();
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
      if (init?.method !== undefined && init.method !== 'GET')
        throw new TypeError('Failed to fetch');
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

      await w.get('[data-testid="currency-remove-EUR"]').trigger('click');

      await vi.waitFor(() => expect(told(toast)).toContain(notSaved), { timeout: 3000 });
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

      await w.get('[data-testid="switch-drag-EUR"]').trigger('keydown', { key: 'ArrowUp' });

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

      await w.get('[data-testid="switch-main-EUR"]').trigger('change');

      await vi.waitFor(() => expect(said(saved)).toHaveLength(1), { timeout: 3000 });
      expect(w.find('[data-testid="main-note-EUR"]').exists()).toBe(true);
      w.unmount();
    }, 10000);
  });
});
