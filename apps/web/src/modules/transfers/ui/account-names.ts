import type { AccountDto } from '@magermoney/contracts';

type Side = Pick<AccountDto, 'id' | 'name' | 'bank' | 'cardLast4'>;

/** The list and the edit sheet identify an account even when balances are hidden. */
export function accountNames(accounts: readonly Side[]) {
  const names = new Map<string, string>();
  for (const { id, name, bank, cardLast4 } of accounts) {
    const peers = accounts.filter((other) => other.id !== id && other.name === name);
    const label = [name];
    if (peers.length) label.push(bank);
    if (cardLast4 && peers.some((other) => other.bank === bank)) label.push(cardLast4);
    names.set(id, label.join(' · '));
  }
  return names;
}
