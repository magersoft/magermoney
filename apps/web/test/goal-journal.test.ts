import { describe, expect, it } from 'vitest';
import type { AccountDto, BalanceEntryDto } from '@magermoney/contracts';
import { CurrencyRegistry } from '@magermoney/domain';
import { toJournal } from '../src/modules/goals/application/use-goal-outlook.js';

const account = { id: 'a', name: 'A', kind: 'bank_account', currency: 'USD', balance: '970' };
const entry = (id: string, amount: string, recordedAt: string) =>
  ({ id, accountId: 'a', amount, recordedAt, origin: 'transfer', note: null }) as BalanceEntryDto;

describe('what the pace of a goal is measured by', () => {
  it.each([
    ['a', 'b'],
    ['b', 'a'],
  ])('ends a day with the entry written last, whatever the ids: %s, %s', (x, y) => {
    const moment = '2026-06-01T12:00:00.000Z';
    const { entries } = toJournal(
      account as unknown as AccountDto,
      [
        entry(x, '970', moment),
        entry(y, '980', moment),
        entry('c', '1000', '2026-05-01T12:00:00.000Z'),
      ],
      CurrencyRegistry.sample(),
    );
    expect(entries.map((e) => e.amount)).toEqual(['1000', '980', '970']);
  });
});
