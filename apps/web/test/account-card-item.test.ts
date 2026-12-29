import { describe, expect, it } from 'vitest';

import { ACCOUNT_COLORWAYS } from '@magermoney/domain';
import { ACCOUNT_COLORWAYS as UI_COLORWAYS } from '@magermoney/ui';
import { cardExpiry } from '../src/modules/accounts/domain/account-card';

/*
 * The colours are declared twice — canonically in the domain, and again in the
 * design system, which may not import it. Two lists that drift would paint a
 * card in a colour the picker cannot offer, or offer one the API refuses.
 */
describe('the colour list', () => {
  it('says the same thing in the domain and in the design system', () => {
    expect([...UI_COLORWAYS]).toEqual([...ACCOUNT_COLORWAYS]);
  });
});

describe('cardExpiry', () => {
  it('embosses a stored date the way a card wears it', () => {
    expect(cardExpiry('2025-04-30')).toBe('04/25');
  });

  it('says nothing when there is no date', () => {
    expect(cardExpiry(null)).toBeNull();
  });
});
