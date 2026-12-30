import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import {
  CurrencyRegistry,
  Money,
  RateTable,
  goalOutlook,
  goalProgress,
  type Account,
  type Goal,
  type GoalPace,
} from '@magermoney/domain';
import { ruPlural } from '../src/app/i18n.js';
import { formatMonthOfYear } from '../src/shared/dates/format.js';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { goalWords } from '../src/modules/goals/ui/goal-words.js';
import { amountsSwitch } from './fixtures/hidden-amounts.js';

const EUR = { code: 'EUR', kind: 'fiat', scale: 2 } as const;
const GEL = { code: 'GEL', kind: 'fiat', scale: 2 } as const;
const TODAY = '2026-12-15';

const goal = (over: Partial<Goal> = {}): Goal => ({
  id: 'g',
  name: 'Машина',
  icon: null,
  color: null,
  target: Money.of('8000', EUR),
  targetDate: null,
  achievedAt: null,
  archivedAt: null,
  sortOrder: 0,
  ...over,
});
const account = (amount: string, currency: typeof EUR | typeof GEL = EUR) =>
  ({ id: 'a', name: 'Тбилиси', balance: Money.of(amount, currency) }) as Account;
/** `growth` over five closings: a fifth of it is the pace. */
const pace = (growth: string): GoalPace => ({
  growth: Money.of(growth, EUR),
  months: 5,
  from: { year: 2026, month: 7 },
  to: { year: 2026, month: 11 },
});

/* No rate but the dollar's: a lari cannot be counted. */
const table = new RateTable(TODAY, [], new CurrencyRegistry([EUR, GEL]));

function say(
  g: Goal,
  held: Account[],
  measured: GoalPace | null,
  {
    locale = 'ru',
    state = 'ready',
    unwritten = [],
  }: {
    locale?: 'ru' | 'en';
    state?: 'ready' | 'loading' | 'failed';
    unwritten?: string[];
  } = {},
) {
  const { t } = createI18n({
    legacy: false,
    locale,
    pluralRules: { ru: ruPlural },
    messages: { ru, en },
  }).global;
  const progress = goalProgress(g, held, table, unwritten);
  const words = goalWords(
    goalOutlook(g, progress, held.length, measured, TODAY),
    state,
    t as unknown as Parameters<typeof goalWords>[2],
    locale,
  );
  const plain = (s: string | null) => s?.replace(/\s/g, ' ') ?? null;
  return { ...words, verdict: plain(words.verdict)!, advice: plain(words.advice) };
}

beforeEach(() => {
  amountsSwitch(false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T09:00:00.000Z`));
});
afterEach(() => vi.useRealTimers());

/* 3 000 of 8 000 held, so 5 000 to go; the figures beside each case are worked out by hand. */
const held = [account('3000')];
describe('what a goal says of itself', () => {
  it.each([
    // 5000 / 500 = 10 months → October 2027; 5000 / 12 = 416.67, so 417
    [
      'ru',
      '2500',
      '2027-12-15',
      'good',
      'Успеваете к сроку',
      'Достаточно откладывать € 417 в месяц. Сейчас выходит € 500.',
      'октября 2027',
    ],
    [
      'en',
      '2500',
      '2027-12-15',
      'good',
      'You’re on time',
      '€ 417 a month is enough. You now save € 500.',
      'October 2027',
    ],
    // 5000 / 200 = 25 months → January 2029, 19 after June 2027; 5000 / 6 = 833.34, so 834
    [
      'ru',
      '1000',
      '2027-06-15',
      'bad',
      'Опоздаете примерно на 1 год и 7 месяцев',
      'Чтобы успеть, откладывайте € 834 в месяц. Сейчас выходит € 200.',
      'января 2029',
    ],
    [
      'en',
      '1000',
      '2027-06-15',
      'bad',
      'You’ll be about 1 year and 7 months late',
      'To make it, save € 834 a month. You now save € 200.',
      'January 2029',
    ],
    // ten months against eight
    [
      'ru',
      '2500',
      '2027-08-15',
      'bad',
      'Опоздаете примерно на 2 месяца',
      'Чтобы успеть, откладывайте € 625 в месяц. Сейчас выходит € 500.',
      'октября 2027',
    ],
    [
      'ru',
      '2500',
      '2027-10-05',
      'bad',
      'Опоздаете меньше чем на месяц',
      'Чтобы успеть, откладывайте € 518 в месяц. Сейчас выходит € 500.',
      'октября 2027',
    ],
    // 25 months against one: two years to the month
    [
      'ru',
      '1000',
      '2027-01-15',
      'bad',
      'Опоздаете примерно на 2 года',
      'Чтобы успеть, откладывайте € 5 000 в месяц. Сейчас выходит € 200.',
      'января 2029',
    ],
  ] as const)(
    '%s: grew by %s, wanted by %s',
    (locale, growth, by, tone, verdict, advice, about) => {
      expect(say(goal({ targetDate: by }), held, pace(growth), { locale })).toEqual({
        tone,
        verdict,
        advice,
        about,
      });
    },
  );

  it('names no month where none can be reckoned, and still says what it takes', () => {
    const by = goal({ targetDate: '2027-12-15' });
    const save = 'Чтобы успеть, откладывайте € 417 в месяц.';
    expect(say(by, held, null)).toMatchObject({
      tone: 'plain',
      verdict: 'Пока рано судить, успеваете ли',
      advice: `${save} Темп появится, когда наберётся два полных месяца истории.`,
      about: null,
    });
    expect(say(by, held, pace('0'))).toMatchObject({
      tone: 'bad',
      verdict: 'Не успеваете: сумма на счетах не растёт',
      advice: save,
      about: null,
    });
    expect(say(by, held, pace('10'))).toMatchObject({
      verdict: 'Не успеваете: с таким темпом копить больше 50 лет',
      about: null,
    });
    expect(say(by, [], null)).toMatchObject({
      tone: 'plain',
      verdict: 'Привяжите счёт, чтобы видеть, сколько накоплено',
    });
  });

  it('forecasts a goal without a date by its month alone', () => {
    expect(say(goal(), held, pace('2500'))).toEqual({
      tone: 'plain',
      verdict: 'С таким темпом соберёте около октября 2027',
      advice: 'Сейчас выходит € 500 в месяц.',
      about: null,
    });
    expect(say(goal(), held, pace('-5')).verdict).toBe(
      'Сумма на счетах не растёт, поэтому прогноза нет',
    );
  });

  it('asks nothing a month of a date that has passed', () => {
    const late = say(goal({ targetDate: '2026-11-01' }), held, pace('2500'));
    expect(late).toMatchObject({
      tone: 'bad',
      verdict: 'Срок прошёл, не хватает € 5 000,00',
      advice: 'С таким темпом соберёте около октября 2027',
    });
    expect(late.advice).not.toContain('откладывайте');
  });

  it('says a goal is reached, was reached, or cannot be told', () => {
    const by = { targetDate: '2027-12-15' };
    expect(say(goal(by), [account('8000')], null)).toMatchObject({
      tone: 'good',
      verdict: 'Цель достигнута',
      advice: null,
    });
    expect(say(goal(by), [account('8400')], null).verdict).toBe('Цель достигнута, сверху € 400,00');
    expect(
      say(goal({ ...by, achievedAt: '2026-10-02T10:00:00.000Z' }), held, pace('2500')),
    ).toMatchObject({
      tone: 'plain',
      verdict: 'Цель была достигнута 2 октября',
      advice: 'Сейчас до неё не хватает € 5 000,00.',
      about: null,
    });
    for (const [accounts, unwritten] of [
      [[account('3000', GEL)], []],
      [[account('0')], ['a']],
    ] as const)
      expect(say(goal(by), [...accounts], pace('2500'), { unwritten: [...unwritten] })).toEqual({
        tone: 'plain',
        verdict: 'Не можем посчитать, успеваете ли',
        advice: null,
        about: null,
      });
  });

  it('does not judge before the history is here, nor without it', () => {
    const by = goal({ targetDate: '2027-12-15' });
    expect(say(by, held, null, { state: 'loading' }).verdict).toBe('Считаем темп');
    expect(say(by, held, null, { state: 'loading' }).pending).toBe(true);
    expect(say(by, held, null, { state: 'failed' }).pending).toBeUndefined();
    expect(say(by, held, null, { state: 'failed' }).verdict).toBe(
      'История остатков не загрузилась, поэтому темпа нет',
    );
    expect(say(by, [account('8000')], null, { state: 'loading' }).verdict).toBe('Цель достигнута');
  });

  it('writes the month of a forecast with its year, this one too', () => {
    expect(formatMonthOfYear('2026-12-31', 'ru')).toBe('декабря 2026');
    expect(formatMonthOfYear('2027-03-01', 'ru')).toBe('марта 2027');
    expect(formatMonthOfYear('2026-12-31', 'en')).toBe('December 2026');
  });
});
