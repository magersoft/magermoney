import { describe, expect, it } from 'vitest';
import { sharedSymbols } from '../src/shared/money/shared-symbols.js';

describe('which currencies need their code beside the amount', () => {
  it('marks both sides of a pair that share a sign, and nobody else', () => {
    const shared = sharedSymbols(['USD', 'CAD', 'EUR', 'RUB'], 'ru');
    expect(['USD', 'CAD', 'EUR', 'RUB'].filter(shared)).toEqual(['USD', 'CAD']);
  });

  it('does not take one currency met twice for a pair', () => {
    expect(sharedSymbols(['USD', 'USD', 'EUR'], 'en')('USD')).toBe(false);
  });

  it('never pairs the currencies without a sign: their code already leads', () => {
    const shared = sharedSymbols(['BTC', 'USDT', 'ETH'], 'ru');
    expect(['BTC', 'USDT', 'ETH'].some(shared)).toBe(false);
  });
});
