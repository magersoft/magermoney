import { err, ok, type Result } from 'neverthrow';
import type { AccountKind, CardType } from '@magermoney/domain';
import type { NewAccount } from '../../src/modules/accounts/application/account-repository.js';
import { readAmount } from './numbers.js';

export class ImportError extends Error {}
export type MappedAccount = NewAccount & { balance: string };

export const COUNTRY_BY_NAME: Record<string, string> = {
  Россия: 'RU',
  Португалия: 'PT',
  Узбекистан: 'UZ',
  Казахстан: 'KZ',
  Грузия: 'GE',
  Кыргызстан: 'KG',
  Индонезия: 'ID',
  Египет: 'EG',
  Турция: 'TR',
  Армения: 'AM',
  Сербия: 'RS',
  Таиланд: 'TH',
  Вьетнам: 'VN',
  ОАЭ: 'AE',
  Crypto: 'XX',
  Cash: 'XX',
};
const NOTE_COLUMNS = [
  'Оплата',
  'Снятие',
  'Обслуживание',
  'Лимиты',
  'Именная',
  'Привилегии',
  'ApplePay',
  'NFC',
  'NFS',
  'Переводы',
  'СИМ',
  'Паспорт',
  'Подробности',
  'Бонусы',
];
/** "USD", "USDT", "1INCH": letters and digits, at least one letter. */
const CURRENCY_CODE = /^(?=.*[A-Z])[A-Z0-9]{2,10}$/;
const TIERS = new Set(['Classic', 'Gold', 'Platinum', 'Elite', 'Digital']);
const NETWORKS: Record<string, string> = { VISA: 'Visa', MASTERCARD: 'MasterCard', MIR: 'Mir' };

const clean = (s: string | undefined) => (s ?? '').trim();
const blank = (s: string) => s === '' || s === '-' || s === '—';
/** Flags may arrive as mojibake; keep letters only and match the name. */
const countryName = (cell: string) => cell.replace(/[^A-Za-zА-Яа-яЁё ]/g, '').trim();

function kindOf(
  name: string,
  type: string,
  country: string,
  isCrypto: boolean,
): { kind: AccountKind; tier: string | null } {
  if (TIERS.has(type)) return { kind: 'card', tier: type };
  if (country === 'Cash') return { kind: 'cash', tier: null };
  if (/Вклад/i.test(name)) return { kind: 'deposit', tier: null };
  if (type === 'Investing') return { kind: isCrypto ? 'crypto_wallet' : 'broker', tier: null };
  if (country === 'Crypto') return { kind: 'crypto_wallet', tier: null };
  return { kind: 'bank_account', tier: null };
}

/**
 * Groups rows under one provider: strips a trailing " Вклад"/" Инвест" account-type
 * word and/or a trailing " <currency>" (the row's own `Валюта`, matched case-sensitively,
 * never a fixed list) so "Demo Bank USD", "Demo Bank EUR" and "Demo Bank Вклад" all
 * report `bank: "Demo Bank"`. Cash rows keep their full name as the bank.
 */
function bankName(name: string, kind: AccountKind, currency: string): string {
  if (kind === 'cash') return name;
  const escapedCurrency = currency.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return name.replace(/\s+(Вклад|Инвест)$/i, '').replace(new RegExp(`\\s+${escapedCurrency}$`), '');
}

export function mapAccounts(
  rows: string[][],
  opts: { known: Set<string> },
): Result<MappedAccount[], ImportError> {
  const header = rows[0]?.map(clean) ?? [];
  const col = (name: string) => header.indexOf(name);
  const need = ['Название банка', 'Страна', 'Сумма', 'Валюта', 'Тип'].filter((n) => col(n) < 0);
  if (need.length > 0) return err(new ImportError(`Missing columns: ${need.join(', ')}`));

  const out: MappedAccount[] = [];
  for (const [i, raw] of rows.slice(1).entries()) {
    const cell = (name: string) => clean(raw[col(name)]);
    const name = cell('Название банка');
    if (name === '') continue; // totals row
    const rawCountry = countryName(cell('Страна'));
    const country = COUNTRY_BY_NAME[rawCountry];
    if (!country) return err(new ImportError(`Row ${i + 2}: unknown country "${rawCountry}"`));
    const currency = cell('Валюта');
    if (!opts.known.has(currency))
      return err(
        new ImportError(
          // Quoted only when it looks like a code: a shifted paste puts the balance here.
          CURRENCY_CODE.test(currency)
            ? `Row ${i + 2}: unknown currency ${currency}; add it to the currencies table first`
            : `Row ${i + 2}: Валюта is not a currency code`,
        ),
      );
    // Never the cell in the message: it holds an amount, or something meant as one.
    const amount = readAmount(cell('Сумма'));
    if (amount.isErr()) return err(new ImportError(`Row ${i + 2}: Сумма is not an amount`));
    if (amount.value === null) return err(new ImportError(`Row ${i + 2}: Сумма is empty`));
    const balance = amount.value;
    const { kind, tier } = kindOf(
      name,
      cell('Тип'),
      rawCountry,
      country === 'XX' && rawCountry === 'Crypto',
    );
    const isCard = kind === 'card';
    const bin = cell('BIN Type').toUpperCase();
    const expires = cell('Срок действия');
    const m = /^(\d{2})\/(\d{2})$/.exec(expires);
    const cardExpires = isCard && m ? lastDayOfMonth(2000 + Number(m[2]), Number(m[1])) : null;
    const last4 = cell('Номер карты').replace(/\D/g, '').slice(-4);
    const noteLines = NOTE_COLUMNS.filter((c) => col(c) >= 0 && !blank(cell(c))).map(
      (c) => `- ${c === 'NFS' ? 'NFC' : c}: ${cell(c)}`,
    );
    out.push({
      name,
      bank: bankName(name, kind, currency),
      country,
      currency,
      kind,
      cardType: isCard
        ? ((bin === 'CREDIT' ? 'credit' : bin === 'DEBIT' ? 'debit' : null) as CardType | null)
        : null,
      isSpending: false,
      isPinned: false,
      cardLast4: isCard && /^\d{4}$/.test(last4) ? last4 : null,
      cardNetwork: isCard
        ? (NETWORKS[cell('Платежная система').toUpperCase()] ?? (cell('Платежная система') || null))
        : null,
      cardTier: isCard ? tier : null,
      cardExpires,
      /* The spreadsheet has no colours; an imported account wears its currency's. */
      colorway: null,
      note: noteLines.length > 0 ? noteLines.join('\n') : null,
      sortOrder: out.length,
      balance,
    });
  }
  // Two accounts of one bank in one currency get a suffix so the list can tell them apart.
  // The dedup key is name+currency, not bank+currency: rows with a different name need no suffix.
  const key = (a: MappedAccount) => `${a.name}|${a.currency}`;
  const counts = new Map<string, number>();
  for (const a of out) counts.set(key(a), (counts.get(key(a)) ?? 0) + 1);
  for (const a of out)
    if ((counts.get(key(a)) ?? 0) > 1)
      a.name = `${a.name} · ${a.cardTier ?? (a.kind === 'card' ? 'Card' : 'Account')}`;
  // Names must be unique for display; number any that still collide, in row order.
  const seen = new Map<string, number>();
  for (const a of out) {
    const n = (seen.get(a.name) ?? 0) + 1;
    seen.set(a.name, n);
    if (n > 1) a.name = `${a.name} ${n}`;
  }
  return ok(out);
}

function lastDayOfMonth(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month, 0));
  return d.toISOString().slice(0, 10);
}
