import { afterEach, describe, expect, it } from 'vitest';
import { CurrencyRegistry, Money } from '@magermoney/domain';
import { wholeLockup } from '../src/shared/money/whole.js';
import { amountsSwitch } from './fixtures/hidden-amounts.js';

const registry = CurrencyRegistry.sample();
const of = (amount: string, code = 'USD') =>
  wholeLockup(Money.of(amount, registry.get(code)._unsafeUnwrap()));

describe('an amount beside the main figure', () => {
  afterEach(() => amountsSwitch(false));

  it('has no cents, rounded as money is', () => {
    expect(of('22.33')).toEqual({ amount: '22', code: 'USD', scale: 0 });
    expect(of('22.5').amount).toBe('23');
    expect(of('-22.5').amount).toBe('-23');
    expect(of('0')).toEqual({ amount: '0', code: 'USD', scale: 0 });
  });

  it('keeps them where they are all there is, and every place of a coin', () => {
    expect(of('0.4')).toEqual({ amount: '0.4', code: 'USD', scale: 2 });
    expect(of('0.0125', 'BTC')).toEqual({ amount: '0.0125', code: 'BTC', scale: 8 });
  });

  it('is written alike whatever it is while amounts are hidden', () => {
    amountsSwitch(true);
    expect(of('0.4').scale).toBe(of('2200').scale);
  });
});
