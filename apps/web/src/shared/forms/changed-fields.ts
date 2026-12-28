import { AMOUNT_MASK, amountsHidden } from '@magermoney/ui';
import { Decimal, sameValue } from '@magermoney/domain';
import { formatDateTime, formatDay, type DateLocale } from '@/shared/dates/format';
import { formatMoney, formatRate } from '@/shared/money/format';

/**
 * What an edit ran into: the record as it is now, what is written over it if the person
 * keeps theirs, in which fields the two part, and which of them they have to enter again.
 */
export interface Changed {
  now: object | null;
  mine: object;
  fields: readonly string[];
  again?: readonly string[];
}

type Fields = Record<string, unknown>;
/** An amount with the currency it is kept in, or words. */
export type Said = string | { value: string; code: string };
/**
 * What only the screen knows about a value: the name behind an id, the currency
 * of an amount whose record does not have one. `undefined` where it does not either.
 */
export type Say = (field: string, record: Fields) => Said | undefined;

export interface ChangedRow {
  label: string;
  now: ChangedValue;
  mine: ChangedValue;
}
/** `code` is there for an amount: it is heard as one, and hidden with the others. */
export interface ChangedValue {
  text: string;
  code?: string;
}

type Kind = 'amount' | 'rate' | 'percent' | 'date' | 'moment' | 'note' | 'days' | 'month' | 'plain';
const KINDS: Readonly<Record<string, Kind>> = {
  amount: 'amount',
  targetAmount: 'amount',
  monthlyLimit: 'amount',
  grossAmount: 'amount',
  purchasePrice: 'amount',
  creditedAmount: 'amount',
  amountSent: 'amount',
  amountReceived: 'amount',
  fee: 'amount',
  value: 'rate',
  realisedRateToUsd: 'rate',
  taxRate: 'percent',
  commissionRate: 'percent',
  targetDate: 'date',
  acquiredOn: 'date',
  valuedOn: 'date',
  receivedOn: 'date',
  activeFrom: 'date',
  activeTo: 'date',
  cardExpires: 'date',
  occurredAt: 'moment',
  recordedAt: 'moment',
  achievedAt: 'moment',
  note: 'note',
  comment: 'note',
  payDays: 'days',
  billingMonth: 'month',
};
/** What each field is called where it is written. The rest are under `form.changed.field`. */
const LABELS: Readonly<Record<string, string>> = {
  name: 'accounts.form.name',
  displayName: 'settings.displayName.label',
  bank: 'accounts.form.bank',
  country: 'accounts.form.country',
  currency: 'accounts.form.currency',
  kind: 'accounts.form.kind',
  isSpending: 'accounts.form.spending',
  isPinned: 'accounts.pinned',
  cardType: 'accounts.form.cardType',
  cardNetwork: 'accounts.form.cardNetwork',
  cardTier: 'accounts.form.cardTier',
  cardLast4: 'accounts.form.cardLast4',
  cardExpires: 'accounts.form.cardExpires',
  colorway: 'accounts.form.color',
  note: 'accounts.form.note',
  icon: 'marks.emoji',
  color: 'marks.color',
  countsInTotal: 'assets.form.counts',
  acquiredOn: 'assets.form.acquired',
  valuedOn: 'assets.valuedOnLabel',
  purchasePrice: 'assets.form.price',
  monthlyLimit: 'budgets.form.limit',
  activeFrom: 'budgets.form.activeFrom',
  activeTo: 'budgets.form.activeTo',
  categoryId: 'expenses.form.category',
  amount: 'expenses.form.amount',
  period: 'expenses.form.period',
  billingDay: 'expenses.form.billingDay',
  billingMonth: 'expenses.form.billingMonth',
  isEssential: 'expenses.form.essential',
  targetAmount: 'goals.form.target',
  targetDate: 'goals.form.by',
  grossAmount: 'income.form.gross',
  taxRate: 'income.form.tax',
  commissionRate: 'income.form.commission',
  payDays: 'income.form.payDays',
  isPrimary: 'income.form.primary',
  defaultAccountId: 'income.form.defaultAccount',
  accountId: 'accounts.balance.account',
  creditedAmount: 'inflows.credited',
  receivedOn: 'inflows.date',
  realisedRateToUsd: 'inflows.usdRate',
  amountSent: 'transfers.sent',
  amountReceived: 'transfers.received',
  fee: 'transfers.fee',
  occurredAt: 'transfers.occurredAt',
  recordedAt: 'accounts.balance.recordedAt',
  comment: 'close.result.comment',
  locale: 'settings.language.label',
  defaultCurrency: 'settings.display.label',
  reportingCurrencies: 'settings.display.label',
  avatarEmoji: 'settings.profile.avatar.emoji',
  avatarColor: 'settings.profile.avatar.color',
};
/** The answers of a short list, by where their words are. */
const ANSWERS: Readonly<Record<string, string>> = {
  kind: 'accounts.kind',
  cardType: 'accounts.cardType',
  colorway: 'accounts.colorway',
  color: 'marks.colors',
  avatarColor: 'settings.profile.avatar.colors',
  country: 'country',
  period: 'expenses.period',
  locale: 'settings.language',
};
const labelOf = (field: string) => LABELS[field] ?? `form.changed.field.${field}`;
/** What a transfer within one currency has cost. */
const feeOf = ({ amountSent, amountReceived }: Fields): string =>
  new Decimal(String(amountSent)).minus(String(amountReceived)).toFixed();
/** Two names of one field: a category is sent by either. */
const ALIAS: Readonly<Record<string, string>> = { categoryName: 'categoryId' };

/**
 * The rows of «it was changed elsewhere»: a value beside the person's own, each
 * written as the screens write it. A value nobody can name yet, for its list has
 * not come, is told as another one, and never by its id.
 */
export function changedRows(
  { now, mine, fields, again = [] }: Changed,
  { t, locale, say }: { t: (key: string) => string; locale: DateLocale; say?: Say | undefined },
): ChangedRow[] {
  const current = (now ?? {}) as Fields;
  const own = { ...current, ...mine } as Fields;
  /* What was sent less what arrived; nobody writes it down by itself. */
  if (fields.includes('fee')) own.fee = feeOf(own);
  const labels = new Set<string>();
  const shown = fields.filter((field) => {
    const name = ALIAS[field] ?? field;
    if (labels.has(name)) return false;
    labels.add(name);
    /* An amount says its currency itself. */
    return !(field === 'currency' && fields.some((f) => KINDS[f] === 'amount'));
  });
  /* Two amounts that part in the currency as well are told apart by the code, not by a symbol alone. */
  const showCode = current.currency !== own.currency;

  const valueOf = (field: string, record: Fields): ChangedValue => {
    const unnamed = { text: t(record === own ? 'form.changed.yours' : 'form.changed.other') };
    const said = say?.(field, record);
    if (typeof said === 'string') return { text: said };
    const value = said?.value ?? record[field];
    if (value === null || value === undefined || value === '')
      return field in record ? { text: t('form.changed.none') } : unnamed;
    if (typeof value === 'boolean') return { text: t(`form.changed.${value ? 'yes' : 'no'}`) };
    const text = String(value);
    switch (KINDS[field]) {
      case 'amount': {
        const code = said?.code ?? record.currency;
        if (typeof code !== 'string' || code === '') return unnamed;
        /* All of it: two amounts rounded to the same number would say nothing. */
        const places = new Decimal(text).decimalPlaces();
        const scale = places > 2 ? { scale: places } : {};
        return { text: formatMoney(text, code, locale, { showCode, ...scale }), code };
      }
      case 'rate':
        return { text: formatRate(new Decimal(text), locale), code: 'USD' };
      case 'percent':
        return {
          text: amountsHidden()
            ? AMOUNT_MASK
            : new Intl.NumberFormat(locale, {
                style: 'percent',
                maximumFractionDigits: 6,
              }).format(Number(text)),
        };
      case 'date':
        return { text: formatDay(text, locale) };
      case 'moment':
        return { text: formatDateTime(text, locale) };
      /* Free text may hold a sum. */
      case 'note':
        return { text: amountsHidden() ? AMOUNT_MASK : text };
      case 'days':
        return {
          text:
            (value as number[]).length > 0
              ? [...(value as number[])].join(', ')
              : t('form.changed.none'),
        };
      case 'month':
        return {
          text: new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(
            Date.UTC(2000, Number(text) - 1, 1),
          ),
        };
      default:
        if (ANSWERS[field]) return { text: t(`${ANSWERS[field]}.${text}`) };
        /* An id nobody has a name for. */
        if (/Id$/.test(field)) return unnamed;
        return { text: Array.isArray(value) ? value.join(', ') : text };
    }
  };
  /* One the person left alone is not theirs, though it has changed: it stays. */
  const stays = (field: string) =>
    now !== null &&
    sameValue(field, own[field], current[field]) &&
    !(KINDS[field] === 'amount' && own.currency !== current.currency) &&
    !(KINDS[field] && amountsHidden());
  const mineOf = (field: string): ChangedValue => {
    if (again.includes(field)) return { text: t('form.changed.again') };
    return stays(field) ? { text: t('form.changed.stays') } : valueOf(field, own);
  };
  return shown.map((field) => ({
    label: t(labelOf(ALIAS[field] ?? field)),
    now: now === null ? { text: t('form.changed.gone') } : valueOf(field, current),
    mine: mineOf(field),
  }));
}
