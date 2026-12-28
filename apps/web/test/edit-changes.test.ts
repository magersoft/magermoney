import { describe, expect, it } from 'vitest';
import { inflowChanges } from '../src/modules/income/application/inflow-changes.js';
import { transferChanges } from '../src/modules/transfers/application/transfer-changes.js';
import { inflowDto } from './fixtures/income.js';

/**
 * The last line of defence for money already written down: whatever a sheet
 * thinks of an old list of accounts, an edit carries only what was changed.
 */

const EUR = '44444444-4444-4444-8444-444444444444';
const USD = '33333333-3333-4333-8333-333333333333';

describe('an edited inflow', () => {
  const before = { ...inflowDto, accountId: EUR, creditedAmount: '98' };
  const same = {
    amount: '500',
    accountId: undefined,
    creditedAmount: undefined,
    receivedOn: undefined,
    realisedRateToUsd: null,
    note: null,
  };

  it('says nothing of an account nobody touched, known or not', () => {
    expect(inflowChanges(before, { ...same, amount: '600' })).toEqual({ amount: '600' });
    expect(inflowChanges(before, { ...same, amount: '600', creditedAmount: '98' })).toEqual({
      amount: '600',
      creditedAmount: '98',
    });
  });

  it('is empty when nothing was changed', () => {
    expect(inflowChanges(before, { ...same, accountId: EUR, creditedAmount: '98' })).toEqual({});
  });

  it('takes the money off the account, or to another one, only when that was chosen', () => {
    expect(inflowChanges(before, { ...same, accountId: null })).toEqual({ accountId: null });
    expect(inflowChanges(before, { ...same, accountId: USD })).toEqual({ accountId: USD });
  });

  it('carries each of the rest by itself', () => {
    expect(inflowChanges(before, { ...same, creditedAmount: '99' })).toEqual({
      creditedAmount: '99',
    });
    expect(inflowChanges(before, { ...same, receivedOn: '2026-09-01' })).toEqual({
      receivedOn: '2026-09-01',
    });
    expect(inflowChanges(before, { ...same, realisedRateToUsd: '1.1', note: 'x' })).toEqual({
      realisedRateToUsd: '1.1',
      note: 'x',
    });
  });
});

describe('an edited transfer', () => {
  const across = {
    id: '11111111-1111-4111-8111-111111111111',
    fromAccountId: USD,
    toAccountId: EUR,
    amountSent: '110',
    amountReceived: '95',
    fee: null,
    realisedRate: '0.8636',
    occurredAt: '2026-09-11T00:00:00.000Z',
    note: null,
  };
  const within = { ...across, amountReceived: '108', fee: '2', realisedRate: null };

  it('never works out what arrived while the currencies are not known', () => {
    for (const fee of ['', '0', '1'])
      expect(transferChanges(across, { sent: '120', received: '95', fee }, undefined)).toEqual({
        amountSent: '120',
      });
  });

  it('carries each side by itself across currencies', () => {
    const fields = { sent: '110', received: '95', fee: '' };
    expect(transferChanges(across, fields, 'two')).toEqual({});
    expect(transferChanges(across, { ...fields, sent: '120' }, 'two')).toEqual({
      amountSent: '120',
    });
    expect(transferChanges(across, { ...fields, received: '96' }, 'two')).toEqual({
      amountReceived: '96',
    });
  });

  it('leaves the fee to the server until it is changed, and says it when it is taken away', () => {
    const fields = { sent: '110', received: '108', fee: '2' };
    expect(transferChanges(within, { ...fields, sent: '120' }, 'one')).toEqual({
      amountSent: '120',
    });
    expect(transferChanges(within, { ...fields, fee: '2.5' }, 'one')).toEqual({
      amountSent: '110',
      amountReceived: '107.5',
    });
    for (const fee of ['', '0'])
      expect(transferChanges(within, { ...fields, fee }, 'one')).toEqual({
        amountSent: '110',
        amountReceived: '110',
      });
  });
});
