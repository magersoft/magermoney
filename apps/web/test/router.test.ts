import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { pageReloader } from '../src/shared/layout/reload.js';
import { installChunkReload, router, routes } from '../src/app/router.js';

describe('where a screen opens', () => {
  const at = (path: string) => router.resolve(path) as never;
  const go = (to: string, from: string, saved: { left: number; top: number } | null = null) =>
    router.options.scrollBehavior!(at(to), at(from), saved);

  it('is its top, or where it was left', () => {
    expect(go('/goals?tab=results', '/')).toEqual({ top: 0 });
    expect(go('/', '/goals', { left: 0, top: 640 })).toEqual({ left: 0, top: 640 });
    expect(go('/goals?tab=assets', '/goals')).toBe(false);
  });

  it('is the part the link is about, which has brought itself into view', () => {
    expect(go('/goals?tab=results#years', '/')).toEqual({ top: 0 });
    const part = document.body.appendChild(document.createElement('section'));
    part.id = 'years';
    expect(go('/goals?tab=results#years', '/')).toBe(false);
    part.remove();
  });
});

const byName = (name: string) => routes.find((r) => r.name === name);

describe('routes', () => {
  it('puts the dashboard at home and the accounts on their own tab', () => {
    expect(byName('home')?.path).toBe('/');
    expect(byName('accounts')?.path).toBe('/accounts');
  });
  it('keeps the phase 2 screens where links and bookmarks expect them', () => {
    expect(byName('account-new')?.path).toBe('/accounts/new');
    expect(byName('account')?.path).toBe('/accounts/:id');
    expect(byName('account-edit')?.path).toBe('/accounts/:id/edit');
    expect(byName('transfers')?.path).toBe('/transfers');
  });
  it('moves rates under settings and forwards the old address', () => {
    expect(byName('rates')?.path).toBe('/settings/rates');
    expect(routes.find((r) => r.path === '/rates')?.redirect).toBe('/settings/rates');
  });
  it('declares the plan screens', () => {
    expect(byName('plan')?.path).toBe('/plan');
    expect(byName('income-source-new')?.path).toBe('/plan/income/new');
    expect(byName('income-source')?.path).toBe('/plan/income/:id');
    expect(byName('income-source-edit')?.path).toBe('/plan/income/:id/edit');
    expect(byName('expense-new')?.path).toBe('/plan/expenses/new');
    expect(byName('expense-edit')?.path).toBe('/plan/expenses/:id/edit');
    expect(byName('budget-new')?.path).toBe('/plan/budgets/new');
    expect(byName('budget-edit')?.path).toBe('/plan/budgets/:id/edit');
  });
  it('declares the month close and the month screens', () => {
    expect(byName('close-month')?.path).toBe('/close');
    expect(byName('month-result')?.path).toBe('/results/:month');
  });
  it('declares static segments before the :id that would swallow them', () => {
    const index = (name: string) => routes.findIndex((r) => r.name === name);
    expect(index('account-new')).toBeLessThan(index('account'));
    expect(index('income-source-new')).toBeLessThan(index('income-source'));
  });
  it('names every screen for its tab, in both languages', () => {
    const { te, t } = createI18n({ legacy: false, locale: 'ru', messages: { ru, en } }).global;
    const router = createRouter({ history: createMemoryHistory(), routes });
    const unnamed = router
      .getRoutes()
      .filter((r) => r.components && Object.values(r.components).some(Boolean))
      .filter((r) => {
        const key = r.meta?.title;
        if (typeof key !== 'string' || !te(key, 'ru') || !te(key, 'en')) return true;
        // A route title is rendered without interpolation values.
        for (const locale of ['ru', 'en'] as const) t(key, {}, { locale });
        return false;
      })
      .map((r) => r.name);

    expect(unnamed).toEqual([]);
  });
  /* `routeForm`: a form kept between two addresses holds what was typed at the first of them. */
  it('opens every form anew at its address', async () => {
    // The first run holds the same forms inside its own screen (`first-run-forms.test.ts`).
    const forms = routes.filter(
      (r) => /\/(new|edit)$/.test(r.path) && !r.path.startsWith('/start/'),
    );
    expect(forms).toHaveLength(13);
    for (const { path, component } of forms) {
      const screen = (await (component as () => Promise<{ name?: string }>)()) as { name?: string };
      expect([path, screen.name]).toEqual([path, 'RouteForm']);
    }
    // Reads every module there is, and the first run of them takes seconds on a busy machine.
  }, 30_000);
  it('leaves only sign-in and the auth callback public', () => {
    expect(routes.filter((r) => r.meta?.public).map((r) => r.name)).toEqual([
      'sign-in',
      'auth-callback',
    ]);
  });
});

describe('a chunk that never arrives', () => {
  /** A router whose only screen is the file a deploy took away. */
  const gone = () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<i/>' } },
        {
          path: '/plan',
          component: () => Promise.reject(new Error('Failed to fetch dynamically imported module')),
        },
      ],
    });
    installChunkReload(router);
    return router;
  };

  beforeEach(() => sessionStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('spends one full page load on the new index.html, and only one', async () => {
    const assign = vi.spyOn(pageReloader, 'assign').mockImplementation(() => undefined);
    const router = gone();

    await router.push('/plan').catch(() => undefined);
    await router.push('/plan').catch(() => undefined);

    // The second failure is left to surface, so RouteError renders instead of
    // the page reloading forever against an asset that is simply gone.
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith('/plan');
  });

  it('forgets the attempt once a navigation succeeds, so a later deploy gets its reload', async () => {
    const assign = vi.spyOn(pageReloader, 'assign').mockImplementation(() => undefined);
    const router = gone();

    await router.push('/plan').catch(() => undefined);
    await router.push('/');
    await router.push('/plan').catch(() => undefined);

    expect(assign).toHaveBeenCalledTimes(2);
  });

  it('lets the page be left while its chunk is still loading', async () => {
    const assign = vi.spyOn(pageReloader, 'assign').mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      const router = gone();

      // Safari cancels the import as the page goes, and says the file failed.
      window.dispatchEvent(new Event('beforeunload'));
      await router.push('/plan').catch(() => undefined);
      expect(assign).not.toHaveBeenCalled();

      // Still here, so nobody left: a chunk that is gone gets its reload again.
      vi.advanceTimersByTime(1_000);
      await router.push('/plan').catch(() => undefined);
      expect(assign).toHaveBeenCalledWith('/plan');
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves every other navigation failure alone', async () => {
    const assign = vi.spyOn(pageReloader, 'assign').mockImplementation(() => undefined);
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: () => Promise.reject(new Error('boom')) }],
    });
    installChunkReload(router);

    await router.push('/').catch(() => undefined);

    expect(assign).not.toHaveBeenCalled();
  });
});
