import { describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import { todayIso } from '../src/shared/dates/today';
import ru from '../src/locales/ru.json';
import { leaks } from '@magermoney/ui/test/leaks';
import { amountsSwitch } from './fixtures/hidden-amounts.js';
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

describe('BudgetFormPage — a new budget', () => {
  type Routes = Parameters<typeof apiOf>[0];
  const openNew = async (routes: Routes = () => undefined) => {
    const opened = await mountAt(BudgetFormPage, '/plan/budgets/new', apiOf(routes), {}, true);
    await flushPromises();
    return opened;
  };
  type Page = Awaited<ReturnType<typeof openNew>>['wrapper'];
  const field = (w: Page, id: string) => w.get(`[data-testid="${id}"] input`);
  const value = (w: Page, id: string) => (field(w, id).element as HTMLInputElement).value;
  const chip = (w: Page, id: string) => w.get(`[data-testid="budget-chip-${id}"]`);
  const save = async (w: Page) => {
    await w.get('form').trigger('submit');
    await flushPromises();
  };
  /** Answers each write in turn, then accepts; keeps what was sent and under which key. */
  const server = (...answers: (() => Response)[]) => {
    const posts: { body: Record<string, unknown>; key: string | null }[] = [];
    const routes: Routes = (path, init) => {
      if (path !== '/budgets' || init?.method !== 'POST') return undefined;
      posts.push({
        body: JSON.parse(String(init.body)) as Record<string, unknown>,
        key: new Headers(init.headers).get('Idempotency-Key'),
      });
      return (answers.shift() ?? (() => json(dto, 201)))();
    };
    return { posts, routes };
  };

  it('has the category, the limit, the currency and the dates on the one screen', async () => {
    const { wrapper } = await openNew();
    expect(wrapper.get('h1').text()).toBe('Новый бюджет');
    const create = wrapper.get('header [data-testid="form-submit"]');
    expect(create.text()).toBe('Создать');
    expect(create.attributes('aria-label')).toBe('Создать бюджет');
    expect(value(wrapper, 'budget-name')).toBe('');
    expect(value(wrapper, 'budget-limit')).toBe('');
    /* What is suggested is in sight and can be changed. */
    expect(wrapper.get('[data-testid="budget-currency"]').text()).toMatch(/USD|EUR/);
    expect(value(wrapper, 'budget-active-from')).toBe(todayIso());
    expect(value(wrapper, 'budget-active-to')).toBe('');
    /* Nothing to end or delete yet, and no steps. */
    expect(wrapper.find('[data-testid="budget-delete"]').exists()).toBe(false);
    expect(wrapper.find('[role="progressbar"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('writes one budget from a category and a limit', async () => {
    const { posts, routes } = server();
    const { wrapper, router } = await openNew(routes);
    await field(wrapper, 'budget-name').setValue('  Няня ');
    await field(wrapper, 'budget-limit').setValue('120');
    await save(wrapper);
    expect(posts.map((p) => p.body)).toEqual([
      {
        name: 'Няня',
        icon: null,
        monthlyLimit: '120',
        currency: expect.stringMatching(/^[A-Z]{3}$/),
        activeFrom: todayIso(),
        activeTo: null,
      },
    ]);
    expect(router.currentRoute.value.fullPath).toBe('/plan?tab=budgets');
    wrapper.unmount();
  });

  it('takes a suggested category with its picture, by a tap or typed out', async () => {
    const { posts, routes } = server(() => json({}, 500));
    const { wrapper } = await openNew(routes);
    await chip(wrapper, 'groceries').trigger('click');
    expect(value(wrapper, 'budget-name')).toBe('Продукты');
    expect(chip(wrapper, 'groceries').attributes('aria-pressed')).toBe('true');

    await chip(wrapper, 'dining').trigger('click');
    expect(value(wrapper, 'budget-name')).toBe('Рестораны');
    expect(chip(wrapper, 'groceries').attributes('aria-pressed')).toBe('false');

    await field(wrapper, 'budget-limit').setValue('300');
    await save(wrapper);
    expect(posts[0]!.body).toMatchObject({ name: 'Рестораны', icon: '🍽' });

    await field(wrapper, 'budget-name').setValue('такси');
    expect(chip(wrapper, 'transport').attributes('aria-pressed')).toBe('true');
    await save(wrapper);
    expect(posts[1]!.body).toMatchObject({ name: 'такси', icon: '🚕' });
    wrapper.unmount();
  });

  it('walks the suggestions with the arrows from one tab stop', async () => {
    const { wrapper } = await openNew();
    const stops = () =>
      wrapper
        .findAll('[data-testid^="budget-chip-"]')
        .filter((c) => c.attributes('tabindex') === '0')
        .map((c) => c.attributes('data-testid'));
    await field(wrapper, 'budget-name').setValue('Няня');
    expect(stops()).toEqual(['budget-chip-groceries']);
    (chip(wrapper, 'groceries').element as HTMLElement).focus();
    await chip(wrapper, 'groceries').trigger('keydown', { key: 'ArrowRight' });
    expect(stops()).toEqual(['budget-chip-dining']);
    expect(document.activeElement).toBe(chip(wrapper, 'dining').element);
    await chip(wrapper, 'dining').trigger('keydown', { key: 'End' });
    expect(document.activeElement).toBe(chip(wrapper, 'gifts').element);
    await chip(wrapper, 'gifts').trigger('keydown', { key: 'ArrowRight' });
    expect(document.activeElement).toBe(chip(wrapper, 'groceries').element);
    /* Walking past them is not an answer: what is typed stays. */
    expect(value(wrapper, 'budget-name')).toBe('Няня');

    await chip(wrapper, 'groceries').trigger('click');
    expect(value(wrapper, 'budget-name')).toBe('Продукты');
    await chip(wrapper, 'groceries').trigger('click');
    expect(value(wrapper, 'budget-name')).toBe('');
    wrapper.unmount();
  });

  it('names what is missing at its field and sends nothing', async () => {
    const { posts, routes } = server();
    const { wrapper } = await openNew(routes);
    await save(wrapper);
    expect(posts).toEqual([]);
    expect(wrapper.get('[data-testid="budget-name"]').text()).toContain(
      ru.budgets.form.nameRequired,
    );
    expect(wrapper.get('[data-testid="budget-limit"]').text()).toContain(
      ru.budgets.form.limitRequired,
    );
    expect(document.activeElement).toBe(field(wrapper, 'budget-name').element);
    wrapper.unmount();
  });

  /* The first answer may have been lost with the budget written: the key makes the repeat harmless. */
  it('repeats a save whose answer was lost under the same key', async () => {
    const { posts, routes } = server(() => {
      throw new TypeError('Failed to fetch');
    });
    const { wrapper, router } = await openNew(routes);
    await chip(wrapper, 'groceries').trigger('click');
    await field(wrapper, 'budget-limit').setValue('300');
    await save(wrapper);
    expect(wrapper.find('[data-testid="form-words"] [role="alert"]').text()).not.toBe('');
    expect(value(wrapper, 'budget-name')).toBe('Продукты');
    expect(value(wrapper, 'budget-limit')).toBe('300');

    await save(wrapper);
    expect(router.currentRoute.value.fullPath).toBe('/plan?tab=budgets');
    expect(posts).toHaveLength(2);
    expect(posts[0]!.key).toBeTruthy();
    expect(posts[1]).toEqual(posts[0]);
    wrapper.unmount();
  });

  it('writes one however many times the button is pressed', async () => {
    let write!: (r: Response) => void;
    let sent = 0;
    const { wrapper, router } = await openNew((path, init) => {
      if (path !== '/budgets' || init?.method !== 'POST') return undefined;
      sent++;
      return new Promise<Response>((resolve) => (write = resolve)) as never;
    });
    await field(wrapper, 'budget-name').setValue('Няня');
    await field(wrapper, 'budget-limit').setValue('120');
    await save(wrapper);
    await save(wrapper);
    write(json(dto, 201));
    await flushPromises();
    await save(wrapper);
    expect(sent).toBe(1);
    expect(router.currentRoute.value.path).toBe('/plan');
    wrapper.unmount();
  });

  it('asks before leaving with a category picked, and not after nothing was written', async () => {
    const { wrapper, router } = await openNew();
    await chip(wrapper, 'groceries').trigger('click');
    void router.push('/plan');
    await flushPromises();
    const body = new DOMWrapper(document.body);
    expect(router.currentRoute.value.path).toBe('/plan/budgets/new');
    await body.get('[data-testid="form-stay"]').trigger('click');
    await flushPromises();
    expect(value(wrapper, 'budget-name')).toBe('Продукты');

    await field(wrapper, 'budget-name').setValue('');
    void router.push('/plan');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/plan');
    wrapper.unmount();
  });

  it('says that the budget is on its way, and leaves the person where they went', async () => {
    let write!: (r: Response) => void;
    const { wrapper, router } = await mountAt(BudgetFormPage, '/plan/budgets/new', (path, init) =>
      init?.method === 'POST'
        ? new Promise((resolve) => (write = resolve))
        : apiOf(() => undefined)(path, init),
    );
    await flushPromises();
    await chip(wrapper, 'groceries').trigger('click');
    await field(wrapper, 'budget-limit').setValue('300');
    await save(wrapper);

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

/* E1 and E2 of docs/design/budget-spending.md. */
describe('BudgetFormPage — a budget with Spends in it', () => {
  const norm = (text: string) => text.replace(/\s/g, ' ');
  const page = () => new DOMWrapper(document.body);
  /** What was written over a record is remembered by its id, past the end of a test. */
  let serial = 0;
  type Spent = { count: number; total: string };

  async function open(
    spends: Spent | undefined,
    refuse: (sent: {
      method: string;
      body: Record<string, unknown>;
    }) => Response | undefined = () => undefined,
  ) {
    serial += 1;
    const budget = {
      ...dto,
      id: `11111111-1111-4111-8111-1111111112${String(serial).padStart(2, '0')}`,
      name: 'Рестораны',
      version: '1',
      ...(spends && { spends }),
    };
    const now = { list: [budget] };
    const sent: { method: string; body: Record<string, unknown> }[] = [];
    const { wrapper, router } = await mountAt(
      BudgetFormPage,
      `/plan/budgets/${budget.id}/edit`,
      apiOf((path, init) => {
        if (!path.startsWith('/budgets')) return undefined;
        if (!init?.method || init.method === 'GET') return json(now.list);
        const write = {
          method: init.method,
          body: JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>,
        };
        sent.push(write);
        const no = refuse(write);
        if (no) return no;
        if (init.method === 'DELETE') {
          now.list = [];
          return new Response(null, { status: 204 });
        }
        return json({ ...budget, ...write.body, version: '2' });
      }),
    );
    await flushPromises();
    const ask = async () => {
      await wrapper.get('[data-testid="budget-delete"]').trigger('click');
      await vi.waitFor(() => page().get('[data-testid="budget-delete-question"]'));
      return norm(page().get('[data-testid="budget-delete-question"]').text());
    };
    const confirm = async () => {
      await page().get('[data-testid="budget-delete-confirm"]').trigger('click');
      await flushPromises();
      await flushPromises();
    };
    return { budget, now, sent, wrapper, router, ask, confirm };
  }
  const over = (current: object) => json({ code: 'budget_has_spends', message: 'x', current }, 409);

  it('says how many go without a budget and what they come to, and deletes over that', async () => {
    const { sent, ask, confirm, router, wrapper } = await open({ count: 6, total: '163.77' });
    expect(await ask()).toContain(
      'В нём 6 трат на € 163,77. Они останутся, но без бюджета. Счета не изменятся.',
    );
    await confirm();
    expect(sent).toEqual([{ method: 'DELETE', body: { spends: { count: 6, total: '163.77' } } }]);
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/plan?tab=budgets'));
    wrapper.unmount();
  });

  it.each([
    [1, 'В нём 1 трата на € 163,77. Она останется, но без бюджета.'],
    [2, 'В нём 2 траты на € 163,77. Они останутся, но без бюджета.'],
  ])('counts %i of them as a person would', async (count, words) => {
    const { ask, wrapper } = await open({ count, total: '163.77' });
    expect(await ask()).toContain(words);
    wrapper.unmount();
  });

  it('puts the question again when they come to another sum by the press', async () => {
    let first = true;
    const opened = await open({ count: 6, total: '163.77' }, () => {
      if (!first) return undefined;
      first = false;
      const now = { ...opened.budget, spends: { count: 6, total: '170.77' } };
      opened.now.list = [now];
      return over(now);
    });
    const { sent, ask, confirm, wrapper } = opened;
    await ask();
    await confirm();
    await vi.waitFor(() =>
      expect(norm(page().get('[data-testid="budget-delete-question"]').text())).toContain(
        'Траты в нём изменились. В нём 6 трат на € 170,77.',
      ),
    );
    expect(sent).toHaveLength(1);
    await confirm();
    expect(sent[1]).toEqual({
      method: 'DELETE',
      body: { spends: { count: 6, total: '170.77' } },
    });
    wrapper.unmount();
  });

  it('says only how many when amounts are hidden over the open question', async () => {
    const hidden = amountsSwitch(false);
    const { ask, wrapper } = await open({ count: 6, total: '1163.77' });
    await ask();
    hidden.value = true;
    await flushPromises();
    const question = page().get('[data-testid="budget-delete-question"]');
    expect(question.text()).toContain('В нём 6 трат. Они останутся, но без бюджета.');
    expect(leaks(document, ['116377'])).toEqual([]);
    amountsSwitch(false);
    wrapper.unmount();
  });

  it('asks as before about one without any', async () => {
    const { ask, wrapper } = await open(undefined);
    expect(await ask()).toContain(ru.budgets.form.deleteBody);
    wrapper.unmount();
  });

  it('holds the currency of one with Spends and says what to do instead', async () => {
    const { wrapper } = await open({ count: 6, total: '163.77' });
    const currency = wrapper.get('[data-testid="budget-currency"]');
    expect(currency.text()).toContain('Для другой валюты заведите новый');
    expect(currency.find('input:not([disabled]), button:not([disabled])').exists()).toBe(false);
    wrapper.unmount();
    const free = await open({ count: 0, total: '0' });
    expect(free.wrapper.get('[data-testid="budget-currency"]').text()).not.toContain('заведите');
    free.wrapper.unmount();
  });

  it('gives the old currency back when a Spend came in before the save', async () => {
    const opened = await open(undefined, () => {
      const now = { ...opened.budget, spends: { count: 1, total: '18' } };
      opened.now.list = [now];
      return over(now);
    });
    const { wrapper } = opened;
    wrapper.findComponent({ name: 'AppCurrencySelect' }).vm.$emit('pick', 'USD');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="form-words"]').text()).toContain(
        'В бюджете есть траты, поэтому валюту не поменять.',
      ),
    );
    const currency = wrapper.findComponent({ name: 'AppCurrencySelect' });
    expect(currency.props()).toMatchObject({ modelValue: 'EUR', disabled: true });
    wrapper.unmount();
  });

  it('goes back to the page of the budget once it is saved', async () => {
    const { budget, wrapper, router } = await open({ count: 6, total: '163.77' });
    await wrapper.get('[data-testid="budget-name"] input').setValue('Кафе');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    await flushPromises();
    expect(router.currentRoute.value.path).toBe(`/plan/budgets/${budget.id}`);
    wrapper.unmount();
  });
});
