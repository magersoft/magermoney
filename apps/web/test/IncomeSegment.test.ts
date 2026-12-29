import { describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import IncomeSegment from '../src/modules/income/ui/IncomeSegment.vue';
import { sourceDto } from './fixtures/income.js';
import { apiOf, json, mountAt } from './fixtures/income-mount.js';

const ended = {
  ...sourceDto,
  id: '55555555-5555-4555-8555-555555555555',
  name: 'Old job',
  isPrimary: false,
  activeTo: '2025-12-31',
};
const irregular = {
  ...sourceDto,
  id: '66666666-6666-4666-8666-666666666666',
  name: 'Other',
  isPrimary: false,
  payDays: [],
  grossAmount: '0',
  netMonthly: '0.00',
};

const mountSegment = (sources: unknown[]) => {
  resetDisplayCurrency();
  return mountAt(
    IncomeSegment,
    '/plan',
    apiOf((p) => (p === '/income-sources' ? json(sources) : undefined)),
  );
};

describe('IncomeSegment', () => {
  it('marks a separate source without adding its net to the plan', async () => {
    const { wrapper } = await mountSegment([{ ...sourceDto, isPrimary: false, separate: true }]);
    await flushPromises();
    expect(wrapper.get('[data-testid="income-net"]').text()).toContain('€0,00');
    expect(wrapper.find('[data-testid="income-group-scheduled"]').exists()).toBe(false);
    // USD would need the EUR rate dated 17 September, as the personal control below shows.
    expect(wrapper.find('[data-testid="income-rate-note"]').exists()).toBe(false);
    expect(
      wrapper
        .get('[data-testid="income-group-separate"]')
        .find('[data-slot="row-group-subtotal"]')
        .exists(),
    ).toBe(false);
    expect(wrapper.get('[data-testid^="source-row-"]').text()).toMatch(/отдельно/i);
    wrapper.unmount();
  });
  it('lists the current sources with their net and pay days, and keeps ended ones behind a disclosure', async () => {
    const { wrapper } = await mountSegment([sourceDto, ended, irregular]);
    await flushPromises();
    const row = wrapper.get(`[data-testid="source-row-${sourceDto.id}"]`);
    expect(row.text()).toContain('Salary');
    expect(row.text()).toContain('765');
    expect(row.text()).toContain('10, 25');
    expect(row.text()).toContain('Основной');
    expect(row.attributes('href')).toBe(`/plan/income/${sourceDto.id}`);
    expect(wrapper.find(`[data-testid="source-row-${ended.id}"]`).exists()).toBe(false);
    await wrapper.get('[data-testid="income-ended-toggle"]').trigger('click');
    expect(wrapper.get(`[data-testid="source-row-${ended.id}"]`).text()).toContain('Old job');
    wrapper.unmount();
  });

  it('reads scheduled money apart from money without a date, each under its own subtotal', async () => {
    const { wrapper } = await mountSegment([sourceDto, irregular]);
    await flushPromises();
    const scheduled = wrapper.get('[data-testid="income-group-scheduled"]');
    expect(scheduled.text()).toContain('По расписанию');
    expect(scheduled.text()).toContain('765');
    expect(scheduled.findAll('[data-testid^="source-row-"]')).toHaveLength(1);
    const irregularGroup = wrapper.get('[data-testid="income-group-irregular"]');
    expect(irregularGroup.text()).toContain('Без расписания');
    expect(irregularGroup.find(`[data-testid="source-row-${irregular.id}"]`).exists()).toBe(true);
    wrapper.unmount();
  });

  it.each([false, true])(
    'ignores unrelated rates in either response order (reverse %s)',
    async (reverse) => {
      resetDisplayCurrency();
      const rows = ['ANG', 'EUR', 'GBP'].map((base, i) => ({
        base,
        quote: 'USD',
        value: '1.2',
        date: ['2026-01-01', '2026-09-01', '2026-09-17'][i],
        source: 'api',
      }));
      const { wrapper } = await mountAt(
        IncomeSegment,
        '/plan',
        apiOf((path) => {
          if (path === '/income-sources') return json([sourceDto]);
          if (path === '/rates') return json(reverse ? rows.reverse() : rows);
          return undefined;
        }),
      );
      await flushPromises();
      expect(wrapper.get('[data-testid=income-rate-note]').text()).toMatch(
        /EUR.*1 сентября.*устарел/,
      );
      wrapper.unmount();
    },
  );

  it('states the net total and the day its rates come from', async () => {
    const { wrapper } = await mountSegment([sourceDto]);
    await flushPromises();
    /* In the profile's euros: 765 USD at 1 EUR = 1.16 USD. */
    expect(wrapper.get('[data-testid="income-net"]').text()).toContain('€659,48');
    expect(wrapper.get('[data-testid="income-rate-note"]').text()).toMatch(/EUR.*17 сентября/);
    wrapper.unmount();
  });

  it('keeps a source that has not started in a group of its own, with its day, and out of the total', async () => {
    const next = { ...sourceDto, id: irregular.id, name: 'New job', activeFrom: '2099-01-01' };
    const { wrapper } = await mountSegment([sourceDto, next]);
    await flushPromises();
    expect(wrapper.get('[data-testid="income-net"]').text()).toContain('€659,48');
    const later = wrapper.get('[data-testid="income-later"]');
    expect(later.text().replace(/\s/g, ' ')).toContain('Начнётся 1 января 2099');
    expect(later.findAll('[data-testid^="source-row-"]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('leaves out a group nobody has a source in', async () => {
    const { wrapper } = await mountSegment([sourceDto]);
    await flushPromises();
    expect(wrapper.find('[data-testid="income-group-irregular"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('invites the first source when there is none', async () => {
    const { wrapper } = await mountSegment([]);
    await flushPromises();
    expect(wrapper.get('[data-testid="income-empty"]').text()).toContain(
      'Пока ни одного источника',
    );
    expect(wrapper.get('[data-testid="income-add"]').attributes('href')).toBe('/plan/income/new');
    wrapper.unmount();
  });
});
