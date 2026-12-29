import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import QuickActions from '../src/app/QuickActions.vue';
import { pageReloader } from '../src/shared/layout/reload.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';

/**
 * The inflow form is a lazy segment here; a deploy can take its chunk
 * away mid-session. Every read of `InflowSheet` stands for one fetch of the
 * chunk: `chunk.fail` says whether it fails the way a browser fails it, and
 * `chunk.loads` counts the fetches, so a test can tell a retry from a cached
 * failure. (A factory that throws would not do: vitest wraps the error in its
 * own, which no longer reads as a missing chunk.) The form that arrives is a
 * stand-in — what it does is InflowSheet.test's business, not this file's.
 */
const chunk = vi.hoisted(() => ({
  fail: true,
  loads: 0,
  /** Set, the fetch hangs until the test calls it. */
  hold: undefined as ((arrive: () => void) => void) | undefined,
}));
vi.mock('@/modules/income', async () => {
  const { defineComponent, h } = await import('vue');
  const InflowSheet = defineComponent({
    props: { open: Boolean },
    setup: (props) => () => (props.open ? h('div', { 'data-testid': 'inflow-form' }) : null),
  });
  return {
    get InflowSheet() {
      chunk.loads += 1;
      if (chunk.fail) throw new TypeError('Failed to fetch dynamically imported module');
      // A promise returned here is what the loader's `.then` waits on: a slow network.
      if (chunk.hold) return new Promise((resolve) => chunk.hold?.(() => resolve(InflowSheet)));
      return InflowSheet;
    },
  };
});

beforeEach(() => {
  chunk.fail = true;
  chunk.loads = 0;
  chunk.hold = undefined;
});
afterEach(() => vi.restoreAllMocks());

const body = () => new DOMWrapper(document.body);

describe('QuickActions', () => {
  /**
   * The "+" used to open a menu, which put a tap in front of every operation.
   * It now opens the sheet itself, with the kind of operation as a segment in
   * it — one tap from anywhere to writing a balance down, which is what the app
   * is opened for (Q-1).
   */
  it('opens the operation sheet itself, on the balance the segment offers first', async () => {
    const { wrapper } = await mountAt(
      QuickActions,
      '/plan',
      apiOf(() => undefined),
      { props: { open: true } },
    );
    await flushPromises();
    expect(body().find('[data-slot="quick-action-sheet"]').exists()).toBe(true);
    expect(body().find('[data-testid="balance-form"]').exists()).toBe(true);
    const segment = body().get('[data-slot="kind-picker"]');
    expect(segment.findAll('[role="radio"]').map((r) => r.attributes('data-value'))).toEqual([
      'balance',
      'transfer',
      'inflow',
      'expense',
    ]);
    wrapper.unmount();
  });

  it('switches the whole form when another kind of operation is picked', async () => {
    const { wrapper } = await mountAt(
      QuickActions,
      '/plan',
      apiOf(() => undefined),
      { props: { open: true } },
    );
    await flushPromises();
    await body().get('[data-testid="segment-transfer"]').trigger('click');
    await flushPromises();
    expect(body().find('[data-testid="transfer-form"]').exists()).toBe(true);
    expect(body().find('[data-testid="balance-form"]').exists()).toBe(false);
    wrapper.unmount();
  });

  /* A regular expense left open must not be what the next dinner is typed into (Q-2). */
  it('is on the balance again the next time it opens, whatever was written last', async () => {
    const { wrapper } = await mountAt(
      QuickActions,
      '/plan',
      apiOf(() => undefined),
      { props: { open: true } },
    );
    await flushPromises();
    await body().get('[data-testid="segment-expense"]').trigger('click');
    await flushPromises();
    expect(body().find('[data-testid="expense-form"]').exists()).toBe(true);
    await wrapper.setProps({ open: false });
    await flushPromises();
    await wrapper.setProps({ open: true });
    await flushPromises();
    expect(body().find('[data-testid="balance-form"]').exists()).toBe(true);
    wrapper.unmount();
  });

  /**
   * The sheet writes one operation. A new income source has its own home, on
   * Plan → Income, so nothing below the form competes with the button it
   * exists for.
   */
  it('offers nothing below the form in any segment', async () => {
    const { wrapper } = await mountAt(
      QuickActions,
      '/',
      apiOf((p) =>
        p === '/accounts' ? json([acc('33333333-3333-4333-8333-333333333333', 'USD')]) : undefined,
      ),
      { props: { open: true } },
    );
    await flushPromises();
    for (const kind of ['transfer', 'balance', 'expense']) {
      await body().get(`[data-testid="segment-${kind}"]`).trigger('click');
      await flushPromises();
      expect(body().find('[data-slot="quick-action-secondary"]').exists()).toBe(false);
      expect(body().find('[data-testid="quick-income-source"]').exists()).toBe(false);
      expect(body().find('[data-testid="quick-record"]').exists()).toBe(false);
    }
    wrapper.unmount();
  });

  /** The floating button is the wide window's trigger only, and it keeps its two screens. */
  it('shows the floating button on the screens about money on hand, and nowhere else', async () => {
    const fetch = apiOf((p) =>
      p === '/accounts' ? json([acc('33333333-3333-4333-8333-333333333333', 'USD')]) : undefined,
    );
    const plan = await mountAt(QuickActions, '/plan', fetch);
    await flushPromises();
    expect(plan.wrapper.find('[data-testid="fab"]').exists()).toBe(false);
    plan.wrapper.unmount();

    const home = await mountAt(QuickActions, '/', fetch);
    await flushPromises();
    await home.wrapper.get('[data-testid="fab"]').trigger('click');
    await flushPromises();
    expect(body().find('[data-slot="quick-action-sheet"]').exists()).toBe(true);
    home.wrapper.unmount();
  });

  /* The list and an account are one screen: choosing an account takes nothing off it. */
  it.each([
    ['/accounts', true],
    ['/accounts/33333333-3333-4333-8333-333333333333', true],
    ['/accounts/33333333-3333-4333-8333-333333333333/edit', false],
    ['/accounts/new', false],
  ])('keeps the floating button while an account is chosen: %s, %s', async (at, there) => {
    const { wrapper } = await mountAt(
      QuickActions,
      at,
      apiOf(() => undefined),
    );
    await flushPromises();
    expect(wrapper.find('[data-testid="fab"]').exists()).toBe(there);
    wrapper.unmount();
  });

  describe('when the inflow form chunk is gone', () => {
    /** The sheet is a v-model, so the test plays the parent that holds it. */
    async function openOnInflow() {
      // Nothing here may warn: a failed chunk is a state the sheet draws, not an error it throws.
      const warn = vi.spyOn(console, 'warn');
      const mounted = await mountAt(
        QuickActions,
        '/',
        apiOf(() => undefined),
        {
          props: {
            open: true,
            'onUpdate:open': (open: boolean) => void mounted.wrapper.setProps({ open }),
          },
        },
      );
      await flushPromises();
      await body().get('[data-testid="segment-inflow"]').trigger('click');
      await flushPromises();
      return { wrapper: mounted.wrapper as VueWrapper, warn };
    }

    it('asks before losing a typed balance and returns to the intact field', async () => {
      const reload = vi.spyOn(pageReloader, 'reload').mockResolvedValue(true);
      const { wrapper } = await mountAt(
        QuickActions,
        '/',
        apiOf((path) =>
          path === '/accounts'
            ? json([
                acc('33333333-3333-4333-8333-333333333333', 'USD'),
                acc('44444444-4444-4444-8444-444444444444', 'EUR'),
              ])
            : undefined,
        ),
        { props: { open: true } },
      );
      const field = () => body().get<HTMLInputElement>('[data-slot="quick-action-amount"] input');
      try {
        await flushPromises();
        await body().get('[role="option"]').trigger('click');
        await field().setValue('55');
        await body().get('[data-testid="segment-transfer"]').trigger('click');
        await flushPromises();
        await body().get('[data-testid="segment-inflow"]').trigger('click');
        await flushPromises();
        await body().get('[data-testid="route-reload"]').trigger('click');
        expect(reload).not.toHaveBeenCalled();
        expect(body().text()).toContain('пропадут');
        await body().get('[data-testid="return-to-draft"]').trigger('click');
        await flushPromises();
        expect(field().element.value).toBe('55');
        await body().get('[data-testid="segment-inflow"]').trigger('click');
        await flushPromises();
        await body().get('[data-testid="route-reload"]').trigger('click');
        await body().get('[data-testid="confirm-reload"]').trigger('click');
        expect(reload).toHaveBeenCalledTimes(1);
      } finally {
        wrapper.unmount();
      }
    });

    /**
     * It used to draw the reload block at the foot of the page, where the "+"
     * lives, and nothing could take it away: no sheet to close, and the
     * segment that leads back to an expense was inside the form that never came.
     */
    it('says so in a sheet, not at the foot of the page', async () => {
      const { wrapper, warn } = await openOnInflow();
      const sheet = body().get('[data-testid="sheet-fallback"]');
      expect(sheet.attributes('role')).toBe('dialog');
      expect(sheet.get('[role="alert"]').text()).toContain('Форма не загрузилась');
      expect(sheet.find('[data-testid="route-reload"]').text()).toBe('Обновить страницу');
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect(warn).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('closes like any sheet, and lets go of the open state', async () => {
      const { wrapper } = await openOnInflow();
      await body().get('[data-testid="sheet-fallback-close"]').trigger('click');
      await flushPromises();
      expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false]);
      expect(body().find('[data-testid="sheet-fallback"]').exists()).toBe(false);
      expect(body().find('[role="alert"]').exists()).toBe(false);
      wrapper.unmount();
    });

    it('closes on Escape too', async () => {
      const { wrapper } = await openOnInflow();
      await body().get('[data-testid="sheet-fallback"]').trigger('keydown', { key: 'Escape' });
      await flushPromises();
      expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false]);
      expect(body().find('[data-testid="sheet-fallback"]').exists()).toBe(false);
      wrapper.unmount();
    });

    it('fetches the form again the next time the sheet opens', async () => {
      const { wrapper } = await openOnInflow();
      await body().get('[data-testid="sheet-fallback-close"]').trigger('click');
      await flushPromises();
      chunk.fail = false;
      await wrapper.setProps({ open: true });
      await flushPromises();
      await body().get('[data-testid="segment-inflow"]').trigger('click');
      await flushPromises();
      expect(chunk.loads).toBe(2);
      expect(body().find('[data-testid="inflow-form"]').exists()).toBe(true);
      expect(body().find('[data-testid="sheet-fallback"]').exists()).toBe(false);
      wrapper.unmount();
    });

    /** The segment stays: an expense can still be written down without a reload. */
    it('keeps the way to the other kinds of operation', async () => {
      const { wrapper } = await openOnInflow();
      await body()
        .get('[data-testid="sheet-fallback"] [data-testid="segment-expense"]')
        .trigger('click');
      await flushPromises();
      expect(body().find('[data-testid="expense-form"]').exists()).toBe(true);
      expect(body().find('[data-testid="sheet-fallback"]').exists()).toBe(false);
      wrapper.unmount();
    });

    /** The wait is the sheet's too: a slow chunk used to put a skeleton at the foot of the page. */
    it('draws a slow fetch inside the sheet, after a moment, and then the form', async () => {
      chunk.fail = false;
      let arrive: () => void = () => undefined;
      chunk.hold = (a) => (arrive = a);
      const { wrapper } = await openOnInflow();
      expect(body().find('[data-testid="sheet-fallback"]').exists()).toBe(false);
      await new Promise((r) => setTimeout(r, 250));
      await flushPromises();
      const sheet = body().get('[data-testid="sheet-fallback"]');
      expect(sheet.get('[role="status"]').text()).toBe('Загружаем форму');
      expect(wrapper.find('[role="status"]').exists()).toBe(false);
      arrive();
      await flushPromises();
      expect(body().find('[data-testid="inflow-form"]').exists()).toBe(true);
      expect(body().find('[data-testid="sheet-fallback"]').exists()).toBe(false);
      wrapper.unmount();
    });

    it('reloads the page from the sheet, which is what brings the new chunk', async () => {
      const reload = vi.spyOn(pageReloader, 'reload').mockResolvedValue(true);
      const { wrapper } = await openOnInflow();
      await body()
        .get('[data-testid="sheet-fallback"] [data-testid="route-reload"]')
        .trigger('click');
      expect(reload).toHaveBeenCalledTimes(1);
      wrapper.unmount();
    });
  });
});
