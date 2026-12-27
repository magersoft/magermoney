import { QueryClient } from '@tanstack/vue-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import AccountsPage from '../src/modules/accounts/ui/AccountsPage.vue';
import AccountsScreen from '../src/modules/accounts/ui/AccountsScreen.vue';
import AuthCallbackPage from '../src/modules/auth/ui/AuthCallbackPage.vue';
import CurrenciesPage from '../src/modules/currencies/ui/CurrenciesPage.vue';
import IncomeSegment from '../src/modules/income/ui/IncomeSegment.vue';
import IncomeSourcePage from '../src/modules/income/ui/IncomeSourcePage.vue';
import SettingsPage from '../src/modules/profile/ui/SettingsPage.vue';
import RatesPage from '../src/modules/rates/ui/RatesPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import TransfersPage from '../src/modules/transfers/ui/TransfersPage.vue';
import ru from '../src/locales/ru.json';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';

const id = '11111111-1111-4111-8111-111111111111';

afterEach(() => {
  resetDisplayCurrency();
  vi.unstubAllGlobals();
});

describe('first read fails and can be retried in place', () => {
  const cases = [
    ['transfers', TransfersPage, '/transfers', '/transfers', ru.transfers.empty],
    ['account', AccountsScreen, '/accounts/' + id, '/accounts', 'Acc EUR'],
    ['income plan', IncomeSegment, '/plan', '/income-sources', ru.income.empty.title],
    [
      'income source',
      IncomeSourcePage,
      '/plan/income/' + id,
      '/income-sources',
      ru.income.source.notFound,
    ],
    ['settings', SettingsPage, '/settings', '/me', ru.settings.profile.title],
    ['rates', RatesPage, '/settings/rates', '/rates', '17 сентября'],
    ['currencies', CurrenciesPage, '/settings/currencies', '/me/currencies', 'EUR'],
  ] as const;
  for (const [label, screen, route, endpoint, recovered] of cases)
    it(label, async () => {
      let calls = 0;
      let failing = true;
      const fetch = apiOf((path) => {
        if (path.split('?')[0] !== endpoint) return undefined;
        calls++;
        if (failing) return json({}, 500);
        return endpoint === '/accounts' ? json([acc(id, 'EUR')]) : undefined;
      });
      const { wrapper, router } = await mountAt(
        screen,
        route,
        fetch,
        {
          global: { stubs: { Select: true, AvatarSheet: true, AlertDialog: true } },
        },
        true,
        new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } }),
      );
      try {
        await flushPromises();
        const alert = wrapper.find('[role="alert"]');
        expect(alert.exists()).toBe(true);
        const retry = alert.get('button');
        if (screen === TransfersPage) expect(wrapper.text()).not.toContain(ru.transfers.empty);
        if (screen === IncomeSourcePage) {
          expect(wrapper.get('[data-testid="nav-back"]').text()).toBe(ru.action.back);
          expect(wrapper.text()).not.toContain(ru.income.source.notFound);
        }
        failing = false;
        const before = calls;
        await retry.trigger('click');
        await flushPromises();
        expect(calls).toBeGreaterThan(before);
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
        expect(wrapper.text()).toContain(recovered);
        expect(router.currentRoute.value.path).toBe(route);
      } finally {
        wrapper.unmount();
      }
    });
});

const slowCases = [
  ['accounts', AccountsPage, '/accounts', 'Курсы на'],
  ['rates', RatesPage, '/settings/rates', 'Курсы на'],
] as const;
for (const [name, screen, path, label] of slowCases)
  it(name + ' shows the date only after the rates arrive', async () => {
    let answer!: (response: Response) => void;
    const delayed = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    // A date stands only where something is counted by a rate.
    const api = apiOf((url) => (url === '/accounts' ? json([acc(id, 'USD')]) : undefined));
    const { wrapper } = await mountAt(screen, path, (url) =>
      url === '/rates' ? delayed : api(url),
    );
    try {
      await flushPromises();
      expect(wrapper.text()).not.toContain(label);
      answer(await api('/rates'));
      await flushPromises();
      expect(wrapper.text()).toContain('17 сентября');
    } finally {
      wrapper.unmount();
    }
  });

it('offers sign-in again without displaying the callback error from the provider', async () => {
  vi.stubGlobal(
    'location',
    new URL('http://localhost/auth/callback?error_description=provider-sentinel'),
  );
  const { wrapper, router } = await mountAt(
    AuthCallbackPage,
    '/auth/callback',
    apiOf(() => undefined),
  );
  try {
    await flushPromises();
    expect(wrapper.text()).toContain(ru.auth.callback.failedBody);
    expect(wrapper.text()).not.toContain('provider-sentinel');
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('sign-in');
  } finally {
    wrapper.unmount();
  }
});

it('explains an empty rates response without showing a date or an error', async () => {
  const { wrapper } = await mountAt(
    RatesPage,
    '/settings/rates',
    apiOf((path) => (path === '/rates' ? json([]) : undefined)),
  );
  try {
    await flushPromises();
    expect(wrapper.text()).toContain(ru.readState.ratesEmpty);
    expect(wrapper.text()).not.toContain('Курсы на');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  } finally {
    wrapper.unmount();
  }
});

it('tells an unreachable transfers endpoint apart from an empty list and an HTTP error', async () => {
  const api = apiOf(() => undefined);
  const { wrapper } = await mountAt(TransfersPage, '/transfers', (path) => {
    if (path.startsWith('/transfers?')) throw new TypeError('Failed to fetch');
    return api(path);
  });
  try {
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain(ru.readState.offline);
    expect(wrapper.text()).not.toContain(ru.transfers.empty);
  } finally {
    wrapper.unmount();
  }
});
