import { Decimal, sameValue } from '@magermoney/domain';
import type { Conflict, EditContext, Fields } from './edits';

/**
 * What to do with an edit of a record that was changed since the person saw it
 * (ADR 0031). Fetched with the first refusal: a start does not need it.
 *
 * The app makes no record that nobody has entered. Where two edits touch what is one
 * answer, it asks, shows all of it that parts, and then sends what it has shown.
 */

/**
 * Fields that are one answer. A number means nothing without what it was typed for:
 * its currency, its period. So the one the person left alone goes with the one they
 * changed, as it stood in front of them, and the question shows both.
 */
const TOGETHER: readonly (readonly string[])[] = [
  ['amount', 'currency', 'period'],
  ['targetAmount', 'currency', 'targetRule'],
  ['monthlyLimit', 'currency'],
  ['grossAmount', 'currency'],
  ['paidThrough', 'payDays'],
  ['separate', 'isPrimary', 'defaultAccountId'],
  ['purchasePrice', 'currency'],
  /* Whether it had been taken is asked about that day, and the day decides it (ADR 0040). */
  ['spentOn', 'way'],
  ['period', 'billingDay', 'billingMonth'],
  /* Each of a card's fields is of a card; one of them has nothing to do with another. */
  ['kind', 'cardType'],
  ['kind', 'cardNetwork'],
  ['kind', 'cardTier'],
  ['kind', 'cardLast4'],
  ['kind', 'cardExpires'],
];
/** One field under two names, and only one of them is ever sent. */
const ALIAS = ['categoryId', 'categoryName'];
/**
 * Fields that are one answer too, but each is a fact of its own: what left and what
 * arrived. The one the person left alone is not theirs, and stays as it is now.
 */
const APART: Readonly<Record<string, { fields: readonly string[]; settle: Settle }>> = {
  transfers: { fields: ['amountSent', 'amountReceived', 'fee'], settle: transfer },
  inflows: {
    fields: ['amount', 'currency', 'accountId', 'creditedAmount'],
    settle: inflow,
  },
  profile: { fields: ['reportingCurrencies', 'defaultCurrency'], settle: currencies },
};

/** What the person's fields come to over the record as it is `now`. `live` is all they sent, `own` what they changed. */
type Settle = (
  own: Fields,
  records: { live: Fields; seen: Fields; now: Fields },
) => { mine: Fields; fields: string[]; again?: string[] };

export function weigh(
  { record, known, seen, answered, passed }: EditContext,
  sent: Fields,
  now: Fields | null,
): Conflict {
  if (now === null) return { mine: sent, rest: {}, fields: Object.keys(sent), again: [] };
  const { apart, matesOf } = groupsOf(record);
  const live = pick(sent, (field) => !passed.has(field));
  const changed = pick(live, (field) => !sameValue(field, live[field], seen[field]));
  /* A form sends whole groups, and what is in them as it was is not the person's change.
     With nothing else in the edit it is: they have said so on purpose. */
  const own = Object.keys(changed).length > 0 ? changed : live;
  const states = [...known, ...leftBy({ record, known, answered })];

  const mine: Fields = {};
  const rest: Fields = {};
  const fields = new Set<string>();
  const again: string[] = [];
  const settled = new Set<string>();
  for (const field of Object.keys(own)) {
    if (settled.has(field)) continue;
    const group = matesOf(field).filter((f) => f in sent || f in seen);
    const reads = (as: Fields) => group.every((f) => !(f in as) || sameValue(f, as[f], now[f]));
    if (reads({ ...seen, ...sent })) continue;
    if (states.some(reads)) {
      for (const f of group) if (f in live) mine[f] = rest[f] = live[f];
      continue;
    }
    if (apart?.fields.includes(field)) {
      const outcome = apart.settle(
        pick(own, (f) => apart.fields.includes(f)),
        { live, seen, now },
      );
      for (const f of apart.fields) settled.add(f);
      const same = Object.entries(outcome.mine).every(([f, value]) => sameValue(f, value, now[f]));
      /* The other one has written the very same: there is nothing to choose between. */
      if (same && !outcome.again?.length) continue;
      Object.assign(mine, outcome.mine);
      again.push(...(outcome.again ?? []));
      for (const f of outcome.fields) fields.add(f);
      continue;
    }
    /* All that goes with it and is not so any more, and what goes with that. */
    const ways = [field];
    for (const f of ways) {
      if (settled.has(f)) continue;
      settled.add(f);
      const value = f in live ? live[f] : seen[f];
      const parts = !sameValue(f, value, now[f]);
      if (parts) {
        mine[f] = value;
        fields.add(f);
      }
      if (parts || f === field)
        ways.push(...matesOf(f).filter((m) => m in seen && !ALIAS.includes(m) && !passed.has(m)));
    }
  }
  for (const f of fields) delete rest[f];
  return { mine, rest, fields: [...fields], again };
}

/** Which fields of this kind of record are one answer with which. */
function groupsOf(record: string) {
  const apart = APART[record.split('/')[0]!];
  const matesOf = (field: string): string[] => {
    if (apart?.fields.includes(field)) return [...apart.fields];
    const groups = [...TOGETHER, ALIAS].filter((group) => group.includes(field));
    return [...new Set([field, ...groups.flat()])];
  };
  return { apart, matesOf };
}

/** What earlier edits of theirs have made of their fields: the server works some out itself. */
const leftBy = ({ record, known, answered }: Pick<EditContext, 'record' | 'known' | 'answered'>) =>
  answered.map(({ input, answer }) => {
    const its = Object.keys(input).flatMap(groupsOf(record).matesOf);
    return { ...known[0], ...pick(answer, (field) => its.includes(field)) };
  });

/**
 * What nobody enters: the server works it out, or it is about another record, or it says
 * which record this is. A field that is not here needs a word in `changed-fields.ts`.
 */
const NOT_ENTERED = new Set([
  'id',
  'version',
  'versionWithAmount',
  'sortOrder',
  'isEssential', // Only older clients can change this flag (ADR 0038).
  'balanceRecordedAt',
  'balanceDeclaredAt',
  'firstBalance',
  'createdAt',
  'fee',
  'netMonthly',
  'realisedRate',
  'origin',
  'transferId',
  'inflowId',
  'assetId',
  'base',
  'quote',
  'source',
  'date',
  // What the Spends of an account, a balance or a budget come to, and what one took (ADR 0040).
  'hasSpends',
  'spends',
  'current',
  'stated',
  'bySpend',
  'spendId',
  'spent',
  'fell',
  'way',
  'accountAmount',
  'budgetAmount',
  'knownAt',
  'updatedAt',
]);
const AMOUNTS = ['amount', 'targetAmount', 'monthlyLimit', 'grossAmount', 'purchasePrice', 'value'];

/**
 * What of a record is not as the person saw it when they decided to delete it, nor as
 * their own edits have left it. None, and there is nothing to ask about.
 */
export function partsSince({ record, known, seen, answered }: EditContext, now: Fields): string[] {
  const states = [
    ...known,
    ...leftBy({ record, known, answered }),
    ...answered.flatMap(({ answer, alone }) => (alone ? [answer] : [])),
  ];
  const parts = Object.keys(seen).filter(
    (f) =>
      f in now &&
      !NOT_ENTERED.has(f) &&
      !states.some((state) => f in state && sameValue(f, state[f], now[f])),
  );
  /* The same number in another currency is another amount. */
  if (parts.includes('currency'))
    parts.push(...AMOUNTS.filter((f) => typeof seen[f] === 'string' && !parts.includes(f)));
  return parts;
}

const pick = (from: Fields, wanted: (field: string) => boolean): Fields =>
  Object.fromEntries(Object.entries(from).filter(([field]) => wanted(field)));
/** Where the person's and the present one part, or the present one is not what they saw. */
const parting = (names: readonly string[], mine: Fields, { seen, now }: Records) =>
  names.filter(
    (f) => (f in mine && !sameValue(f, mine[f], now[f])) || !sameValue(f, seen[f], now[f]),
  );
type Records = { live: Fields; seen: Fields; now: Fields };

/**
 * What left and what arrived. Within one currency the two are told as what was sent
 * and the fee, and the fee they left alone stays the present one.
 */
function transfer(own: Fields, records: Records): ReturnType<Settle> {
  const { live, seen, now } = records;
  if (typeof now.fee !== 'string')
    return { mine: own, fields: parting(['amountSent', 'amountReceived'], own, records) };
  const sent = String(own.amountSent ?? now.amountSent);
  const fee =
    'amountReceived' in own
      ? new Decimal(String(live.amountSent ?? seen.amountSent))
          .minus(String(own.amountReceived))
          .toFixed()
      : now.fee;
  return {
    mine: { amountSent: sent, amountReceived: new Decimal(sent).minus(fee).toFixed() },
    fields: parting(['amountSent', 'fee'], { amountSent: sent, fee }, records),
  };
}

/**
 * An amount, the account it went to, and what landed there in the money of that
 * account. Typed for one account, it says nothing of another.
 */
function inflow(own: Fields, records: Records): ReturnType<Settle> {
  const { seen, now } = records;
  const chosen = 'accountId' in own;
  const moved = !chosen && now.accountId !== seen.accountId;
  /* The rate is there when the account is kept in another currency than the money came in. */
  const across = (now.realisedRate ?? null) !== null;
  const { creditedAmount, ...mine } = own;
  if (moved) {
    const again = across || creditedAmount !== undefined ? ['creditedAmount'] : [];
    return { mine, fields: [...parting(['amount', 'accountId'], mine, records), ...again], again };
  }
  if (creditedAmount !== undefined) mine.creditedAmount = creditedAmount;
  /* The server does not work it out, so the present one goes along with a new amount. */
  else if (!chosen && across) mine.creditedAmount = now.creditedAmount;
  const told = ['amount', 'accountId', ...('creditedAmount' in mine ? ['creditedAmount'] : [])];
  return { mine, fields: parting(told, mine, records) };
}

/** The list of the switch and the main one, which is always in it. */
function currencies(own: Fields, records: Records): ReturnType<Settle> {
  const { live, seen, now } = records;
  const mine = { ...own };
  const list = (mine.reportingCurrencies ?? now.reportingCurrencies) as unknown[];
  const main = mine.defaultCurrency ?? now.defaultCurrency;
  if (Array.isArray(list) && !list.includes(main)) {
    /* Then it is all as they had it in front of them. */
    for (const f of ['reportingCurrencies', 'defaultCurrency'])
      if (!(f in mine)) mine[f] = f in live ? live[f] : seen[f];
  }
  return { mine, fields: parting(['reportingCurrencies', 'defaultCurrency'], mine, records) };
}
