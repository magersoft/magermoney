import type { AccountDto } from '@magermoney/contracts';
import { BANK_FILLS, GRAPHITE, cardFill, type CardFill } from '@magermoney/ui';

import { brand } from './brand';

type Entry = Pick<AccountDto, 'id' | 'bank' | 'kind' | 'firstBalance' | 'colorway'>;
const key = (name: string) => name.trim().normalize('NFC').toLowerCase();
const before = <T extends number | string>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);
const time = (a: Entry) => (a.firstBalance ? Date.parse(a.firstBalance.createdAt) : Infinity);

/** The entire /accounts answer, including the archive. No filters or amount ordering. */
export function bankColours(accounts: readonly Entry[]) {
  const first = new Map<string, Entry>();
  for (const a of accounts) {
    const name = key(a.bank);
    const other = first.get(name);
    if (name && (!other || (before(time(a), time(other)) || before(a.id, other.id)) < 0))
      first.set(name, a);
  }
  const colours = new Map<string, CardFill>();
  let next = 0;
  const nextFill = () => BANK_FILLS[next % BANK_FILLS.length]!;
  for (const [name, a] of [...first].sort(
    // Imports share one timestamp. The account id survives a bank rename.
    // A new, undated account has no real id yet, so the form can only use the name.
    ([x, a], [y, b]) =>
      before(time(a), time(b)) || (a.firstBalance ? before(a.id, b.id) : before(x, y)),
  )) {
    // A brand still occupies its old slot. Recognising a new name must
    // never move the banks that came after it.
    colours.set(name, a.kind === 'cash' ? GRAPHITE : (brand(name) ?? nextFill()));
    if (a.kind !== 'cash') next++;
  }
  function bank(name: string, kind?: Entry['kind']): CardFill {
    return (
      colours.get(key(name)) ??
      (kind === 'cash' || !name.trim() ? GRAPHITE : (brand(name) ?? nextFill()))
    );
  }
  const byId = new Map(accounts.map((a) => [a.id, cardFill(bank(a.bank), a.colorway)]));
  return { bank, account: (id: string) => byId.get(id) ?? GRAPHITE };
}
