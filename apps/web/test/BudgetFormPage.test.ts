import { describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import ru from '../src/locales/ru.json';
import { apiOf, json, mountAt } from './fixtures/income-mount.js';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const ID = '11111111-1111-4111-8111-111111111111';
const dto = {
  id: ID,
  name: 'Groceries',
  icon: null,
  monthlyLimit: '1000',
  currency: 'EUR',
  activeFrom: '2026-01-01',
  activeTo: null,
};

describe('BudgetFormPage — the wizard', () => {
  const openWizard = (routes: Parameters<typeof apiOf>[0] = () => undefined) =>
    mountAt(BudgetFormPage, '/plan/budgets/new', apiOf(routes));
  const next = (w: { get: (s: string) => { trigger: (e: string) => Promise<void> } }) =>
    w.get('[data-testid="budget-next"]').trigger('click');

  it('walks the five steps and writes one budget per category picked', async () => {
    const posts: Record<string, unknown>[] = [];
    const { wrapper, router } = await openWizard((path, init) => {
      if (path !== '/budgets' || init?.method !== 'POST') return undefined;
      posts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return json(dto, 201);
    });
    await flushPromises();

    expect(wrapper.get('[data-testid="budget-step-of"]').text()).toContain('1');
    expect(wrapper.find('[data-testid="budget-step-period"]').exists()).toBe(true);
    await next(wrapper);
    await next(wrapper); // currency: the display currency is already in it

    await wrapper.get('[data-testid="budget-chip-groceries"]').trigger('click');
    await wrapper.get('[data-testid="budget-custom"] input').setValue('Няня');
    await wrapper.get('[data-testid="budget-custom-add"]').trigger('click');
    await next(wrapper);

    const groceries = wrapper.get('[data-testid="budget-limit-groceries"] input');
    await groceries.setValue('300');
    await wrapper.get('[data-testid="budget-limit-custom:няня"] input').setValue('120');
    await groceries.setValue('1,000');
    expect(wrapper.get('[data-testid="budget-next"]').attributes('disabled')).toBeDefined();
    await groceries.setValue('300');
    await next(wrapper);

    expect(wrapper.get('[data-testid="budget-summary"]').text()).toContain('Няня');
    await next(wrapper);
    await flushPromises();

    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject({ name: 'Продукты', icon: '🛒', monthlyLimit: '300' });
    expect(posts[1]).toMatchObject({ name: 'Няня', icon: null, monthlyLimit: '120' });
    expect(router.currentRoute.value.fullPath).toBe('/plan?tab=budgets');
    wrapper.unmount();
  });

  /* TASK-152. */
  async function toConfirm(wrapper: Awaited<ReturnType<typeof openWizard>>['wrapper']) {
    await flushPromises();
    await next(wrapper);
    await next(wrapper);
    await wrapper.get('[data-testid="budget-chip-groceries"]').trigger('click');
    await wrapper.get('[data-testid="budget-chip-dining"]').trigger('click');
    await next(wrapper);
    await wrapper.get('[data-testid="budget-limit-groceries"] input').setValue('300');
    await wrapper.get('[data-testid="budget-limit-dining"] input').setValue('80');
    await next(wrapper);
  }
  const posting = (answer: (n: number) => Response) => {
    const posts: { name: string; key: string | null }[] = [];
    const routes: Parameters<typeof apiOf>[0] = (path, init) => {
      if (path !== '/budgets' || init?.method !== 'POST') return undefined;
      const { name } = JSON.parse(String(init.body)) as { name: string };
      posts.push({ name, key: new Headers(init.headers).get('idempotency-key') });
      return answer(posts.length);
    };
    return { posts, routes };
  };

  it('writes each budget once however often its button is pressed', async () => {
    const { posts, routes } = posting(() => json(dto, 201));
    const { wrapper, router } = await openWizard(routes);
    await toConfirm(wrapper);
    let arrive = () => {};
    router.beforeEach(() => new Promise<boolean>((done) => (arrive = () => done(true))));
    const button = wrapper.get<HTMLButtonElement>('[data-testid="budget-next"]');
    for (let i = 0; i < 30; i++) {
      button.element.click();
      await new Promise((r) => setTimeout(r));
    }
    expect(posts.map((p) => p.name)).toEqual(['Продукты', 'Рестораны']);
    expect(button.element.disabled).toBe(true);
    arrive();
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/plan?tab=budgets');
    wrapper.unmount();
  });

  it('writes only what is left after some of the budgets were saved', async () => {
    const { posts, routes } = posting((n) =>
      n === 2 ? new Response('Gateway Timeout', { status: 504 }) : json(dto, 201),
    );
    const { wrapper, router } = await openWizard(routes);
    await toConfirm(wrapper);
    await next(wrapper);
    await flushPromises();
    const summary = wrapper.get('[data-testid="budget-summary"]').text();
    expect(summary).not.toContain('Продукты');
    expect(summary).toContain('Рестораны');
    expect(wrapper.get('[role="alert"]').text()).toContain(ru.offline.unanswered);
    expect(wrapper.get('[role="alert"]').text()).toContain(ru.budgets.form.partlySaved);

    await next(wrapper);
    await flushPromises();
    expect(posts.map((p) => p.name)).toEqual(['Продукты', 'Рестораны', 'Рестораны']);
    expect(posts[2]!.key).toBe(posts[1]!.key);
    expect(router.currentRoute.value.fullPath).toBe('/plan?tab=budgets');
    wrapper.unmount();
  });

  it('asks what to do about a budget already saved with other values', async () => {
    const saved = '99999999-9999-4999-8999-999999999999';
    const { posts, routes } = posting((n) => {
      if (n === 2) return new Response('Gateway Timeout', { status: 504 });
      return n > 2 && posts[n - 1]!.key === posts[1]!.key
        ? json({ code: 'idempotency_key_reused', message: '', saved: { id: saved } }, 422)
        : json(dto, 201);
    });
    const { wrapper, router } = await openWizard(routes);
    await toConfirm(wrapper);
    await next(wrapper);
    await flushPromises();
    await wrapper.get('[data-testid="budget-back"]').trigger('click');
    await wrapper.get('[data-testid="budget-limit-dining"] input').setValue('90');
    await next(wrapper);
    const page = new DOMWrapper(document.body);
    for (let i = 0; i < 2; i++) {
      await next(wrapper);
      await flushPromises();
      await page.get('[data-testid="saved-before-back"]').trigger('click');
      await flushPromises();
    }
    expect(new Set(posts.map((p) => p.key)).size).toBe(2);

    await next(wrapper);
    await flushPromises();
    await page.get('[data-testid="saved-before-open"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe(`/plan/budgets/${saved}/edit`);
    expect(posts).toHaveLength(5);
    wrapper.unmount();
  });

  /* Going back is what makes it a wizard rather than five screens in a row. */
  it('keeps what was entered when a step is walked back to', async () => {
    const { wrapper } = await openWizard();
    await flushPromises();
    await next(wrapper);
    await next(wrapper);
    await wrapper.get('[data-testid="budget-chip-dining"]').trigger('click');
    await next(wrapper);
    await wrapper.get('[data-testid="budget-limit-dining"] input').setValue('80');

    await wrapper.get('[data-testid="budget-back"]').trigger('click');
    expect(wrapper.get('[data-testid="budget-chip-dining"]').attributes('aria-pressed')).toBe(
      'true',
    );
    await next(wrapper);
    expect(
      (wrapper.get('[data-testid="budget-limit-dining"] input').element as HTMLInputElement).value,
    ).toContain('80');
    wrapper.unmount();
  });

  it('will not move on from a step that is not finished', async () => {
    const { wrapper } = await openWizard();
    await flushPromises();
    await next(wrapper);
    await next(wrapper);
    /* Nothing picked: the pill is held, and the step stays where it is. */
    expect(wrapper.get('[data-testid="budget-next"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="budget-chip-groceries"]').trigger('click');
    expect(wrapper.get('[data-testid="budget-next"]').attributes('disabled')).toBeUndefined();
    await next(wrapper);
    /* A category with no limit holds the step the same way. */
    expect(wrapper.get('[data-testid="budget-next"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('says which step this is, and draws how far along it is', async () => {
    const { wrapper } = await openWizard();
    await flushPromises();
    const live = wrapper.get('[data-testid="budget-step-of"]');
    expect(live.attributes('aria-live')).toBe('polite');
    const bar = wrapper.get('[data-testid="budget-progress"]');
    expect(bar.attributes('role')).toBe('progressbar');
    expect(bar.attributes('aria-valuenow')).toBe('20');
    await next(wrapper);
    expect(wrapper.get('[data-testid="budget-progress"]').attributes('aria-valuenow')).toBe('40');
    expect(wrapper.find('[data-testid="budget-step-currency"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('asks before leaving a wizard that is carrying something', async () => {
    const { wrapper, router } = await openWizard();
    await flushPromises();
    await next(wrapper);
    await next(wrapper);
    await wrapper.get('[data-testid="budget-chip-groceries"]').trigger('click');

    void router.push('/plan');
    await flushPromises();
    const body = new DOMWrapper(document.body);
    expect(body.find('[data-testid="form-leave"]').exists()).toBe(true);
    expect(router.currentRoute.value.path).toBe('/plan/budgets/new');
    await body.get('[data-testid="form-leave"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/plan');
    wrapper.unmount();
  });

  it('says that the budgets are on their way, and leaves the person where they went', async () => {
    let write!: (r: Response) => void;
    const { wrapper, router } = await mountAt(BudgetFormPage, '/plan/budgets/new', (path, init) =>
      init?.method === 'POST'
        ? new Promise((resolve) => (write = resolve))
        : apiOf(() => undefined)(path, init),
    );
    await flushPromises();
    await next(wrapper);
    await next(wrapper);
    await wrapper.get('[data-testid="budget-chip-groceries"]').trigger('click');
    await next(wrapper);
    await wrapper.get('[data-testid="budget-limit-groceries"] input').setValue('300');
    await next(wrapper);
    await next(wrapper);
    await flushPromises();

    void router.push('/settings');
    await flushPromises();
    expect(document.body.textContent).toContain(ru.form.leaveSendingBody);
    expect(document.body.textContent).not.toContain(ru.form.leaveBody);
    document.querySelector<HTMLElement>('[data-testid="form-leave"]')!.click();
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/settings');
    write(json(dto, 201));
    await flushPromises();
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/settings');
    wrapper.unmount();
  });

  it('lets an untouched wizard go without a word', async () => {
    const { wrapper, router } = await openWizard();
    await flushPromises();
    void router.push('/plan');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/plan');
    wrapper.unmount();
  });
});

describe('BudgetFormPage — one budget being edited', () => {
  it('says so when the budget being edited is not there', async () => {
    const { wrapper } = await mountAt(
      BudgetFormPage,
      '/plan/budgets/99999999-9999-4999-8999-999999999999/edit',
      apiOf(() => undefined),
    );
    await flushPromises();
    expect(wrapper.find('[data-testid="budget-form"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="budget-back-link"]').text()).toContain('Бюджеты');
    wrapper.unmount();
  });

  it('says why it will not save until there is a limit above zero', async () => {
    const patches: unknown[] = [];
    const { wrapper } = await mountAt(
      BudgetFormPage,
      `/plan/budgets/${ID}/edit`,
      apiOf((path, init) => {
        if (!path.startsWith('/budgets')) return undefined;
        if (init?.method === 'PATCH') patches.push(JSON.parse(String(init.body)));
        return json(init?.method === 'PATCH' ? dto : [dto]);
      }),
    );
    await flushPromises();
    const limit = wrapper.get('[data-testid="budget-limit"] input');
    await limit.setValue('0');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(patches).toHaveLength(0);
    expect(limit.attributes('aria-invalid')).toBe('true');
    expect(wrapper.get('[data-testid="budget-limit"]').text()).toContain('больше нуля');
    await limit.setValue('2000');
    expect(limit.attributes('aria-invalid')).toBeUndefined();
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(patches[0]).toMatchObject({ monthlyLimit: '2000' });
    wrapper.unmount();
  });

  it('omits a legacy limit on rename', async () => {
    const patches: unknown[] = [];
    const stored = { ...dto, monthlyLimit: '12.3456' };
    const { wrapper } = await mountAt(
      BudgetFormPage,
      `/plan/budgets/${ID}/edit`,
      apiOf((path, init) => {
        if (!path.startsWith('/budgets')) return undefined;
        if (init?.method !== 'PATCH') return json([stored]);
        patches.push(JSON.parse(String(init.body)));
        return json(stored);
      }),
    );
    await flushPromises();
    const limit = wrapper.get('[data-testid="budget-limit"] input');
    expect(limit.attributes('aria-invalid')).not.toBe('true');
    await wrapper.get('[data-testid="budget-name"] input').setValue('Updated');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(patches[0]).toMatchObject({ name: 'Updated' });
    expect(patches[0]).not.toHaveProperty('monthlyLimit');
    wrapper.unmount();
  });

  it('does not send the old limit when the new one exceeds the currency scale', async () => {
    const patches: unknown[] = [];
    const { wrapper } = await mountAt(
      BudgetFormPage,
      `/plan/budgets/${ID}/edit`,
      apiOf((path, init) => {
        if (!path.startsWith('/budgets')) return undefined;
        if (init?.method === 'PATCH') patches.push(init.body);
        return json(init?.method === 'PATCH' ? dto : [dto]);
      }),
    );
    await flushPromises();
    const limit = wrapper.get('[data-testid="budget-limit"] input');
    await limit.setValue('12,3456');
    /* Said while typing: the last good amount must not be saved in its place. */
    expect(limit.attributes('aria-invalid')).toBe('true');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(patches).toHaveLength(0);
    wrapper.unmount();
  });

  it('ends a budget today with a PATCH of activeTo', async () => {
    const patches: unknown[] = [];
    const { wrapper } = await mountAt(
      BudgetFormPage,
      `/plan/budgets/${ID}/edit`,
      apiOf((path, init) => {
        if (!path.startsWith('/budgets')) return undefined;
        if (init?.method !== 'PATCH') return json([dto]);
        patches.push(JSON.parse(String(init.body)));
        return json(dto);
      }),
    );
    await flushPromises();
    expect(
      (wrapper.get('[data-testid="budget-name"] input').element as HTMLInputElement).value,
    ).toBe('Groceries');
    await wrapper.get('[data-testid="budget-end"]').trigger('click');
    await flushPromises();
    expect(patches[0]).toEqual({ activeTo: new Date().toISOString().slice(0, 10) });
    wrapper.unmount();
  });
});
