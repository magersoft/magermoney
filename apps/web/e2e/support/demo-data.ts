import {
  addDays,
  addMonths,
  clampDay,
  Decimal,
  firstDayOf,
  monthKey,
  monthOf,
  type IsoDate,
  type YearMonth,
} from '@magermoney/domain';
import type {
  AssetInput,
  BudgetInput,
  CreateAccountInput,
  ExpenseInput,
  GoalInput,
  IncomeSourceInput,
} from '@magermoney/contracts';

/**
 * An invented person for screenshots, reviews and end-to-end runs: every bank,
 * name and amount below is made up. The whole plan is counted back from
 * `today`, so the same script gives a living account in any month.
 *
 * Six months are closed in the app and twelve come before them as the sheet's
 * totals. Last month is left open on purpose: closing it is one of the main
 * things to look at.
 */

type AccountKey =
  | 'card'
  | 'savings'
  | 'credit'
  | 'rubCard'
  | 'deposit'
  | 'tenge'
  | 'broker'
  | 'bitcoin'
  | 'usdt'
  | 'cash';
type SourceKey = 'job' | 'rent' | 'freelance' | 'other';
type GoalKey = 'flat' | 'trip';
type RateCode = 'EUR' | 'RUB' | 'KZT' | 'BTC' | 'USDT';

const ACCOUNTS: { key: AccountKey; goal?: GoalKey; input: CreateAccountInput }[] = [
  {
    key: 'card',
    input: {
      name: 'На каждый день',
      bank: 'Banco Norte',
      country: 'PT',
      currency: 'EUR',
      kind: 'card',
      cardType: 'debit',
      cardLast4: '4021',
      cardNetwork: 'Visa',
      isSpending: true,
      isPinned: true,
      colorway: 'blue',
    },
  },
  {
    key: 'savings',
    goal: 'flat',
    input: {
      name: 'Накопительный',
      bank: 'Banco Norte',
      country: 'PT',
      currency: 'EUR',
      kind: 'bank_account',
      isSpending: false,
      isPinned: true,
      colorway: 'teal',
    },
  },
  {
    key: 'credit',
    input: {
      name: 'Кредитка',
      bank: 'Banco Norte',
      country: 'PT',
      currency: 'EUR',
      kind: 'card',
      cardType: 'credit',
      cardLast4: '7718',
      cardNetwork: 'Mastercard',
      isSpending: true,
      note: 'Гасить до 25 числа',
    },
  },
  {
    key: 'rubCard',
    input: {
      name: 'Зарплатная',
      bank: 'Атлас Банк',
      country: 'RU',
      currency: 'RUB',
      kind: 'card',
      cardType: 'debit',
      cardLast4: '0934',
      cardNetwork: 'Мир',
      isSpending: false,
      isPinned: true,
    },
  },
  {
    key: 'deposit',
    goal: 'flat',
    input: {
      name: 'Вклад «Осенний»',
      bank: 'Атлас Банк',
      country: 'RU',
      currency: 'RUB',
      kind: 'deposit',
      isSpending: false,
    },
  },
  {
    key: 'tenge',
    input: {
      name: 'Счёт в тенге',
      bank: 'Steppe Bank',
      country: 'KZ',
      currency: 'KZT',
      kind: 'bank_account',
      isSpending: false,
    },
  },
  {
    key: 'broker',
    input: {
      name: 'Брокерский счёт',
      bank: 'Meridian Invest',
      country: 'US',
      currency: 'USD',
      kind: 'broker',
      isSpending: false,
      colorway: 'violet',
    },
  },
  {
    key: 'bitcoin',
    input: {
      name: 'Холодный кошелёк',
      bank: 'Крипта',
      country: 'PT',
      currency: 'BTC',
      kind: 'crypto_wallet',
      isSpending: false,
    },
  },
  {
    key: 'usdt',
    goal: 'trip',
    input: {
      name: 'Стейблкоины',
      bank: 'Крипта',
      country: 'PT',
      currency: 'USDT',
      kind: 'crypto_wallet',
      isSpending: false,
    },
  },
  {
    key: 'cash',
    input: {
      name: 'Наличные дома',
      bank: 'Наличные',
      country: 'PT',
      currency: 'USD',
      kind: 'cash',
      isSpending: false,
    },
  },
];

/** Balances at each close, oldest first. The fourth month is a holiday: more went out than came in. */
const CLOSE_BALANCES: Record<
  AccountKey,
  readonly [string, string, string, string, string, string]
> = {
  card: ['1210.15', '1388.90', '1105.42', '1450.00', '1296.73', '1512.08'],
  savings: ['6900', '8100', '9300', '7450', '10400', '12000'],
  credit: ['-120.00', '-245.10', '-610.75', '-890.00', '-402.33', '-268.90'],
  rubCard: ['64200', '71850', '58300', '69900', '77120', '81340'],
  deposit: ['1080000', '1110000', '1140000', '1170000', '1200000', '1225000'],
  tenge: ['590000', '590000', '605000', '605000', '620000', '620000'],
  broker: ['8900.00', '9400.00', '9950.25', '10120.40', '10600.10', '11050.80'],
  bitcoin: ['0.162', '0.165', '0.1695', '0.1695', '0.176', '0.1805'],
  usdt: ['1900', '2150', '2400', '1100', '2050', '2600'],
  cash: ['700', '700', '800', '500', '650', '900'],
};

/** Dollars per unit at each close, oldest first: slow drift for money, a real swing for Bitcoin. */
const CLOSE_RATES: Record<RateCode, readonly [string, string, string, string, string, string]> = {
  EUR: ['1.08', '1.09', '1.11', '1.12', '1.14', '1.15'],
  RUB: ['0.0108', '0.0110', '0.0113', '0.0112', '0.0115', '0.0118'],
  KZT: ['0.00198', '0.00201', '0.00204', '0.00210', '0.00214', '0.00219'],
  BTC: ['62400', '68150', '64900', '71200', '69350', '74800'],
  USDT: ['1', '1', '1', '1', '1', '1'],
};

const PLANNED_USD = ['2060', '2060', '2110', '2110', '2190', '2190'] as const;
const COMMENTS: Partial<Record<number, string>> = { 3: 'Отпуск: билеты и две недели на островах' };

/** The sheet's twelve months, in euros, oldest first; dollars and roubles follow from one round rate each. */
const LEGACY_EUR = [
  '21400',
  '22950',
  '23800',
  '25600',
  '26150',
  '28300',
  '29900',
  '31450',
  '33100',
  '34200',
  '36800',
  '38600',
] as const;

const CLOSE_DAY = 12;

export type RecentEntry =
  | { kind: 'balance'; on: IsoDate; account: AccountKey; amount: string }
  | {
      kind: 'transfer';
      on: IsoDate;
      from: AccountKey;
      to: AccountKey;
      sent: string;
      received: string;
      note?: string;
    }
  | {
      kind: 'inflow';
      on: IsoDate;
      source: SourceKey;
      account: AccountKey;
      amount: string;
      credited: string;
      note?: string;
    };

const dayIn = (m: YearMonth, day: number): IsoDate => clampDay(m.year, m.month, day);

export function demoData(today: IsoDate) {
  const current = monthOf(today);
  const back = (n: number) => addMonths(current, -n);
  const ago = (days: number) => addDays(today, -days);
  const since = firstDayOf(back(19));

  const closes = PLANNED_USD.map((plannedOutgoUsd, i) => {
    const month = back(7 - i);
    return {
      month: monthKey(month),
      firstDay: firstDayOf(month),
      takenOn: dayIn(addMonths(month, 1), CLOSE_DAY),
      plannedOutgoUsd,
      comment: COMMENTS[i] ?? null,
      balances: Object.fromEntries(
        ACCOUNTS.map(({ key }) => [key, CLOSE_BALANCES[key][i]!]),
      ) as Record<AccountKey, string>,
      rates: Object.fromEntries(
        Object.entries(CLOSE_RATES).map(([code, values]) => [code, values[i]!]),
      ) as Record<RateCode, string>,
    };
  });

  const legacy = LEGACY_EUR.map((eur, i) => {
    const month = back(19 - i);
    const last = i === LEGACY_EUR.length - 1;
    return {
      month: monthKey(month),
      firstDay: firstDayOf(month),
      // The import knows the day only for the sheet's last row.
      takenOn: last ? dayIn(addMonths(month, 1), CLOSE_DAY) : null,
      totals: [
        ['EUR', eur],
        ['USD', new Decimal(eur).times('1.08').toFixed()],
        ['RUB', new Decimal(eur).times('100').toFixed()],
      ] as [string, string][],
    };
  });

  /** What arrived since the first close, not credited to an account: the balances already say it. */
  const inflows: { source: SourceKey; amount: string; receivedOn: IsoDate; note?: string }[] = [];
  for (let n = 7; n >= 0; n--) {
    const m = back(n);
    inflows.push(
      { source: 'rent', amount: '55000', receivedOn: dayIn(m, 3) },
      { source: 'job', amount: '1638', receivedOn: dayIn(m, 5) },
      { source: 'job', amount: '1638', receivedOn: dayIn(m, 20) },
    );
    if (n === 5 || n === 2)
      inflows.push({ source: 'freelance', amount: '620', receivedOn: dayIn(m, 17) });
  }
  inflows.push({
    source: 'other',
    amount: '140',
    receivedOn: dayIn(back(3), 24),
    note: 'Продал велосипед',
  });

  /** Since the last close, in the order they have to be written: a credit and a transfer must be the newest. */
  const recent: RecentEntry[] = [
    { kind: 'balance', on: ago(12), account: 'savings', amount: '13300' },
    { kind: 'balance', on: ago(12), account: 'deposit', amount: '1250000' },
    { kind: 'balance', on: ago(12), account: 'rubCard', amount: '86450' },
    { kind: 'balance', on: ago(12), account: 'tenge', amount: '640000' },
    { kind: 'balance', on: ago(12), account: 'broker', amount: '11480.55' },
    { kind: 'balance', on: ago(12), account: 'bitcoin', amount: '0.1845' },
    { kind: 'balance', on: ago(12), account: 'usdt', amount: '2969.40' },
    { kind: 'balance', on: ago(11), account: 'card', amount: '1104.37' },
    {
      kind: 'inflow',
      on: ago(6),
      source: 'freelance',
      account: 'card',
      amount: '850',
      credited: '731.40',
      note: 'Лендинг, вторая часть',
    },
    { kind: 'transfer', on: ago(4), from: 'card', to: 'savings', sent: '500', received: '500' },
    {
      kind: 'transfer',
      on: ago(3),
      from: 'card',
      to: 'usdt',
      sent: '200',
      received: '231.10',
      note: 'На Японию',
    },
    { kind: 'balance', on: ago(2), account: 'credit', amount: '-318.40' },
    { kind: 'balance', on: ago(1), account: 'card', amount: '1048.90' },
  ];

  const sources: { key: SourceKey; account?: AccountKey; input: IncomeSourceInput }[] = [
    {
      key: 'job',
      account: 'card',
      input: {
        name: 'Работа',
        grossAmount: '4200',
        currency: 'EUR',
        taxRate: '0.22',
        commissionRate: '0',
        payDays: [5, 20],
        isPrimary: true,
        activeFrom: since,
      },
    },
    {
      key: 'rent',
      account: 'rubCard',
      input: {
        name: 'Сдаю квартиру',
        grossAmount: '55000',
        currency: 'RUB',
        taxRate: '0',
        commissionRate: '0',
        payDays: [3],
        isPrimary: false,
        activeFrom: since,
      },
    },
    {
      key: 'freelance',
      input: {
        name: 'Фриланс',
        grossAmount: '400',
        currency: 'USD',
        taxRate: '0',
        commissionRate: '0.03',
        payDays: [],
        isPrimary: false,
        activeFrom: since,
      },
    },
    {
      key: 'other',
      input: {
        name: 'Прочее',
        grossAmount: '0',
        currency: 'EUR',
        taxRate: '0',
        commissionRate: '0',
        payDays: [],
        isPrimary: false,
        activeFrom: since,
      },
    },
  ];

  const expense = (
    categoryName: string,
    name: string,
    amount: string,
    currency: string,
    billingDay: number,
    isEssential = false,
    billingMonth?: number,
  ): ExpenseInput => ({
    categoryName,
    name,
    amount,
    currency,
    period: billingMonth === undefined ? 'monthly' : 'yearly',
    billingDay,
    ...(billingMonth === undefined ? {} : { billingMonth }),
    isEssential,
    activeFrom: since,
  });
  const expenses: ExpenseInput[] = [
    expense('Жильё', 'Аренда', '950', 'EUR', 1, true),
    expense('Жильё', 'Свет и вода', '85', 'EUR', 14, true),
    expense('Связь', 'Интернет', '32', 'EUR', 8, true),
    expense('Связь', 'Мобильный', '15', 'EUR', 12, true),
    expense('Подписки', 'Музыка', '10.99', 'USD', 18),
    expense('Подписки', 'Облако', '2.99', 'USD', 22),
    expense('Здоровье', 'Страховка', '540', 'EUR', 15, true, 3),
    expense('Здоровье', 'Спортзал', '35', 'EUR', 2),
  ];

  const budget = (name: string, monthlyLimit: string): BudgetInput => ({
    name,
    monthlyLimit,
    currency: 'EUR',
    activeFrom: since,
  });
  const budgets = [
    budget('Продукты', '400'),
    budget('Кафе и рестораны', '180'),
    budget('Такси', '60'),
    budget('Одежда', '100'),
  ];

  const goals: { key: GoalKey; input: GoalInput }[] = [
    {
      key: 'flat',
      input: {
        name: 'Первый взнос за квартиру',
        icon: '🏡',
        color: 'teal',
        targetAmount: '60000',
        currency: 'EUR',
        targetDate: dayIn(addMonths(current, 18), 1),
      },
    },
    {
      key: 'trip',
      input: {
        name: 'Япония весной',
        icon: '🗻',
        color: 'pink',
        targetAmount: '6000',
        currency: 'USD',
        targetDate: dayIn(addMonths(current, 4), 1),
      },
    },
  ];

  const asset: { input: AssetInput; valuations: { value: string; valuedOn: IsoDate }[] } = {
    input: {
      name: 'Машина',
      icon: '🚗',
      color: 'orange',
      currency: 'EUR',
      countsInTotal: false,
      acquiredOn: dayIn(back(19), 10),
      purchasePrice: '14500',
    },
    valuations: [
      { value: '14500', valuedOn: dayIn(back(19), 10) },
      { value: '13200', valuedOn: dayIn(back(8), 10) },
      { value: '12400', valuedOn: dayIn(back(2), 10) },
    ],
  };

  return {
    today,
    since,
    profile: {
      displayName: 'Лев',
      defaultCurrency: 'EUR',
      reportingCurrencies: ['EUR', 'USD', 'RUB'],
    },
    currencies: ['KZT', 'BTC', 'USDT'],
    accounts: ACCOUNTS,
    closes,
    legacy,
    inflows: inflows.filter((i) => i.receivedOn <= today),
    recent,
    sources,
    expenses,
    budgets,
    goals,
    asset,
  };
}

export type DemoData = ReturnType<typeof demoData>;
export type { AccountKey, GoalKey, RateCode, SourceKey };
