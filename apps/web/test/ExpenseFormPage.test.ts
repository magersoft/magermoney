import { leaks } from '@magermoney/ui/test/leaks';
import { amountsSwitch } from './fixtures/hidden-amounts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { API_KEY } from '../src/shared/api/use-api.js';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import { pickCurrency } from './fixtures/currency-picker.js';
import { profile } from './fixtures/income-mount.js';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const CAT = '22222222-2222-4222-8222-222222222222';
const ID = '11111111-1111-4111-8111-111111111111';
const dto = {
  id: ID,
  categoryId: CAT,
  name: 'Rent',
  amount: '1400',
  currency: 'EUR',
  period: 'monthly',
  billingDay: null,
  billingMonth: null,
  isEssential: false,
  activeFrom: '2026-01-01',
  activeTo: null,
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The picker's list and the questions are portalled, so the form is read from the body too. */
const sheet = () => new DOMWrapper(document.body);
const field = (testid: string) => sheet().get(`[data-testid="${testid}"] input`);
const amount = () => field('expense-amount');
const save = () => sheet().get('[data-testid="expense-form"]').trigger('submit');

async function mountForm(
  path: string,
  fetch: (p: string, init?: RequestInit) => Promise<Response>,
  locale = 'ru',
) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/plan', name: 'plan', component: { template: '<div />' } },
      { path: '/plan/expenses/new', name: 'expense-new', component: ExpenseFormPage },
      { path: '/plan/expenses/:id/edit', name: 'expense-edit', component: ExpenseFormPage },
    ],
  });
  await router.push(path);
  const w = mount(ExpenseFormPage, {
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
        createI18n({ legacy: false, locale, messages: { ru, en } }),
        router,
      ],
      provide: { [API_KEY as unknown as string]: { fetch } },
    },
    attachTo: document.body,
  });
  await flushPromises();
  return { w, router };
}

const base = (path: string) => {
  if (path === '/me') return json(profile);
  if (path === '/me/currencies')
    return json([
      {
        code: 'EUR',
        kind: 'fiat',
        scale: 2,
        symbol: null,
        nameRu: null,
        nameEn: null,
        icon: null,
        rateSource: 'open-er-api',
      },
    ]);
  if (path === '/expense-categories')
    return json([{ id: CAT, name: 'Housing', icon: null, sortOrder: 0 }]);
  return null;
};

describe('ExpenseFormPage', () => {
  // The display currency is one instance for the whole app; each mount gets its own.
  beforeEach(() => resetDisplayCurrency());

  it('edits the full charge with a live monthly description, never an old or hidden value', async () => {
    const hidden = amountsSwitch();
    const writes: unknown[] = [];
    const annual = { ...dto, period: 'yearly', amount: '9217477.44' };
    const { w } = await mountForm('/plan/expenses/' + ID + '/edit', async (path, init) => {
      if (init?.method === 'PATCH') {
        writes.push(JSON.parse(String(init.body)));
        return json({ ...annual, amount: '172.43' });
      }
      return base(path) ?? json([annual]);
    });
    try {
      const row = () => w.get('[data-testid=expense-amount]');
      expect(row().text()).toContain('Сумма за год');
      expect(row().text()).toMatch(/768\s123,12.*в месяц/);
      expect(leaks(w.element, ['768123'])).not.toEqual([]);
      hidden.value = true;
      await flushPromises();
      expect(leaks(w.element, ['768123', '9217477'])).toEqual([]);
      hidden.value = false;
      await flushPromises();
      await amount().setValue('12,345');
      expect(row().text()).not.toContain('в месяц');
      await amount().setValue('172,43');
      const period = sheet().get('[data-testid=expense-period] select');
      await period.setValue('monthly');
      expect(row().text()).not.toMatch(/за год|в месяц/);
      await period.setValue('yearly');
      expect(row().text()).toMatch(/14,37.*в месяц/);
      await save();
      await flushPromises();
      expect(writes).toMatchObject([{ amount: '172.43', period: 'yearly' }]);
    } finally {
      hidden.value = false;
      w.unmount();
    }
  });

  it.each(['America/Los_Angeles', 'Asia/Tokyo'])(
    'names and saves the selected billing month in %s',
    async (zone) => {
      vi.stubEnv('TZ', zone);
      const posts: unknown[] = [];
      const { w } = await mountForm('/plan/expenses/new', async (path, init) => {
        if (init?.method === 'POST') {
          posts.push(JSON.parse(String(init.body)));
          return json(dto, 201);
        }
        return base(path) ?? json([]);
      });
      try {
        expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone);
        await field('expense-name').setValue('Annual');
        await amount().setValue('30');
        await field('expense-category').setValue('Housing');
        await sheet().get('[data-testid="expense-period"] select').setValue('yearly');
        const month = sheet().get('[data-testid="expense-billing-month"] select');
        expect(month.get('option[value="1"]').text()).toBe('январь');
        expect(month.get('option[value="12"]').text()).toBe('декабрь');
        await month.setValue('1');
        await save();
        await flushPromises();
        expect(posts[0]).toMatchObject({ period: 'yearly', billingMonth: 1 });
      } finally {
        w.unmount();
        vi.unstubAllEnvs();
      }
    },
  );

  it('opens a new expense in the currency the screens already report in', async () => {
    const fetch = vi.fn(async (path: string) => {
      if (path === '/me')
        return json({
          id: '11111111-1111-4111-8111-111111111111',
          displayName: null,
          locale: 'ru',
          defaultCurrency: 'RUB',
          reportingCurrencies: ['RUB', 'EUR'],
          onboardingCompletedAt: null,
          avatarEmoji: null,
          avatarColor: null,
        });
      if (path === '/me/currencies')
        return json(
          ['EUR', 'RUB'].map((code) => ({
            code,
            kind: 'fiat',
            scale: 2,
            symbol: null,
            nameRu: null,
            nameEn: null,
            icon: null,
            rateSource: 'open-er-api',
          })),
        );
      return base(path) ?? json([]);
    });
    const { w } = await mountForm('/plan/expenses/new', fetch);
    expect(
      sheet().get('[data-testid="expense-currency"] [data-testid="currency-value"]').text(),
    ).toBe('RUB');

    /*
     * And it is the same picker as everywhere else: a list searched by name,
     * not three letters in a native select.
     */
    await pickCurrency(sheet().get('[data-testid="expense-currency"]').element, 'EUR');
    expect(
      sheet().get('[data-testid="expense-currency"] [data-testid="currency-value"]').text(),
    ).toBe('EUR');
    w.unmount();
  });

  it.each([
    ['Остальное', ['Обязательные', 'Остальное', 'Подписки'], { categoryName: 'Обязательные' }],
    ['Прочее', ['Обязательные', 'Прочее', 'Подписки'], { categoryName: 'Обязательные' }],
    ['оБЯЗАТЕЛЬНЫЕ', ['оБЯЗАТЕЛЬНЫЕ', 'Подписки', 'Прочее'], { categoryId: CAT }],
    ['пОдПиСкИ', ['Обязательные', 'пОдПиСкИ', 'Прочее'], { categoryName: 'Обязательные' }],
  ] as const)(
    'offers presets next to %s once and only creates on save',
    async (name, choices, category) => {
      const posts: unknown[] = [];
      const { w } = await mountForm('/plan/expenses/new', async (path, init) => {
        if (init?.method === 'POST') {
          posts.push(JSON.parse(String(init.body)));
          return json(dto, 201);
        }
        if (path === '/expense-categories')
          return json([{ id: CAT, name, icon: null, sortOrder: 0 }]);
        return base(path) ?? json([]);
      });
      try {
        const fieldList = field('expense-category').attributes('list');
        expect(
          w.findAll('datalist[id="' + fieldList + '"] option').map((o) => o.attributes('value')),
        ).toEqual(choices);
        expect(w.find('[data-testid="expense-essential"]').exists()).toBe(false);
        await field('expense-name').setValue('Rent');
        await amount().setValue('55');
        if ('categoryName' in category) {
          const preset = w.findAll('button').find((b) => b.text() === 'Обязательные');
          expect(preset).toBeDefined();
          await preset!.trigger('click');
          expect((field('expense-category').element as HTMLInputElement).value).toBe(
            'Обязательные',
          );
        } else await field('expense-category').setValue(choices[0]);
        expect(posts).toHaveLength(0);
        await save();
        await flushPromises();
        expect(posts).toHaveLength(1);
        expect(posts[0]).toMatchObject({ ...category, isEssential: false });
      } finally {
        w.unmount();
      }
    },
  );

  it.each([
    ['ru', ['eSsEntials', 'Subscriptions', 'Other']],
    ['en', ['Обязательные', 'пОдПиСкИ', 'Прочее']],
    ['en', ['Обязательные', 'Подписки', 'Остальное']],
  ] as const)(
    'keeps the existing names as shortcuts across languages in %s',
    async (locale, names) => {
      const ids = [CAT, ID, '33333333-3333-4333-8333-333333333333'];
      const posted = vi.fn();
      const { w } = await mountForm(
        '/plan/expenses/new',
        async (path, init) => {
          if (init?.method === 'POST') {
            posted(JSON.parse(String(init.body)));
            return json(dto, 201);
          }
          if (path === '/expense-categories')
            return json(names.map((name, i) => ({ id: ids[i], name, icon: null, sortOrder: i })));
          return base(path) ?? json([]);
        },
        locale,
      );
      try {
        expect(w.findAll('datalist option').map((o) => o.attributes('value'))).toEqual(names);
        for (const name of names.slice(0, 2)) {
          const button = w.findAll('button').find((b) => b.text() === name);
          expect(button).toBeDefined();
          await button!.trigger('click');
          expect((field('expense-category').element as HTMLInputElement).value).toBe(name);
        }
        await field('expense-name').setValue('Rent');
        await amount().setValue('55');
        await save();
        await flushPromises();
        expect(posted).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ categoryId: ID }));
      } finally {
        w.unmount();
      }
    },
  );

  it('sends categoryName for a category typed in, and categoryId for a known one', async () => {
    const posts: unknown[] = [];
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      const b = base(path);
      if (b) return b;
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return json(dto, 201);
      }
      return json([]);
    });
    const { w, router } = await mountForm('/plan/expenses/new', fetch);
    await field('expense-name').setValue('Gym');
    await amount().setValue('30');
    await field('expense-category').setValue('Health');
    await save();
    await flushPromises();
    expect(posts[0]).toMatchObject({ name: 'Gym', amount: '30', categoryName: 'Health' });
    expect(posts[0]).not.toHaveProperty('categoryId');
    expect(router.currentRoute.value.fullPath).toBe('/plan?tab=expenses');
    w.unmount();

    await router.push('/plan/expenses/new');
    const second = await mountForm('/plan/expenses/new', fetch);
    await field('expense-name').setValue('Rent');
    await amount().setValue('1400');
    await field('expense-category').setValue('housing');
    await save();
    await flushPromises();
    expect(posts[1]).toMatchObject({ categoryId: CAT });
    expect(posts[1]).not.toHaveProperty('categoryName');
    second.w.unmount();
  });

  /*
   * A disabled button says «no» without saying why. The form takes the press
   * and answers on the field that is wrong, which is also what a screen reader
   * is given.
   */
  it('answers a missing amount on the field instead of sending anything', async () => {
    const posts: unknown[] = [];
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      const b = base(path);
      if (b) return b;
      if (init?.method === 'POST') posts.push(JSON.parse(String(init.body)));
      return json([]);
    });
    const { w } = await mountForm('/plan/expenses/new', fetch);
    await field('expense-name').setValue('Gym');
    await field('expense-category').setValue('Health');
    await save();
    await flushPromises();
    expect(posts).toHaveLength(0);
    expect(amount().attributes('aria-invalid')).toBe('true');
    expect(sheet().get('[data-testid="expense-amount"]').text()).toContain('сумму');
    expect(document.activeElement).toBe(amount().element);

    await amount().setValue('30');
    await save();
    await flushPromises();
    expect(posts).toHaveLength(1);
    w.unmount();
  });

  it('names the field that was left empty, and announces it', async () => {
    const fetch = vi.fn(async (path: string) => base(path) ?? json([]));
    const { w } = await mountForm('/plan/expenses/new', fetch);
    await amount().setValue('30');
    await save();
    await flushPromises();
    const name = field('expense-name');
    expect(name.attributes('aria-invalid')).toBe('true');
    const errorId = name.attributes('aria-describedby')!;
    expect(document.getElementById(errorId)?.textContent).toContain('название');
    w.unmount();
  });

  it('says so when the expense being edited is not there', async () => {
    const fetch = vi.fn(async (path: string) => base(path) ?? json([]));
    const { w } = await mountForm(
      '/plan/expenses/99999999-9999-4999-8999-999999999999/edit',
      fetch,
    );
    expect(sheet().find('[data-testid="expense-form"]').exists()).toBe(false);
    expect(w.get('[data-testid="expense-back"]').text()).toContain('Расходы');
    w.unmount();
  });

  it('renames an expense without resending the stored fraction', async () => {
    const patches: unknown[] = [];
    const stored = { ...dto, isEssential: true, amount: '12.3456' };
    const { w } = await mountForm(`/plan/expenses/${ID}/edit`, async (path, init) => {
      if (init?.method === 'PATCH') {
        patches.push(JSON.parse(String(init.body)));
        return json(stored);
      }
      return base(path) ?? json([stored]);
    });
    try {
      expect(w.text()).not.toContain('Обязательный расход');
      await field('expense-name').setValue('Updated');
      await save();
      await flushPromises();
      expect(patches[0]).toEqual({ name: 'Updated' });
      expect(patches[0]).not.toHaveProperty('amount');
    } finally {
      w.unmount();
    }
  });

  it('ends an expense today with a PATCH of activeTo', async () => {
    const patches: unknown[] = [];
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      const b = base(path);
      if (b) return b;
      if (init?.method === 'PATCH') {
        patches.push(JSON.parse(String(init.body)));
        return json(dto);
      }
      return json([dto]);
    });
    const { w } = await mountForm(`/plan/expenses/${ID}/edit`, fetch);
    expect((field('expense-name').element as HTMLInputElement).value).toBe('Rent');
    await sheet().get('[data-testid="expense-end"]').trigger('click');
    await flushPromises();
    expect(patches[0]).toEqual({ activeTo: new Date().toISOString().slice(0, 10) });
    w.unmount();
  });

  it('keeps the expense and what was typed when the deletion is cancelled', async () => {
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      const b = base(path);
      if (b) return b;
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      return json([dto]);
    });
    const { w, router } = await mountForm(`/plan/expenses/${ID}/edit`, fetch);
    const question = () => sheet().find('[data-slot="alert-dialog-content"]');
    await field('expense-name').setValue('Flat');

    await sheet().get('[data-testid="expense-delete"]').trigger('click');
    await flushPromises();
    // The cancel is only proof of anything if the question was actually asked.
    expect(question().exists()).toBe(true);
    const cancel = question()
      .findAll('button')
      .find((b) => b.text() === ru.expenses.form.cancel)!;
    await cancel.trigger('click');
    await flushPromises();

    expect(question().exists()).toBe(false);
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
    expect((field('expense-name').element as HTMLInputElement).value).toBe('Flat');
    expect(router.currentRoute.value.path).toBe(`/plan/expenses/${ID}/edit`);
    w.unmount();
  });
});
