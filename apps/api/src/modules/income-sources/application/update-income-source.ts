import { clampDay, parseIso, isActiveOn, sameValue } from '@magermoney/domain';
import { err, ok, type Result } from 'neverthrow';
import type { IncomeSourceDto, UpdateIncomeSourceInput } from '@magermoney/contracts';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/http.js';
import { enterCurrency } from '../../currencies/application/enter-currency.js';
import {
  assertDefaultAccount,
  validateSource,
  type IncomeSourceDeps,
  type IncomeSourceFailure,
} from './create-income-source.js';
import { toIncomeSourceDto } from './dto.js';
import type { NewIncomeSource } from './income-source-repository.js';

export function validPayday(source: NewIncomeSource, date: string) {
  return !source.separate && isActiveOn(source, date) && scheduledDay(source, date);
}
export function scheduledDay(source: NewIncomeSource, date: string) {
  const { year, month } = parseIso(date);
  return source.payDays.some((day) => clampDay(year, month, day) === date);
}
export const invalidPayday = () =>
  new ConflictError('payday_changed', 'Check the pay schedule again');

const pick = <T>(next: T | undefined, current: T): T => (next === undefined ? current : next);

export const updateIncomeSource =
  (deps: IncomeSourceDeps) =>
  (
    userId: string,
    id: string,
    input: UpdateIncomeSourceInput,
  ): Promise<Result<IncomeSourceDto, IncomeSourceFailure>> =>
    deps.uow(async (repos) => {
      // Unconditional, and before the read: every patch merges `isPrimary` from
      // the row it read, so even one that never mentions the flag re-writes it.
      // Only inside the lock is that read what the previous claimant committed —
      // otherwise renaming the current primary can re-assert a flag another
      // request has just moved, and the partial unique index answers 500.
      await repos.incomeSources.lockAll(userId);
      // A deleted account is taken off its sources by the database, which holds the account
      // and waits for the source. So the accounts come before the source here too, and the
      // source is read when nobody can take its account away any more.
      await repos.accounts.lockAll(userId);
      // Wait for earlier credits before asking about them. Later credits read the new flag.
      const current = input.separate
        ? await repos.incomeSources.hold(userId, id, true)
        : await repos.incomeSources.findById(userId, id);
      if (!current) return err(new NotFoundError('income source'));
      const merged: NewIncomeSource = {
        name: pick(input.name, current.name),
        grossAmount: pick(input.grossAmount, current.grossAmount),
        currency: pick(input.currency, current.currency),
        taxRate: pick(input.taxRate, current.taxRate),
        commissionRate: pick(input.commissionRate, current.commissionRate),
        payDays: pick(input.payDays, current.payDays),
        isPrimary: pick(input.isPrimary, current.isPrimary),
        separate: input.separate ?? current.separate ?? false,
        activeFrom: pick(input.activeFrom, current.activeFrom),
        activeTo: pick(input.activeTo, current.activeTo),
        defaultAccountId: pick(input.defaultAccountId, current.defaultAccountId),
      };
      const changed = !sameValue('payDays', current.payDays, merged.payDays);
      const prior = current.paidThrough;
      merged.paidThrough = changed ? null : pick(input.paidThrough, prior ?? null);
      if (input.paidThrough && !validPayday(merged, input.paidThrough))
        return err(new ValidationError('The date is not a scheduled payment', 'payday_changed'));
      const data = validateSource(merged, deps.registry);
      if (data.isErr()) return err(data.error);
      if (data.value.separate && !current.separate && (await repos.inflows.hasCredit(userId, id)))
        return err(
          new ConflictError(
            'source_has_credits',
            'This source already has inflows credited to accounts',
          ),
        );
      // Inflows default to their source's currency and are compared against its net.
      if (
        data.value.currency !== current.currency &&
        (await repos.incomeSources.countInflows(userId, id)) > 0
      )
        return err(
          new ConflictError(
            'source_has_inflows',
            'The currency cannot change once inflows exist; end this source and add a new one',
          ),
        );
      if (data.value.defaultAccountId !== current.defaultAccountId) {
        const account = await assertDefaultAccount(repos, userId, data.value.defaultAccountId);
        if (account.isErr()) return err(account.error);
      }
      if (data.value.currency !== current.currency) {
        const entered = await enterCurrency(repos, userId, data.value.currency);
        if (entered.isErr()) return err(entered.error);
      }
      if (data.value.isPrimary && !current.isPrimary)
        await repos.incomeSources.clearPrimary(userId);
      const row = await repos.incomeSources.update(userId, id, data.value);
      return row
        ? ok(toIncomeSourceDto(row, deps.registry))
        : err(new NotFoundError('income source'));
    });
