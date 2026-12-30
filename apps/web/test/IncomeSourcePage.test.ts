import { describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';
import { todayIso } from '../src/shared/dates/today.js';
import ru from '../src/locales/ru.json';
import { useDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import IncomeSourcePage from '../src/modules/income/ui/IncomeSourcePage.vue';
import { inflowDto, sourceDto } from './fixtures/income.js';
import { apiOf, json, mountAt, type Fetch } from './fixtures/income-mount.js';

vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast: vi.fn() }) };
});

describe('IncomeSourcePage', () => {
  it('shows the wait at the press: in the list or on the button', async () => {
    const s = { ...sourceDto, version: 'v1', paidThrough: null as string | null };
    const held: (() => void)[] = [];
    const answer = async () => (await vi.waitUntil(() => held.shift()))();
    const { wrapper } = await mountAt(
      IncomeSourcePage,
      '/plan/income/' + s.id,
      apiOf((path, init) => {
        if (path.startsWith('/inflows'))
          return json([{ ...inflowDto, receivedOn: todayIso(), amount: '2000' }]);
        if (path === '/income-sources') return json([s]);
        if (init?.method === 'PATCH')
          return new Promise((resolve) => held.push(() => resolve(json({ ...s }))));
      }),
    );
    try {
      await flushPromises();
      const list = () => wrapper.get('[data-testid="next-payday"]');
      const press = () => wrapper.get('[data-testid="payday-mark"]');
      const look = () => ({
        list: list().text().includes('Отмечаем…'),
        press: press().attributes('aria-busy') === 'true',
        off: press().attributes('disabled') !== undefined,
      });
      await list().get('select').setValue(list().findAll('option')[2]!.attributes('value'));
      await vi.waitFor(() => expect(look()).toEqual({ list: true, press: false, off: true }));
      await answer();
      await vi.waitFor(() => expect(look()).toEqual({ list: false, press: false, off: false }));
      await press().trigger('click');
      await vi.waitFor(() => expect(look()).toEqual({ list: false, press: true, off: false }));
      await answer();
      await vi.waitFor(() => expect(look()).toEqual({ list: false, press: false, off: false }));
    } finally {
      wrapper.unmount();
    }
  });

  it('sets the next pay date and can later undo it on the source', async () => {
    const s = { ...sourceDto, version: 'v1', paidThrough: null as string | null };
    const patches: unknown[] = [];
    const { wrapper } = await mountAt(
      IncomeSourcePage,
      '/plan/income/' + s.id,
      apiOf((path, init) => {
        if (path.startsWith('/inflows'))
          return json([{ ...inflowDto, receivedOn: todayIso(), amount: '2000' }]);
        if (path === '/income-sources') return json([s]);
        if (init?.method === 'PATCH') {
          const patch = JSON.parse(String(init.body));
          patches.push(patch);
          Object.assign(s, patch);
          return json(s);
        }
      }),
    );
    try {
      await flushPromises();
      const select = wrapper.get('[data-testid="next-payday"] select');
      const dates = select.findAll('option').map((o) => o.attributes('value'));
      expect(dates.length).toBeGreaterThanOrEqual(3);
      await select.setValue(dates[2]);
      await flushPromises();
      expect(patches).toEqual([{ paidThrough: dates[1] }]);
      await wrapper.get('[data-testid="payday-undo"]').trigger('click');
      await flushPromises();
      await vi.waitFor(() => expect(patches[1]).toEqual({ paidThrough: null }));
    } finally {
      wrapper.unmount();
    }
  });

  it('waits after an absent payment and marks only after confirmation', async () => {
    const s = { ...sourceDto, version: 'v1', paidThrough: null as string | null };
    const patches: unknown[] = [];
    const { wrapper } = await mountAt(
      IncomeSourcePage,
      '/plan/income/' + s.id,
      apiOf((path, init) => {
        if (path.startsWith('/inflows')) return json([]);
        if (path === '/income-sources') return json([s]);
        if (init?.method === 'PATCH') {
          const patch = JSON.parse(String(init.body));
          patches.push(patch);
          Object.assign(s, patch);
          return json(s);
        }
      }),
    );
    try {
      await flushPromises();
      const date = wrapper.get<HTMLSelectElement>('[data-testid="next-payday"] select').element
        .value;
      await wrapper.get('[data-testid="payday-mark"]').trigger('click');
      await wrapper.get('[data-testid="payday-absent"]').trigger('click');
      await flushPromises();
      expect(patches).toEqual([]);
      await wrapper.get('[data-testid="payday-included"]').trigger('click');
      await vi.waitFor(() => expect(patches).toEqual([{ paidThrough: date }]));
    } finally {
      wrapper.unmount();
    }
  });
  it('records a missed payment covering the advance in one undoable POST', async () => {
    const s = { ...sourceDto, version: 'v1', paidThrough: null as string | null };
    const bodies: Record<string, unknown>[] = [];
    const { wrapper } = await mountAt(
      IncomeSourcePage,
      '/plan/income/' + s.id,
      apiOf((path, init) => {
        if (path === '/inflows' && init?.method === 'POST') {
          bodies.push(JSON.parse(String(init.body)));
          return json(inflowDto, 201);
        }
        if (path.startsWith('/inflows')) return json([]);
        if (path === '/income-sources') return json([s]);
      }),
    );
    try {
      await flushPromises();
      const date = wrapper.get<HTMLSelectElement>('[data-testid="next-payday"] select').element
        .value;
      await wrapper.get('[data-testid="payday-mark"]').trigger('click');
      await wrapper.get('[data-testid="payday-record"]').trigger('click');
      await flushPromises();
      const body = new DOMWrapper(document.body);
      await body.get('[data-slot="quick-action-amount"] input').setValue('2000');
      await body.get('[data-slot="quick-action-confirm"]').trigger('click');
      await flushPromises();
      expect(bodies).toMatchObject([{ payday: { date, paidThrough: null } }]);
    } finally {
      wrapper.unmount();
    }
  });
  it("shows the source and asks the API for this source's inflows only", async () => {
    const paths: string[] = [];
    const receipt = { ...inflowDto, receivedOn: '2019-12-01' };
    const { wrapper } = await mountAt(
      IncomeSourcePage,
      `/plan/income/${sourceDto.id}`,
      apiOf((p) => {
        paths.push(p);
        if (p === '/income-sources') return json([sourceDto]);
        if (p.startsWith('/inflows'))
          return json([receipt, { ...receipt, id: crypto.randomUUID() }]);
        return undefined;
      }),
    );
    await flushPromises();
    expect(wrapper.get('[data-testid="source-title"]').text()).toBe('Salary');
    const net = wrapper.get('[data-testid="source-net-monthly"]');
    expect(net.get('.sr-only').text().replace(/\s/g, ' ')).toBe('+765,00 $');
    expect(wrapper.text().replace(/\s/g, ' ')).toContain('До налогов: $ 1 000,00');
    const row = wrapper.get(`[data-testid="inflow-row-${inflowDto.id}"]`);
    const day = wrapper.get('time');
    expect(day.attributes('datetime')).toBe(receipt.receivedOn);
    const visible = day.findAll('[aria-hidden="true"]');
    expect(visible.map((part) => part.text())).toEqual(['1', 'дек', '2019']);
    expect(visible[1]!.classes()).not.toContain('uppercase');
    expect(wrapper.findAll('time')).toHaveLength(1);
    expect(wrapper.findAll('[data-slot="transaction-row"]')).toHaveLength(2);
    const own = row.get('[data-slot="amount-lockup"]');
    expect(own.get('[data-slot="amount-lead"]').text()).toBe('$');
    expect(own.get('.sr-only').text().replace(/\s/g, ' ')).toBe('+500,00 $');
    expect(row.get('[data-slot="amount-integer"]').text()).toBe('500');
    expect(row.get('[data-slot="amount-fraction"]').text()).toBe(',00');
    expect(row.get('.money').text()).toContain('€');
    useDisplayCurrency().set('USD');
    await flushPromises();
    expect(row.find('.money').exists()).toBe(false);
    expect(row.findAll('[data-amount]')).toHaveLength(1);
    useDisplayCurrency().set('EUR');
    expect(paths).toContain(`/inflows?limit=200&sourceId=${sourceDto.id}`);
    wrapper.unmount();
  });

  /*
   * Writing down money that arrived is what this screen is opened for, so it
   * sits in the bar rather than at the head of a row of four buttons. Only the
   * shell has a bar, so only a mount inside it has the action.
   */
  it('records an inflow from the top bar, and leaves the rarer actions on the page', async () => {
    const { wrapper } = await mountAt(
      IncomeSourcePage,
      `/plan/income/${sourceDto.id}`,
      apiOf((p) => {
        if (p === '/income-sources') return json([sourceDto]);
        if (p.startsWith('/inflows')) return json([]);
        return undefined;
      }),
      {},
      true,
    );
    await flushPromises();

    const record = wrapper.get('[data-testid="source-record-inflow"]');
    expect(record.text()).toBe('Записать');
    expect(record.attributes('aria-label')).toBe('Записать поступление');

    await record.trigger('click');
    await flushPromises();
    expect(
      document.querySelector('[data-testid="inflow-form"] [data-slot="quick-action-amount"] input'),
    ).not.toBeNull();

    /* The three that stayed are still where they were. */
    expect(wrapper.find('[data-testid="source-edit"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-delete"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('ends a source by dating it, never by deleting it', async () => {
    const bodies: unknown[] = [];
    const { wrapper } = await mountAt(
      IncomeSourcePage,
      `/plan/income/${sourceDto.id}`,
      apiOf((p, init) => {
        if (init?.method === 'PATCH') {
          bodies.push(JSON.parse(init.body as string));
          return json({ ...sourceDto, activeTo: '2026-09-17' });
        }
        return p === '/income-sources' ? json([sourceDto]) : undefined;
      }),
    );
    await flushPromises();
    await wrapper.get('[data-testid="source-end"]').trigger('click');
    await flushPromises();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toHaveProperty('activeTo');
    wrapper.unmount();
  });

  it('deletes only after a confirmation and returns to the plan', async () => {
    let deleted = false;
    const { wrapper, router } = await mountAt(
      IncomeSourcePage,
      `/plan/income/${sourceDto.id}`,
      apiOf((p, init) => {
        if (init?.method === 'DELETE') {
          deleted = true;
          return new Response(null, { status: 204 });
        }
        return p === '/income-sources' ? json([sourceDto]) : undefined;
      }),
    );
    await flushPromises();
    await wrapper.get('[data-testid="source-delete"]').trigger('click');
    expect(deleted).toBe(false);
    // The dialog is teleported to the body.
    await new DOMWrapper(document.body)
      .get('[data-testid="source-delete-confirm"]')
      .trigger('click');
    await flushPromises();
    expect(deleted).toBe(true);
    expect(router.currentRoute.value.fullPath).toBe('/plan?tab=income');
    wrapper.unmount();
  });

  const open = async (inflows: object[], over: object = {}) => {
    const writes: string[] = [];
    const mounted = await mountAt(
      IncomeSourcePage,
      `/plan/income/${sourceDto.id}`,
      apiOf((p, init) => {
        if (init?.method && init.method !== 'GET') {
          writes.push(`${init.method} ${p}`);
          return new Response(null, { status: 204 });
        }
        if (p === '/income-sources') return json([{ ...sourceDto, ...over }]);
        if (p.startsWith('/inflows')) return json(inflows);
        return undefined;
      }),
    );
    await flushPromises();
    return { ...mounted, writes };
  };

  it('keeps the delete away from everyday actions, last on the screen and not the first to reach', async () => {
    const { wrapper } = await open([]);
    const buttons = wrapper.findAll('button').map((b) => b.attributes('data-testid'));
    expect(buttons[0]).toBe('source-edit');
    expect(buttons.at(-1)).toBe('source-delete');
    const row = wrapper.get('[data-testid="source-edit"]').element.parentElement!;
    expect(row.querySelector('[data-testid="source-delete"]')).toBeNull();
    expect(wrapper.get('[data-testid="source-delete"]').text()).toBe('Удалить источник');
    wrapper.unmount();
  });

  it('keeps the source when the delete is cancelled, by the button or by Escape', async () => {
    const { wrapper, writes, router } = await open([]);
    const body = new DOMWrapper(document.body);
    for (const cancel of [
      () => body.get('[data-testid="source-delete-cancel"]').trigger('click'),
      () => body.get('[role="alertdialog"]').trigger('keydown', { key: 'Escape' }),
    ]) {
      await wrapper.get('[data-testid="source-delete"]').trigger('click');
      await flushPromises();
      expect(body.get('[role="alertdialog"]').text()).toContain(`Удалить «${sourceDto.name}»?`);
      await cancel();
      await flushPromises();
      expect(body.find('[role="alertdialog"]').exists()).toBe(false);
    }
    expect(writes).toEqual([]);
    expect(router.currentRoute.value.fullPath).toBe(`/plan/income/${sourceDto.id}`);
    expect(wrapper.get('[data-testid="source-title"]').text()).toBe(sourceDto.name);
    wrapper.unmount();
  });

  it('offers no delete the server would refuse, and says what to do instead', async () => {
    const running = await open([inflowDto]);
    expect(running.wrapper.find('[data-testid="source-delete"]').exists()).toBe(false);
    expect(running.wrapper.get('[data-testid="source-kept"]').text()).toBe(
      'Удалить источник нельзя: по нему есть поступления. Когда денег больше не ждёте, завершите его.',
    );
    running.wrapper.unmount();
    const ended = await open([inflowDto], { activeTo: '2020-01-01' });
    expect(ended.wrapper.get('[data-testid="source-kept"]').text()).toBe(
      'Удалить источник нельзя: по нему есть поступления.',
    );
    ended.wrapper.unmount();
  });

  it('offers no delete while it is not known whether the source has paid', async () => {
    const { wrapper } = await mountAt(
      IncomeSourcePage,
      `/plan/income/${sourceDto.id}`,
      apiOf((p) => {
        if (p === '/income-sources') return json([sourceDto]);
        if (p.startsWith('/inflows')) return json({}, 500);
        return undefined;
      }),
    );
    await flushPromises();
    expect(wrapper.get('[data-testid="source-title"]').text()).toBe(sourceDto.name);
    expect(wrapper.find('[data-testid="source-delete"]').exists()).toBe(false);
    wrapper.unmount();
  });

  /* The question can stand open while what it was asked about changes behind it. */
  it.each([
    ['a receipt has come', () => json([inflowDto]), 'refetchQueries', 0],
    ['the receipts are not known any more', () => json({}, 500), 'resetQueries', 0],
    ['nothing has changed', () => json([]), 'refetchQueries', 1],
  ] as const)('asks again at the press itself: %s', async (_why, answer, ask, deletes) => {
    let inflows = () => json([]);
    let sent = 0;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { wrapper } = await mountAt(
      IncomeSourcePage,
      `/plan/income/${sourceDto.id}`,
      apiOf((p, init) => {
        if (init?.method === 'DELETE') {
          sent += 1;
          return new Response(null, { status: 204 });
        }
        if (p === '/income-sources') return json([sourceDto]);
        if (p.startsWith('/inflows')) return inflows();
        return undefined;
      }),
      {},
      false,
      queryClient,
    );
    await flushPromises();
    await wrapper.get('[data-testid="source-delete"]').trigger('click');
    await flushPromises();
    inflows = answer;
    await queryClient[ask]({ predicate: (q) => JSON.stringify(q.queryKey).includes('inflows') });
    await flushPromises();
    expect(wrapper.find('[data-testid="source-delete"]').exists()).toBe(deletes === 1);
    await new DOMWrapper(document.body)
      .get('[data-testid="source-delete-confirm"]')
      .trigger('click');
    await flushPromises();
    expect(sent).toBe(deletes);
    wrapper.unmount();
  });

  it('says so when the source is not there, instead of a blank screen', async () => {
    const { wrapper } = await mountAt(
      IncomeSourcePage,
      '/plan/income/99999999-9999-4999-8999-999999999999',
      apiOf((p) => (p === '/income-sources' ? json([sourceDto]) : undefined)),
    );
    await flushPromises();
    expect(wrapper.text()).toContain('Источник не найден');
    expect(wrapper.get('[data-testid="source-back"]').attributes('href')).toBe('/plan?tab=income');
    wrapper.unmount();
  });

  it('holds the button that ends a source while the write is in flight', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const base = apiOf((p) => (p === '/income-sources' ? json([sourceDto]) : undefined));
    const slow: Fetch = async (p, init) => {
      if (init?.method === 'PATCH') await gate;
      return base(p, init);
    };
    const { wrapper } = await mountAt(IncomeSourcePage, `/plan/income/${sourceDto.id}`, slow);
    await flushPromises();
    const button = () => wrapper.get('[data-testid="source-end"]');
    await button().trigger('click');
    await flushPromises();
    expect(button().attributes('aria-busy')).toBe('true');
    expect(button().attributes('aria-disabled')).toBe('true');
    expect(button().attributes('disabled')).toBeUndefined();
    release();
    await flushPromises();
    expect(button().attributes('aria-disabled')).toBeUndefined();
    wrapper.unmount();
  });

  /* Named once, in one place: in the bar if it fits there, on the page if it does not. */
  it.each([
    ['Everyday', 'Everyday', true],
    ['Savings for travel and repairs', ru.income.detailTitle, false],
  ])('writes «%s» whole, in the bar or on the page', async (name, inBar, hidden) => {
    const { wrapper } = await mountAt(
      IncomeSourcePage,
      `/plan/income/${sourceDto.id}`,
      apiOf((p) => {
        if (p === '/income-sources') return json([{ ...sourceDto, name }]);
        if (p.startsWith('/inflows')) return json([]);
        return undefined;
      }),
      {},
      true,
    );
    await flushPromises();
    await flushPromises();
    expect(wrapper.get('[data-testid="page-title"]').text()).toBe(inBar);
    const heading = wrapper.get('main h1');
    expect(heading.text()).toBe(name);
    expect(heading.classes().includes('sr-only')).toBe(hidden);
    wrapper.unmount();
  });
});
