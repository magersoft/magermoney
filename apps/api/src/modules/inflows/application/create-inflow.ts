import { err, ok, type Result } from 'neverthrow';
import {
  Decimal,
  Money,
  closedMonthOf,
  sameValue,
  monthKey,
  parseMonthKey,
  type Close,
  type Clock,
  type Currency,
  type CurrencyMismatchError,
  type CurrencyLookup,
  type InflowError,
  type UnknownCurrencyError,
} from '@magermoney/domain';
import type { CreatedInflowDto, CreateInflowInput } from '@magermoney/contracts';
import type { Repos } from '../../../app.js';
import type { UnitOfWork } from '../../../shared/db/unit-of-work.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/http.js';
import { newestDay } from '../../../shared/person-day.js';
import { clockAt, writtenAt } from '../../../shared/written-at.js';
import {
  validPayday,
  invalidPayday,
} from '../../income-sources/application/update-income-source.js';
import { countedSince } from '../../accounts/application/unseen.js';
import { enterCurrency } from '../../currencies/application/enter-currency.js';
import {
  freshTarget,
  planCredit,
  writeCredit,
  type CreditPlan,
  type CreditTarget,
} from './credit.js';
import { toInflowDto } from './dto.js';
import type { NewInflow } from './inflow-repository.js';

export type InflowFailure =
  | NotFoundError
  | ValidationError
  | ConflictError
  | UnknownCurrencyError
  | InflowError
  | CurrencyMismatchError;

export const creditedWithoutAccount = () =>
  new ValidationError(
    'A credited amount needs the account it landed on',
    'credited_without_account',
  );

export interface InflowDeps {
  uow: UnitOfWork<Repos>;
  repos: Repos;
  registry: CurrencyLookup;
  clock: Clock;
}

/** What an inflow is before anyone asks where it landed. */
export interface InflowFields {
  accountId: string | null;
  incomeSourceId: string;
  amount: string;
  /** Undefined = the currency of the source. */
  currency?: string | undefined;
  /** Undefined = today. */
  receivedOn?: string | undefined;
  realisedRateToUsd: string | null;
  note: string | null;
}
export type ResolvedInflow = Omit<NewInflow, 'accountId' | 'creditedAmount'>;

/** The checks create and update share: the source is the caller's, the currency exists, the amount and rate are positive, the date is not in the future. The source is held until the inflow is written. */
export async function resolveInflow(
  deps: Pick<InflowDeps, 'registry' | 'clock'>,
  repos: Pick<Repos, 'incomeSources'>,
  userId: string,
  fields: InflowFields,
): Promise<
  Result<
    { data: ResolvedInflow; currency: Currency; separate: boolean },
    NotFoundError | ValidationError | UnknownCurrencyError
  >
> {
  const source = await repos.incomeSources.hold(userId, fields.incomeSourceId);
  if (!source) return err(new NotFoundError('income source'));
  if (source.separate && fields.accountId !== null)
    return err(
      new ValidationError('Separate income cannot be credited to an account', 'separate_income'),
    );
  const currency = deps.registry.get(fields.currency ?? source.currency);
  if (currency.isErr()) return err(currency.error);
  if (!new Decimal(fields.amount).gt(0))
    return err(new ValidationError('An inflow is more than zero', 'non_positive_amount'));
  if (fields.realisedRateToUsd !== null && !new Decimal(fields.realisedRateToUsd).gt(0))
    return err(new ValidationError('A rate is more than zero', 'rate_not_positive'));
  const today = deps.clock.today();
  const receivedOn = fields.receivedOn ?? today;
  if (receivedOn > newestDay(deps.clock))
    return err(
      new ValidationError('An inflow cannot be dated in the future', 'received_in_future'),
    );
  return ok({
    separate: source.separate ?? false,
    currency: currency.value,
    data: {
      incomeSourceId: source.id,
      amount: fields.amount,
      currency: currency.value.code,
      receivedOn,
      realisedRateToUsd: fields.realisedRateToUsd,
      note: fields.note,
    },
  });
}

/** When each month was closed, as the domain reads it. */
const closesOf = async (repos: Pick<Repos, 'snapshots'>, userId: string): Promise<Close[]> =>
  (await repos.snapshots.closes(userId)).map((s) => ({ ...s, month: parseMonthKey(s.month)! }));

export const createInflow =
  (deps: InflowDeps) =>
  (userId: string, input: CreateInflowInput): Promise<Result<CreatedInflowDto, InflowFailure>> => {
    /* Counted back from the moment it has come in: it may wait for the locks below. */
    const written = writtenAt(deps.clock, input.written);
    // Every check runs before the first write: an `err` returned from a unit of work does not roll it back.
    return deps.uow(async (repos) => {
      // Join the same version lock as PATCH before holding any account (ADR 0031).
      if (input.payday) {
        await repos.edits.hold(userId, 'income-sources/' + input.incomeSourceId);
        await repos.incomeSources.lockAll(userId);
      }
      const then = clockAt(written.at);
      let target: CreditTarget | null = null;
      if (input.accountId) {
        const [account] = await repos.accounts.lock(userId, [input.accountId]);
        if (!account) return err(new NotFoundError('account'));
        const fresh = freshTarget(deps.registry, account);
        if (fresh.isErr()) return err(fresh.error);
        target = fresh.value;
      } else if (input.creditedAmount != null) return err(creditedWithoutAccount());
      const marked =
        input.payday && (await repos.incomeSources.hold(userId, input.incomeSourceId, true));
      const seen = input.payday;
      if (seen) {
        if (!marked) return err(invalidPayday());
        const unchanged =
          'payDays' in seen
            ? sameValue('payDays', marked.payDays, seen.payDays) &&
              (marked.paidThrough ?? null) === seen.paidThrough
            : marked.version === seen.version;
        if (!unchanged) return err(invalidPayday());
      }
      const resolved = await resolveInflow(deps, repos, userId, {
        accountId: input.accountId ?? null,
        incomeSourceId: input.incomeSourceId,
        amount: input.amount,
        currency: input.currency,
        receivedOn: input.receivedOn ?? written.at.slice(0, 10),
        realisedRateToUsd: input.realisedRateToUsd ?? null,
        note: input.note ?? null,
      });
      if (resolved.isErr()) return err(resolved.error);
      const { data, currency } = resolved.value;
      let plan: CreditPlan | null = null;
      if (target) {
        const planned = planCredit({
          target,
          amount: Money.of(data.amount, currency),
          creditedAmount: input.creditedAmount ?? undefined,
          receivedOn: data.receivedOn,
          clock: then,
        });
        if (planned.isErr()) return err(planned.error);
        plan = planned.value;
        const landing = { account: target.account, now: target.base, then: plan.after };
        const counted = await countedSince(repos, userId, [landing], written);
        if (counted) return err(counted);
      }
      if (marked && input.payday) {
        if (input.payday.date <= data.receivedOn || !validPayday(marked, input.payday.date))
          return err(new ValidationError('Check the scheduled payment', 'payday_changed'));
      }
      const entered = await enterCurrency(repos, userId, data.currency);
      if (entered.isErr()) return err(entered.error);
      /*
       * One that is on no Account belongs to the month it was written in (`sideOfClose`), and
       * not to the one it has arrived in. Written before its own day began anywhere it was
       * not: the clock of the device is wrong. One on an Account moves the balance now.
       */
      const believed = !plan && written.asOf !== null && data.receivedOn <= newestDay(then);
      const previous = marked?.paidThrough ?? 'none';
      const advanced =
        marked &&
        (await repos.incomeSources.update(userId, marked.id, {
          ...marked,
          paidThrough: input.payday!.date,
        }));
      const row = await repos.inflows.insert(userId, {
        ...data,
        accountId: plan?.accountId ?? null,
        creditedAmount: plan?.credited.toString() ?? null,
        ...(believed ? { createdAt: written.at } : {}),
      });
      if (plan) await writeCredit(repos, userId, row.id, plan);
      const closedMonth =
        plan || resolved.value.separate ? null : closedMonthOf(await closesOf(repos, userId), row);
      return ok({
        ...toInflowDto(row, plan?.realisedRate?.toFixed() ?? null),
        closedMonth: closedMonth && monthKey(closedMonth),
        ...(advanced?.version && marked
          ? { undoPayday: { sourceVersion: advanced.version, previous } }
          : {}),
      });
    });
  };
