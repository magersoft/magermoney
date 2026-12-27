import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { holdsCardNumber, maskCardNumber } from '../src/index.js';

describe('a card number in a free text', () => {
  it.each(['411111111234', '4111 1111 1111 1234', 'Visa 4111-1111-1111-1234 Gold'])(
    'is found in «%s»',
    (text) => expect(holdsCardNumber(text)).toBe(true),
  );

  it.each(['', 'Visa', 'Visa Gold 2024 v12', 'Мир 4111 1111 123'])('is not found in «%s»', (text) =>
    expect(holdsCardNumber(text)).toBe(false),
  );

  it('is shown by its last four digits, with the words around it', () => {
    expect(maskCardNumber('Visa 4111 1111 1111 1234')).toBe('Visa •• 1234');
    expect(maskCardNumber('4111-1111-1111-1234 Gold')).toBe('•• 1234 Gold');
    expect(maskCardNumber('Visa Gold 2024 v12')).toBe('Visa Gold 2024 v12');
  });

  it('never leaves a masked text that would be refused', () => {
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom(...'0123456789 -\nV') }), (text) => {
        expect(holdsCardNumber(maskCardNumber(text))).toBe(false);
      }),
    );
  });
});
