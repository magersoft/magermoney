/**
 * The month's own screen: where a close lands, where a retake starts, and
 * where a month from the list of Итоги opens.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { claimJustClosed, markJustClosed } from '../src/modules/savings/application/just-closed.js';
import MonthResultPage from '../src/modules/savings/ui/MonthResultPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { mountAt } from './fixtures/income-mount.js';
import { amountsSwitch, giveWidth, page, stillClock } from './fixtures/hidden-amounts.js';
import {
  ACC_OLD,
  NOVEMBER_ID,
  accountsNow,
  closeApi,
  euroPerson,
  inflow,
  listOf,
  novemberClosed,
  octoberClosed,
  septemberLegacy,
  type CloseData,
} from './fixtures/snapshots.js';

const months = {
  snapshots: [
    octoberClosed,
    {
      ...novemberClosed,
      balances: [
        { accountId: octoberClosed.balances[0]!.accountId, amount: '10000', currency: 'USD' },
        octoberClosed.balances[1]!,
      ],
    },
  ],
  inflows: [inflow('f5555555-5555-4555-8555-555555555555', '2026-11-20', '2000')],
} satisfies CloseData;

async function open(at: string, data: CloseData = months, routes?: Parameters<typeof closeApi>[1]) {
  const api = closeApi(data, routes);
  const mounted = await mountAt(MonthResultPage, at, api.fetch, {}, true);
  await flushPromises();
  return mounted;
}

beforeEach(() => {
  stillClock(new Date('2026-12-15T09:00:00.000Z'));
  resetDisplayCurrency();
});
afterEach(() => {
  vi.useRealTimers();
});

const digits = (text: string) => text.replace(/[^\d.,+−-]/g, '');

describe('MonthResultPage', () => {
  it('shows the plan a month was closed with to whoever has no dollar on the list', async () => {
    const seen: string[] = [];
    for (const list of [listOf('USD', 'EUR', 'RUB'), listOf('EUR', 'RUB')]) {
      const { wrapper } = await open('/results/2026-10', euroPerson, list);
      expect(digits(wrapper.get('[data-testid="month-plan"]').text())).toContain('600');
      seen.push(wrapper.text());
      wrapper.unmount();
    }
    expect(seen[1]).toBe(seen[0]);
  });

  it('names the month and shows it the way the close previewed it, with its comment', async () => {
    const { wrapper } = await open('/results/2026-11');
    /*
     * «Сентябрь 2026», "November 2026" are wider than the 120 px a centred
     * title has on a 360 px phone, so the bar names the month and the year
     * stands over the figures.
     */
    expect(wrapper.get('[data-testid="page-title"]').text()).toBe('Ноябрь');
    expect(wrapper.get('[data-testid="month-year"]').text()).toBe('2026');
    expect(wrapper.get('#month-capital-title').element.tagName).toBe('H2');
    expect(wrapper.get('#month-flows-title').element.tagName).toBe('H2');
    const figure = (id: string) => digits(wrapper.get(`[data-testid="month-${id}"]`).text());
    expect(figure('then')).toContain('10700');
    expect(
      wrapper.get('[data-testid="month-then"]').element.previousElementSibling?.textContent,
    ).toContain('11 ноября');
    expect(figure('saved')).toContain('500');
    expect(figure('now')).toContain('11200');
    expect(figure('inflows')).toContain('2000');
    expect(figure('outflows')).toContain('1500');
    expect(wrapper.get('[data-testid="month-comment"]').text()).toContain('Ноябрь');
    wrapper.unmount();
  });

  it('says in words that more was added than recorded, as the table does, not a spending below zero', async () => {
    const { wrapper } = await open('/results/2026-11', { ...months, inflows: [] });
    const outflows = wrapper.get('[data-testid="month-outflows"]').text().replace(/\s+/g, ' ');
    expect(outflows).toMatch(/^прибавилось на .*500,00.* больше, чем записано$/);
    expect(outflows).not.toMatch(/[−-]/);
    wrapper.unmount();
  });

  it('opens with whether there is more money, and by how much', async () => {
    const { wrapper } = await open('/results/2026-11');
    const line = wrapper.get('[data-testid="month-change"]');
    expect(line.attributes('data-direction')).toBe('more');
    expect(line.text().replace(/\s+/g, ' ')).toMatch(/^На счетах стало больше на/);
    expect(digits(line.text())).toContain('500,00');
    wrapper.unmount();
  });

  it('draws nothing to compare on the first month, which has nothing before it', async () => {
    const { wrapper } = await open('/results/2026-10', { snapshots: [octoberClosed] });
    expect(wrapper.find('[data-testid="month-change"]').exists()).toBe(false);
    expect(wrapper.find('[data-slot="relief-stage"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="month-now"]').exists()).toBe(true);
    wrapper.unmount();
  });

  describe('the moment of the close', () => {
    beforeEach(() => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(private tell: (entries: unknown[]) => void) {}
          observe() {
            this.tell([{ contentRect: { width: 390, height: 192 } }]);
          }
          unobserve() {}
          disconnect() {}
        },
      );
    });
    afterEach(() => vi.unstubAllGlobals());

    it('brings the bars out of zero once, with every figure already there', async () => {
      markJustClosed('2026-11');
      const { wrapper } = await open('/results/2026-11');
      const length = (w: typeof wrapper) =>
        w.get<HTMLElement>('[data-slot="reason-bar"]').element.style.transform;
      await vi.waitFor(() => expect(length(wrapper)).not.toBe('scaleX(0)'));
      expect(digits(wrapper.get('[data-testid="month-saved"]').text())).toContain('500');
      const said = wrapper.get('[data-testid="month-just-closed"]');
      expect(said.attributes('role')).toBe('status');
      await vi.waitFor(() => expect(said.text()).toBe('Ноябрь закрыт'));
      wrapper.unmount();

      const again = await open('/results/2026-11');
      expect(length(again.wrapper)).not.toBe('scaleX(0)');
      expect(again.wrapper.find('[data-testid="month-just-closed"]').exists()).toBe(false);
      again.wrapper.unmount();
    });

    it('is not given to another month', async () => {
      markJustClosed('2026-11');
      const { wrapper } = await open('/results/2026-10');
      wrapper.unmount();
      expect(claimJustClosed('2026-11')).toBe(true);
    });
  });

  it('offers a retake of the latest month while it can be retaken', async () => {
    const { wrapper, router } = await open('/results/2026-11');
    const action = wrapper.get('[data-testid="month-retake"]');
    expect(action.text()).toBe('Закрыть заново');
    expect(action.attributes('aria-label')).toBe('Закрыть заново ноябрь');
    await action.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(`/close?retake=${NOVEMBER_ID}`);
    wrapper.unmount();
  });

  it('offers no retake of an older month', async () => {
    const { wrapper } = await open('/results/2026-10');
    expect(wrapper.find('[data-testid="month-retake"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says which accounts its capital leaves out for want of a frozen rate', async () => {
    const ACC_GBP = 'a4444444-4444-4444-8444-444444444444';
    const { wrapper } = await open('/results/2026-11', {
      ...months,
      snapshots: [
        octoberClosed,
        {
          ...novemberClosed,
          balances: [
            ...novemberClosed.balances,
            { accountId: ACC_GBP, amount: '500', currency: 'GBP' },
          ],
        },
      ],
      accounts: [
        ...accountsNow,
        { ...accountsNow[0], id: ACC_GBP, name: 'Pound pot', currency: 'GBP' },
      ],
    });
    expect(wrapper.get('[data-testid="month-unpriced-accounts"]').text()).toContain('Pound pot');
    wrapper.unmount();
  });

  it('says which receipts its Received leaves out for want of a rate', async () => {
    const { wrapper } = await open('/results/2026-11', {
      ...months,
      inflows: [
        ...months.inflows,
        inflow('f6666666-6666-4666-8666-666666666666', '2026-11-21', '100', 'GBP'),
      ],
    });
    expect(wrapper.get('[data-testid="month-unpriced-inflows"]').text()).toContain('Salary');
    wrapper.unmount();
  });

  it('names the figures of a month from the sheet by the month, having no day to name them by', async () => {
    const august = {
      ...septemberLegacy,
      id: 'b0000000-0000-4000-8000-000000000000',
      month: '2026-08',
      takenOn: null,
    };
    const sheet = { snapshots: [august, septemberLegacy] } satisfies CloseData;
    const row = (w: Awaited<ReturnType<typeof open>>['wrapper'], id: string) =>
      w.get(`[data-testid="month-${id}"]`).element.parentElement!.textContent ?? '';

    const september = await open('/results/2026-09', sheet);
    expect(row(september.wrapper, 'then')).toContain('Август, из таблицы');
    september.wrapper.unmount();

    const augustScreen = await open('/results/2026-08', sheet);
    expect(row(augustScreen.wrapper, 'now')).toContain('Август, из таблицы');
    augustScreen.wrapper.unmount();
  });

  it('marks a month from the sheet and shows its capital, Saved and comment', async () => {
    const august = {
      ...septemberLegacy,
      id: 'b0000000-0000-4000-8000-000000000000',
      month: '2026-08',
      takenOn: null,
      totals: [
        { currency: 'USD', amount: '9000' },
        { currency: 'EUR', amount: '8100' },
        { currency: 'RUB', amount: '810000' },
      ],
    };
    const { wrapper } = await open('/results/2026-09', { snapshots: [august, septemberLegacy] });
    expect(wrapper.get('[data-testid="month-sheet"]').text()).toBe('из таблицы');
    expect(digits(wrapper.get('[data-testid="month-now"]').text())).toContain('10000');
    expect(digits(wrapper.get('[data-testid="month-saved"]').text())).toContain('+1000,00');
    expect(wrapper.get('[data-testid="month-comment"]').text()).toBe('Из таблицы');
    wrapper.unmount();

    const closed = await open('/results/2026-11');
    expect(closed.wrapper.find('[data-testid="month-sheet"]').exists()).toBe(false);
    closed.wrapper.unmount();
  });

  it('names the accounts archived with money on them, which went into the outflows', async () => {
    const { wrapper } = await open('/results/2026-11', {
      ...months,
      snapshots: [
        {
          ...octoberClosed,
          balances: [
            ...octoberClosed.balances,
            { accountId: ACC_OLD, amount: '300', currency: 'USD' },
          ],
        },
        months.snapshots[1]!,
      ],
    });
    expect(wrapper.get('[data-testid="month-left"]').text()).toBe(
      'Архивированы с деньгами, поэтому вошли в «Ушло»: Old card',
    );
    wrapper.unmount();

    const none = await open('/results/2026-11');
    expect(none.wrapper.find('[data-testid="month-left"]').exists()).toBe(false);
    none.wrapper.unmount();
  });

  it('says a month from the sheet cannot be shown in a currency the sheet never held', async () => {
    // `beforeEach` dropped the switch and what it remembered; this is the remembered choice.
    localStorage.setItem('displayCurrency', 'GBP');
    try {
      const { wrapper } = await open('/results/2026-09', { snapshots: [septemberLegacy] });
      expect(wrapper.get('[data-testid="month-sheet"]').text()).toBe('из таблицы');
      expect(wrapper.get('[data-testid="month-legacy-not-convertible"]').text()).toBe(
        'Месяц из таблицы хранит итог только в USD, EUR и RUB, поэтому в GBP его не показать.',
      );
      expect(wrapper.find('[data-testid="month-now"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="month-not-convertible"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="month-comment"]').text()).toBe('Из таблицы');
      wrapper.unmount();
    } finally {
      localStorage.removeItem('displayCurrency');
    }
  });

  it.each(['/inflows', '/rates/history'])(
    'explains an incomplete month when only %s is missing',
    async (missing) => {
      const { wrapper } = await open('/results/2026-11', months, (path) => {
        if (path.startsWith(missing)) throw new TypeError('Failed to fetch');
        return undefined;
      });
      expect(wrapper.get('[data-testid="month-offline"]').text()).toContain(
        'На устройстве не хватает данных за эти дни',
      );
      expect(wrapper.find('[data-testid="month-error"]').exists()).toBe(false);
      wrapper.unmount();
    },
  );

  it('says so for a month that is not among the closed ones', async () => {
    const { wrapper } = await open('/results/2026-05');
    expect(wrapper.get('[data-testid="month-missing"]').text()).toContain('нет среди закрытых');
    wrapper.unmount();
  });
});

describe('a closed month while amounts are hidden', () => {
  beforeEach(() => giveWidth());
  afterEach(() => vi.unstubAllGlobals());

  it('is one page whether the month gained or lost', async () => {
    const read = async (usd: string) => {
      const { wrapper } = await open('/results/2026-11', {
        ...months,
        snapshots: [
          octoberClosed,
          {
            ...novemberClosed,
            comment: `Осталось ${usd}`,
            balances: [
              { ...octoberClosed.balances[0]!, amount: usd },
              { ...octoberClosed.balances[1]!, amount: usd === '20000' ? '7' : '7000' },
            ],
            rates: [
              { base: 'EUR', valueInUsd: usd === '20000' ? '1.1' : '1.3' },
              { base: 'RUB', valueInUsd: '0.01' },
            ],
          },
        ],
      });
      const seen = page(wrapper);
      wrapper.unmount();
      return seen;
    };
    amountsSwitch(false);
    expect(await read('20000')).not.toBe(await read('10'));

    amountsSwitch(true);
    const gained = await read('20000');
    expect(gained).toContain('Изменение на счетах');
    expect(await read('10')).toBe(gained);
  });
});
