import { describe, expect, it } from 'vitest';
import {
  CreateAccountInputSchema,
  CreateTransferInputSchema,
  CursorQuerySchema,
  UpdateAccountInputSchema,
} from '../src/index.js';

const base = {
  name: 'Alfa',
  bank: 'Alfa',
  country: 'RU',
  currency: 'RUB',
  kind: 'bank_account',
  isSpending: true,
};

describe('account contracts', () => {
  it('accepts a plain account with an opening balance', () => {
    expect(
      CreateAccountInputSchema.safeParse({ ...base, openingBalance: { amount: '14577.45' } })
        .success,
    ).toBe(true);
  });
  it('rejects card fields on a non-card', () => {
    const r = CreateAccountInputSchema.safeParse({ ...base, cardLast4: '5520' });
    expect(r.success).toBe(false);
  });
  it('accepts card fields on a card and lower-case country is rejected', () => {
    expect(
      CreateAccountInputSchema.safeParse({
        ...base,
        kind: 'card',
        cardType: 'debit',
        cardLast4: '5520',
        cardExpires: '2027-07-31',
      }).success,
    ).toBe(true);
    expect(CreateAccountInputSchema.safeParse({ ...base, country: 'ru' }).success).toBe(false);
  });
  it('a partial update may carry card fields only together with kind=card', () => {
    expect(UpdateAccountInputSchema.safeParse({ name: 'New' }).success).toBe(true);
    expect(UpdateAccountInputSchema.safeParse({ cardLast4: '1234' }).success).toBe(false);
    expect(UpdateAccountInputSchema.safeParse({ kind: 'card', cardLast4: '1234' }).success).toBe(
      true,
    );
  });
  it('a partial update omitting isSpending should not inject a default', () => {
    expect(UpdateAccountInputSchema.parse({ name: 'New' })).toEqual({ name: 'New' });
  });
  it('a creation omitting isSpending should default to false', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { isSpending, ...baseWithoutSpending } = base;
    expect(CreateAccountInputSchema.parse(baseWithoutSpending).isSpending).toBe(false);
  });
  /*
   * Creation has no opinion about Home — the star on the account's own screen
   * does — so an omitted `isPinned` stays omitted rather than being answered
   * with a `false` the caller never sent.
   */
  it('a creation leaves isPinned unanswered when it is not sent', () => {
    expect(CreateAccountInputSchema.parse(base)).not.toHaveProperty('isPinned');
    expect(CreateAccountInputSchema.parse({ ...base, isPinned: true }).isPinned).toBe(true);
  });
  it('a partial update carries isPinned only when it is sent', () => {
    expect(UpdateAccountInputSchema.parse({ name: 'New' })).toEqual({ name: 'New' });
    expect(UpdateAccountInputSchema.parse({ isPinned: true })).toEqual({ isPinned: true });
  });
  it('coerces the list limit and caps it', () => {
    expect(CursorQuerySchema.parse({}).limit).toBe(50);
    expect(CursorQuerySchema.parse({ limit: '20' }).limit).toBe(20);
    expect(CursorQuerySchema.safeParse({ limit: '500' }).success).toBe(false);
  });
});

describe('a card in an account', () => {
  const card = (fields: object) =>
    UpdateAccountInputSchema.safeParse({ kind: 'card', ...fields }).success;

  it.each(['cardLast4', 'cardNetwork', 'cardTier'])('takes no whole number in %s', (field) => {
    expect(card({ [field]: '4111111111111234' })).toBe(false);
    expect(card({ [field]: '4111 1111-1111 1234' })).toBe(false);
  });

  it('takes a network and a tier with a year in them', () => {
    expect(card({ cardNetwork: 'Visa', cardTier: 'Platinum 2026' })).toBe(true);
    expect(card({ cardNetwork: 'Visa Gold 2024 v12' })).toBe(true);
    expect(card({ cardNetwork: null, cardTier: null })).toBe(true);
  });
});

describe('transfer contracts', () => {
  const ids = {
    fromAccountId: '11111111-1111-4111-8111-111111111111',
    toAccountId: '22222222-2222-4222-8222-222222222222',
  };
  it('accepts sent only (same currency decided server-side)', () => {
    expect(CreateTransferInputSchema.safeParse({ ...ids, amountSent: '100' }).success).toBe(true);
  });
  it('rejects non-decimal amounts', () => {
    expect(CreateTransferInputSchema.safeParse({ ...ids, amountSent: '1,5' }).success).toBe(false);
  });
});
