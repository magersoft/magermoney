import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import IncomeSourceFormPage from '../src/modules/income/ui/IncomeSourceFormPage.vue';
import { sourceDto } from './fixtures/income.js';
import { apiOf, json, mountAt } from './fixtures/income-mount.js';
import { pickCurrency } from './fixtures/currency-picker.js';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

/** The currency list is portalled, so the form is read from the body too. */
const sheet = () => new DOMWrapper(document.body);
const field = (testid: string) => sheet().get(`[data-testid="${testid}"] input`);
const amount = () => field('source-gross');
const save = () => sheet().get('[data-testid="source-form"]').trigger('submit');

describe('IncomeSourceFormPage', () => {
  // The display currency is one instance for the whole app; each mount gets its own.
  beforeEach(() => resetDisplayCurrency());

  it('opens a new source in the currency the screens already report in', async () => {
    const { wrapper } = await mountAt(
      IncomeSourceFormPage,
      '/plan/income/new',
      apiOf((p) =>
        p === '/me'
          ? json({
              id: '11111111-1111-4111-8111-111111111111',
              displayName: null,
              locale: 'ru',
              defaultCurrency: 'RUB',
              reportingCurrencies: ['RUB', 'USD'],
              onboardingCompletedAt: null,
              avatarEmoji: null,
              avatarColor: null,
            })
          : undefined,
      ),
    );
    await flushPromises();
    expect(
      sheet().get('[data-testid="source-currency"] [data-testid="currency-value"]').text(),
    ).toBe('RUB');

    /* Searched by name, like every other currency field in the app. */
    await pickCurrency(sheet().get('[data-testid="source-currency"]').element, 'USD');
    expect(
      sheet().get('[data-testid="source-currency"] [data-testid="currency-value"]').text(),
    ).toBe('USD');
    wrapper.unmount();
  });

  it('posts rates as fractions and pay days sorted, previews the net, and opens the new source', async () => {
    let body: Record<string, unknown> | undefined;
    const { wrapper, router } = await mountAt(
      IncomeSourceFormPage,
      '/plan/income/new',
      apiOf((_p, init) => {
        if (init?.method !== 'POST') return undefined;
        body = JSON.parse(init.body as string) as Record<string, unknown>;
        return json(sourceDto, 201);
      }),
    );
    await flushPromises();
    await field('source-name').setValue('Salary');
    await amount().setValue('1000');
    await sheet().get('[data-testid="source-tax"] input').setValue('15');
    await sheet().get('[data-testid="source-commission"] input').setValue('10');
    await sheet().get('[data-testid="day-25"]').trigger('click');
    await sheet().get('[data-testid="day-10"]').trigger('click');
    // 1000 × 0.85 × 0.9
    expect(sheet().get('[data-testid="source-net"]').text().replace(/\s/g, ' ')).toContain(
      '€ 765,00',
    );
    await save();
    await flushPromises();
    expect(body).toMatchObject({
      name: 'Salary',
      grossAmount: '1000',
      /* Nobody picked one, so the profile's. */
      currency: 'EUR',
      taxRate: '0.15',
      commissionRate: '0.1',
      payDays: [10, 25],
      isPrimary: false,
      activeTo: null,
      defaultAccountId: null,
    });
    expect(body?.activeFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(router.currentRoute.value.path).toBe(`/plan/income/${sourceDto.id}`);
    wrapper.unmount();
  });

  it('renames a legacy source when its own currency arrives after the default', async () => {
    const pending = Promise.withResolvers<Response>();
    const stored = { ...sourceDto, grossAmount: '12.3456' };
    const patches: unknown[] = [];
    const api = apiOf((path, init) => {
      if (init?.method === 'PATCH') {
        patches.push(JSON.parse(String(init.body)));
        return json(stored);
      }
      return undefined;
    });
    const { wrapper } = await mountAt(
      IncomeSourceFormPage,
      `/plan/income/${stored.id}/edit`,
      (path, init) => (path === '/income-sources' ? pending.promise : api(path, init)),
    );
    try {
      await flushPromises();
      /* Nothing to write in before the source is here: a late one would overwrite it. */
      expect(sheet().find('[data-testid="source-form"]').exists()).toBe(false);
      pending.resolve(json([stored]));
      await flushPromises();
      expect(sheet().get('[data-testid="currency-value"]').text()).toBe('USD');
      expect(amount().attributes('aria-invalid')).not.toBe('true');
      await field('source-name').setValue('Updated');
      await save();
      await flushPromises();
      expect(patches[0]).toEqual({ name: 'Updated' });
    } finally {
      wrapper.unmount();
    }
  });

  it.each([false, true])('does not warn when the server confirms separate=%s', async (separate) => {
    toast.mockClear();
    let body: unknown;
    const { wrapper, router } = await mountAt(
      IncomeSourceFormPage,
      '/plan/income/new',
      apiOf((_path, init) => {
        if (init?.method !== 'POST') return undefined;
        body = JSON.parse(String(init.body));
        return json({ ...sourceDto, separate, isPrimary: false }, 201);
      }),
    );
    try {
      await flushPromises();
      await field('source-name').setValue('Salary');
      if (separate) {
        await sheet().get('[data-testid="source-separate"] [role=switch]').trigger('click');
      }
      await save();
      await flushPromises();
      expect(body).toMatchObject({ separate });
      expect(router.currentRoute.value.path).toBe('/plan/income/' + sourceDto.id);
      expect(toast).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it.each(['POST', 'PATCH'])(
    'warns when an older server drops separate income on %s',
    async (method) => {
      toast.mockClear();
      const { wrapper, router } = await mountAt(
        IncomeSourceFormPage,
        method === 'POST' ? '/plan/income/new' : '/plan/income/' + sourceDto.id + '/edit',
        apiOf((path, init) => {
          if (init?.method === method) return json(sourceDto, method === 'POST' ? 201 : 200);
          return path === '/income-sources' ? json([sourceDto]) : undefined;
        }),
      );
      try {
        await flushPromises();
        if (method === 'POST') await field('source-name').setValue('Salary');
        await sheet().get('[data-testid="source-separate"] [role=switch]').trigger('click');
        await save();
        await flushPromises();
        expect(router.currentRoute.value.path).toBe('/plan/income/' + sourceDto.id);
        expect(toast).toHaveBeenCalledWith(expect.stringContaining('входит в план'));
      } finally {
        wrapper.unmount();
      }
    },
  );

  it('switching a primary source to separate removes its account and preserves its unused schedule', async () => {
    let body: unknown;
    const { wrapper } = await mountAt(
      IncomeSourceFormPage,
      '/plan/income/' + sourceDto.id + '/edit',
      apiOf((path, init) => {
        if (init?.method === 'PATCH') {
          body = JSON.parse(String(init.body));
          return json({ ...sourceDto, separate: true, isPrimary: false });
        }
        return path === '/income-sources'
          ? json([{ ...sourceDto, defaultAccountId: '33333333-3333-4333-8333-333333333333' }])
          : undefined;
      }),
    );
    try {
      await flushPromises();
      await sheet().get('[data-testid="source-separate"] [role=switch]').trigger('click');
      expect(sheet().find('[data-testid="source-account"]').exists()).toBe(false);
      expect(sheet().find('[data-testid="source-primary"]').exists()).toBe(false);
      expect(sheet().find('[data-testid="day-10"]').exists()).toBe(false);
      await save();
      await flushPromises();
      expect(body).toEqual({ separate: true, isPrimary: false, defaultAccountId: null });
    } finally {
      wrapper.unmount();
    }
  });

  it('fills the form from the source being edited and patches it', async () => {
    let method = '';
    let body: unknown;
    const { wrapper } = await mountAt(
      IncomeSourceFormPage,
      `/plan/income/${sourceDto.id}/edit`,
      apiOf((p, init) => {
        if (init?.method === 'PATCH') {
          body = JSON.parse(String(init.body));
          method = `PATCH ${p}`;
          return json(sourceDto);
        }
        return p === '/income-sources'
          ? json([{ ...sourceDto, grossAmount: '12.3456' }])
          : undefined;
      }),
    );
    await flushPromises();
    expect((field('source-name').element as HTMLInputElement).value).toBe('Salary');
    expect(sheet().get('[data-testid="day-10"]').attributes('aria-pressed')).toBe('true');
    await field('source-name').setValue('Updated');
    await save();
    await flushPromises();
    expect(method).toBe(`PATCH /income-sources/${sourceDto.id}`);
    expect(body).toMatchObject({ name: 'Updated' });
    expect(body).not.toHaveProperty('grossAmount');
    wrapper.unmount();
  });
});
