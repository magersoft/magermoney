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
  /** Money that comes or goes, for its colour. Nothing does where the amount is nought or hidden. */
  flow?: Flow;
}
type Flow = 'in' | 'out';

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
  balance: 'amount',
  value: 'rate',
  realisedRateToUsd: 'rate',
  taxRate: 'percent',
  commissionRate: 'percent',
  date: 'date',
  targetDate: 'date',
  acquiredOn: 'date',
  valuedOn: 'date',
  receivedOn: 'date',
  spentOn: 'date',
  activeFrom: 'date',
  activeTo: 'date',
  cardExpires: 'date',
  occurredAt: 'moment',
  recordedAt: 'moment',
  achievedAt: 'moment',
  note: 'note',
  comment: 'note',
  paidThrough: 'date',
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
  targetAmount: 'goals.form.target',
  targetRule: 'goals.mode',
  goalIds: 'goals.title',
  targetDate: 'goals.form.by',
  grossAmount: 'income.form.gross',
  taxRate: 'income.form.tax',
  commissionRate: 'income.form.commission',
  paidThrough: 'income.through',
  payDays: 'income.form.payDays',
  isPrimary: 'income.form.primary',
  separate: 'income.form.separate',
  defaultAccountId: 'income.form.defaultAccount',
  accountId: 'accounts.balance.account',
  creditedAmount: 'inflows.credited',
  receivedOn: 'inflows.date',
  spentOn: 'inflows.date',
  way: 'spends.form.way',
  budgetId: 'write.kind.budget',
  realisedRateToUsd: 'inflows.usdRate',
  balance: 'write.kind.balance',
  incomeSourceId: 'write.kind.source',
  fromAccountId: 'transfers.from',
  toAccountId: 'transfers.to',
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
  way: 'spends.way',
  locale: 'settings.language',
};
/** What an amount of this record does, as its row says it («Цвет суммы», direction.md). The rest lies, or is moved. */
const flowOf = (field: string, record: Fields): Flow | undefined => {
  if (field === 'grossAmount' || field === 'creditedAmount') return 'in';
  if (field !== 'amount') return undefined;
  if ('incomeSourceId' in record) return 'in';
  return 'period' in record || 'spentOn' in record ? 'out' : undefined;
};
const labelOf = (field: string) => LABELS[field] ?? `form.changed.field.${field}`;
/** What a transfer within one currency has cost. */
const feeOf = ({ amountSent, amountReceived }: Fields): string =>
  new Decimal(String(amountSent)).minus(String(amountReceived)).toFixed();
/** Two names of one field: a category is sent by either. */
const ALIAS: Readonly<Record<string, string>> = { categoryName: 'categoryId' };

interface Reader {
  t: (key: string) => string;
  locale: DateLocale;
  say?: Say | undefined;
}
/** Writes a value as the screens write it; `undefined` for one that nobody can name yet. */
const valuesBy =
  ({ t, locale, say, showCode }: Reader & { showCode: boolean }) =>
  (field: string, record: Fields): ChangedValue | undefined => {
    const said = say?.(field, record);
    if (typeof said === 'string') return { text: said };
    const value = said?.value ?? record[field];
    if (value === null || value === undefined || value === '')
      return field in record ? { text: t('form.changed.none') } : undefined;
    if (field === 'goalIds' && Array.isArray(value))
      return value.length ? undefined : { text: t('form.changed.none') };
    if (typeof value === 'boolean') return { text: t(`form.changed.${value ? 'yes' : 'no'}`) };
    const text = String(value);
    /* Whose amount it is only the screen knows; then it is one, whatever the field is elsewhere. */
    switch (said ? 'amount' : KINDS[field]) {
      case 'amount': {
        const code = said?.code ?? record.currency;
        if (typeof code !== 'string' || code === '') return undefined;
        /* All of it: two amounts rounded to the same number would say nothing. */
        const places = new Decimal(text).decimalPlaces();
        const scale = places > 2 ? { scale: places } : {};
        const flow = flowOf(field, record);
        const written = formatMoney(text, code, locale, {
          showCode,
          ...scale,
          ...(flow && { flow }),
        });
        const moves = flow && !amountsHidden() && !new Decimal(text).isZero();
        return { text: written, code, ...(moves && { flow }) };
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
        if (/Id$/.test(field)) return undefined;
        return { text: Array.isArray(value) ? value.join(', ') : text };
    }
  };

/**
 * The rows of «it was changed elsewhere»: a value beside the person's own, each
 * written as the screens write it. A value nobody can name yet, for its list has
 * not come, is told as another one, and never by its id.
 */
export function changedRows(
  { now, mine, fields, again = [] }: Changed,
  { t, locale, say, deletion = false }: Reader & { deletion?: boolean },
): ChangedRow[] {
  const current = (now ?? {}) as Fields;
  const own = { ...current, ...mine } as Fields;
  /* What was sent less what arrived; nobody writes it down by itself. */
  if (fields.includes('fee')) own.fee = feeOf(own);
  const labels = new Set<string>();
  const shown = fields.filter((field) => {
    // An older queued edit or a deletion may still include the retired flag.
    if (field === 'isEssential') return false;
    const name = ALIAS[field] ?? field;
    if (labels.has(name)) return false;
    labels.add(name);
    /* An amount says its currency itself. */
    return !(field === 'currency' && fields.some((f) => KINDS[f] === 'amount'));
  });
  /* Two amounts that part in the currency as well are told apart by the code, not by a symbol alone. */
  const showCode = current.currency !== own.currency;

  const read = valuesBy({ t, locale, say, showCode });
  const valueOf = (field: string, record: Fields) =>
    read(field, record) ?? {
      text: t(record === own && !deletion ? 'form.changed.yours' : 'form.changed.other'),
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

/** A field of a record that is to be deleted, and what it was when the person first asked. */
export interface RecordRow {
  label: string;
  now: ChangedValue;
  was?: ChangedValue;
}

/**
 * What a record is known by in the question about deleting it: the fields the screen
 * names, and whatever was changed since the person saw it, with the value it had. What
 * is empty or cannot be named yet is left out, unless it is what has changed.
 */
export function recordRows(
  record: object,
  names: readonly string[],
  changed: Changed | undefined,
  { labels = {}, ...reader }: Reader & { labels?: Readonly<Record<string, string>> | undefined },
): RecordRow[] {
  const now = record as Fields;
  const old = { ...now, ...changed?.mine } as Fields;
  const read = valuesBy({ ...reader, showCode: now.currency !== old.currency });
  const parts = changed?.fields ?? [];
  const other = { text: reader.t('form.changed.other') };
  return [...new Set([...names, ...parts])].flatMap((field): RecordRow[] => {
    /* An amount says its currency itself. */
    if (field === 'currency' && names.some((name) => KINDS[name] === 'amount')) return [];
    const label = reader.t(labels[field] ?? labelOf(field));
    const value = read(field, now);
    if (parts.includes(field))
      return [{ label, now: value ?? other, was: read(field, old) ?? other }];
    return value && now[field] !== null && now[field] !== '' ? [{ label, now: value }] : [];
  });
}
