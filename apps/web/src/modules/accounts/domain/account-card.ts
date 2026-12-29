import type { AccountDto } from '@magermoney/contracts';
/**
 * `YYYY-MM-DD` as the `MM/YY` a card is embossed with. The date arithmetic in
 * this app lives in `packages/domain/src/calendar.ts`, but this is not
 * arithmetic — it is two slices of a string that is an IsoDate by contract.
 */
export function cardExpiry(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const [year, month] = isoDate.split('-');
  return year && month ? `${month}/${year.slice(2)}` : null;
}

/**
 * The foot of an account that is not a payment card: where the money is kept.
 * The bank and the country, which is the only identity such an account has —
 * account numbers are deliberately not stored.
 */
export function accountReference(dto: Pick<AccountDto, 'bank' | 'country'>): string {
  return `${dto.bank} · ${dto.country}`;
}
