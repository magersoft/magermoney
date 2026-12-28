/**
 * The money on the accounts month by month, the block of Итоги under the year
 * (docs/design/direction.md, «Рельеф»): what it did since the month before and
 * why, read by the slider and by the steps. Mounted inside the whole segment.
 *
 * August is closed on 3 September with 600 USD and 100 EUR at 1.1, so 710
 * dollars. Now, on 27 September, there are 800 and 90 at 1.2: 908.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import ru from '../src/locales/ru.json';
import SavingsPage from '../src/modules/savings/ui/SavingsPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { acc, json, mountAt } from './fixtures/income-mount.js';
import {
  ACC_EUR,
  ACC_USD,
  closeApi,
  octoberClosed,
  septemberLegacy,
} from './fixtures/snapshots.js';

const norm = (text: string) =>
  text.replace(/[\u00a0\u202f\ufeff]/g, (c) => (c === '\ufeff' ? '' : ' ')).trim();
const account = acc(ACC_USD, 'USD', { name: 'Main', balance: '800' });
const euro = acc(ACC_EUR, 'EUR', { name: 'Euro', balance: '90', sortOrder: 1 });
const rates = [{ base: 'EUR', quote: 'USD', value: '1.2', date: '2026-09-27', source: 'api' }];
const august = (usd: string) => ({
  ...octoberClosed,
  month: '2026-08',
  takenOn: '2026-09-03',
  balances: [
    { accountId: ACC_USD, amount: usd, currency: 'USD' },
    { accountId: ACC_EUR, amount: '100', currency: 'EUR' },
  ],
  rates: [{ base: 'EUR', valueInUsd: '1.1' }],
});

async function results(data: { snapshots?: unknown[]; accounts?: unknown[]; rates?: null }) {
  const api = closeApi(
    { snapshots: [], accounts: [account], history: rates, ...data, rates },
    (path) => (data.rates === null && /^\/rates(\?|$)/.test(path) ? json({}, 500) : undefined),
  );
  const { wrapper } = await mountAt(SavingsPage, '/goals?tab=results', api.fetch, {}, true);
  await flushPromises();
  await flushPromises();
  return wrapper;
}
const open = (usd: string) => results({ accounts: [account, euro], snapshots: [august(usd)] });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-27T09:00:00.000Z'));
  resetDisplayCurrency();
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('the money on the accounts by months', () => {
  const text = (w: Awaited<ReturnType<typeof open>>, id: string) =>
    norm(w.get(`[data-testid="${id}"]`).text());
  const slider = (w: Awaited<ReturnType<typeof open>>) =>
    w.get<HTMLInputElement>('input.relief-slider');

  it('says how much more there is on the accounts, and since when', async () => {
    const w = await open('600');
    expect(text(w, 'history-since')).toMatch(/^Стало больше на 198,00 \$.* с 3 сентября$/);
    expect(w.get('[data-testid="history-since"]').attributes('data-direction')).toBe('more');
  });

  it.each([
    ['2026-07', '2026-08-31', 'с 31 августа'],
    ['2026-08', '2026-09-01', 'с 1 сентября'],
    ['2026-08', '2026-09-03', 'с 3 сентября'],
    ['2026-07', '2026-08-12', 'с 12 августа'],
    ['2026-05', '2026-06-11', 'с 11 июня'],
    ['2026-08', '2026-09-17', 'с 17 сентября'],
  ])('dates both the text and the slider from %s taken on %s', async (month, takenOn, since) => {
    const w = await results({
      snapshots: [{ ...august('600'), month, takenOn }],
    });
    expect(text(w, 'history-since')).toContain(since);
    expect(slider(w).attributes('aria-valuetext')).toContain(since);
    w.unmount();
  });

  it('uses the previous recorded day when stepping back to a closed month', async () => {
    const w = await results({
      snapshots: [{ ...septemberLegacy, month: '2026-06', takenOn: '2026-07-12' }, august('600')],
    });
    await slider(w).setValue('2');
    expect(text(w, 'history-since')).toContain('с 12 июля');
    expect(slider(w).attributes('aria-valuetext')).toContain('с 12 июля');
    w.unmount();
  });

  it('opens the month that is being read, and nothing from now', async () => {
    const w = await open('600');
    const link = () => w.find('[data-testid="history-open"]');
    expect(link().exists()).toBe(false);

    await slider(w).setValue('0');
    expect(link().attributes('href')).toBe('/results/2026-08');
    expect(norm(link().text())).toMatch(/Открыть этот месяц$/);
  });

  it('leads nowhere from a month nobody recorded', async () => {
    const w = await results({
      accounts: [account, euro],
      snapshots: [{ ...august('600'), month: '2026-07' }],
    });
    await slider(w).setValue('1');
    expect(w.find('[data-testid="history-open"]').exists()).toBe(false);
  });

  it('splits it into what was put aside and what the rates did, on one scale', async () => {
    const w = await open('600');
    /* 800 − 600 and −10 EUR at 1.2 put aside; 100 EUR repriced from 1.1 to 1.2. */
    expect(text(w, 'reason-saved')).toContain('Отложено');
    expect(text(w, 'reason-saved')).toContain('+$188,00');
    expect(text(w, 'reason-rates')).toContain('Изменение курсов');
    expect(text(w, 'reason-rates')).toContain('+$10,00');
    const length = (id: string) =>
      Number(
        /scaleX\((.+)\)/.exec(
          w.get<HTMLElement>(`[data-testid="${id}"] [data-slot="reason-bar"]`).element.style
            .transform,
        )![1],
      );
    expect(length('reason-saved') / length('reason-rates')).toBeCloseTo(18.8);
  });

  it('says less in words when there is less, not by colour alone', async () => {
    const w = await open('1000');
    expect(text(w, 'history-since')).toContain('Стало меньше на 202,00 $');
    expect(text(w, 'reason-saved')).toContain(ru.dashboard.capital.taken);
  });

  it('says how much there was at the end of the month, and how much there is now', async () => {
    const w = await open('600');
    expect(text(w, 'history-month')).toBe('На счетах');
    expect(text(w, 'history-total')).toContain('$908,00');

    await slider(w).setValue('0');
    expect(text(w, 'history-month')).toBe('На счетах, август 2026');
    expect(text(w, 'history-total')).toContain('$710,00');

    await w.get('[data-testid="history-now"]').trigger('click');
    expect(text(w, 'history-total')).toContain('$908,00');
  });

  it('keeps the length of the scale whichever month is read', async () => {
    const w = await open('600');
    const ends = () => norm(w.get('[data-slot="reason-bars"]').text()).match(/[+−]\$ [\d ]+$/)![0];
    const now = ends();
    await slider(w).setValue('0');
    await slider(w).setValue('1');
    expect(ends()).toBe(now);
  });

  it('gives a month past the common scale one of its own, and never tears a bar off', async () => {
    const month = (at: string, takenOn: string, usd: string) => ({
      ...august(usd),
      id: `c00000${at.slice(5)}-0000-4000-8000-000000000000`,
      month: at,
      takenOn,
    });
    const w = await results({
      accounts: [account, euro],
      snapshots: [
        month('2026-04', '2026-05-03', '60000'),
        month('2026-05', '2026-06-03', '600'),
        month('2026-06', '2026-07-03', '700'),
        month('2026-07', '2026-08-03', '600'),
        month('2026-08', '2026-09-03', '700'),
      ],
    });
    const reach = () =>
      Math.max(
        ...w
          .findAll<HTMLElement>('[data-slot="reason-bar"]')
          .map((b) => Math.abs(Number(/scaleX\((.+)\)/.exec(b.element.style.transform)![1]))),
      );
    const ends = () => norm(w.get('[data-slot="reason-bars"]').text());
    expect(ends()).toContain('+$ 100');

    await slider(w).setValue('1');
    expect(text(w, 'reason-saved')).toContain('−$59 400,00');
    expect(ends()).toContain('−$ 60 000');
    expect(reach()).toBeGreaterThan(0.45);
    expect(reach()).toBeLessThanOrEqual(0.5);
  });

  it('steps a month at a time by two buttons, and stops at both ends', async () => {
    const w = await open('600');
    const button = (name: string) =>
      w.get(`[data-testid="capital-history"] button[aria-label="${name}"]`);
    expect(button('Следующий месяц').attributes('aria-disabled')).toBe('true');

    await button('Предыдущий месяц').trigger('click');
    expect(text(w, 'history-month')).toBe('На счетах, август 2026');
    expect(button('Предыдущий месяц').attributes('aria-disabled')).toBe('true');
    await flushPromises();
    expect(
      norm(w.get('[data-testid="capital-history"] [data-testid="month-steps-said"]').text()),
    ).toContain('Август 2026');

    await button('Следующий месяц').trigger('click');
    expect(text(w, 'history-month')).toBe('На счетах');
  });

  it('tells the slider the change as well, and hands it the focus on the way back to now', async () => {
    const w = await open('600');
    expect(norm(slider(w).attributes('aria-valuetext')!)).toBe(
      'Сейчас: 908,00 $. Стало больше на 198,00 $ с 3 сентября',
    );
    await slider(w).setValue('0');
    expect(slider(w).attributes('aria-valuetext')).toContain('Первый записанный месяц');

    const focused = vi.spyOn(slider(w).element, 'focus');
    await w.get('[data-testid="history-now"]').trigger('click');
    expect(focused).toHaveBeenCalled();
    expect(text(w, 'history-month')).toBe('На счетах');
  });

  it('sets every amount on the scale the way the amounts beside it are set', async () => {
    const w = await open('600');
    expect(norm(w.get('[data-slot="reason-bars"]').text())).toContain('−$ 200');
  });

  it('says there is no record of a month that was skipped, and invents nothing for it', async () => {
    const w = await results({
      accounts: [account, euro],
      snapshots: [{ ...august('600'), month: '2026-07' }],
    });
    /* July closed, August skipped, September is now. */
    await slider(w).setValue('1');

    expect(text(w, 'history-since')).toBe('За этот месяц записи нет');
    expect(slider(w).attributes('aria-valuetext')).toContain('записи нет');
    expect(w.find('[data-slot="reason-bars"]').exists()).toBe(false);
    expect(w.find('[data-testid="history-total"]').exists()).toBe(false);
  });

  it('says a change that cannot be split in words and draws no bar for it', async () => {
    const w = await results({
      snapshots: [{ ...septemberLegacy, month: '2026-08', takenOn: null }],
    });
    expect(w.find('[data-slot="reason-bars"]').exists()).toBe(false);
    expect(text(w, 'history-since')).toMatch(/^Стало меньше на 9 200,00 \$.* с конца августа$/);
    expect(text(w, 'history-unsplit-why')).toBe(
      'Вместе с изменением курсов: отдельно они не записаны.',
    );
    expect(text(w, 'capital-history')).not.toContain('Отложено');
    expect(text(w, 'history-whole')).toBe('Всего на счетах, без разбивки');
  });

  it('says of the first month on record that it is the first', async () => {
    const w = await open('600');
    await slider(w).setValue('0');
    expect(text(w, 'history-since')).toBe('Первый записанный месяц');
    expect(w.find('[data-slot="reason-bars"]').exists()).toBe(false);
  });

  it('does not call now the first month where the one before cannot be shown in this currency', async () => {
    const w = await results({
      snapshots: [
        { ...septemberLegacy, month: '2026-08', totals: [{ currency: 'EUR', amount: '900' }] },
      ],
    });
    expect(text(w, 'history-since')).toBe('Сравнить не с чем: август 2026 в USD не пересчитать');
  });

  it('names a debt as one, not as nought per cent of the money', async () => {
    const w = await results({
      accounts: [account, { ...euro, balance: '-90' }],
      snapshots: [august('600')],
    });
    expect(text(w, 'history-currencies')).toContain('EUR долг');
    expect(text(w, 'history-currencies')).not.toMatch(/\b0 %/);
  });

  it('names every currency with its amount once opened, and takes one out of the pile', async () => {
    const w = await open('600');
    await w.get('[data-testid="history-currencies"]').trigger('click');
    /* 800 USD beside 90 EUR at 1.2: 800 of 908 and 108 of 908. */
    expect(text(w, 'history-part-USD')).toMatch(/USD.*\$800,00.*88 %/);
    expect(text(w, 'history-part-EUR')).toMatch(/EUR.*\$108,00.*12 %/);

    const usd = w.get('[data-testid="history-part-EUR"]');
    await usd.trigger('click');
    expect(usd.attributes('aria-pressed')).toBe('true');
    await usd.trigger('click');
    expect(usd.attributes('aria-pressed')).toBe('false');
  });

  it('keeps the picture itself out of the reading', async () => {
    const w = await open('600');
    const picture = w.get('[data-slot="relief-stage"] > [aria-hidden="true"]');
    expect(picture.find('button, a, input, [tabindex]').exists()).toBe(false);
  });

  it('is not there before the first month is on record: there is nothing to compare', async () => {
    const w = await results({});
    expect(w.find('[data-testid="results-empty"]').exists()).toBe(true);
    expect(w.find('[data-testid="capital-history"]').exists()).toBe(false);
  });

  it('is not there while the accounts or the rates have not come, and the year is', async () => {
    const w = await results({ snapshots: [august('600')], rates: null });
    expect(w.find('[data-testid="results-months-title"], #results-months-title').exists()).toBe(
      true,
    );
    expect(w.find('[data-testid="capital-history"]').exists()).toBe(false);
  });
});
