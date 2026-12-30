import { err, ok, type Result } from 'neverthrow';
import type { CurrencyUsage } from '@magermoney/contracts';
import type { Repos } from '../../../app.js';
import type { UnitOfWork } from '../../../shared/db/unit-of-work.js';
import { ConflictError, NotFoundError } from '../../../shared/errors/http.js';

/** The refusal for the log. The screen writes its own words from the counts beside it. */
const PLACES: Record<keyof CurrencyUsage, string> = {
  accounts: 'accounts',
  archivedAccounts: 'archived accounts',
  incomeSources: 'income sources',
  inflows: 'inflows',
  expenses: 'expenses',
  budgets: 'budgets',
  goals: 'goals',
  assets: 'assets',
};

const describe = (usage: CurrencyUsage): string =>
  (Object.keys(PLACES) as (keyof CurrencyUsage)[])
    .filter((place) => usage[place] > 0)
    .map((place) => `${usage[place]} ${PLACES[place]}`)
    .join(', ');

/**
 * Disconnects a currency, unless a record still refers to it.
 *
 * The guard is a use case rather than a foreign key because the answer is read
 * by a person: they need to know it is two accounts and a budget before they
 * can do anything about it. Goals and assets are in it for the same reason as
 * accounts: rates arrive only for connected currencies, so without the currency
 * a goal has no progress and an asset has no place in the total (ADR 0006).
 *
 * The display switch is deliberately not part of that guard. An account is
 * evidence that the currency holds money; a place in the switch is only a
 * preference, so disconnecting quietly takes it out of the switch — and moves
 * the default currency if it was the one — rather than making the person go and
 * undo a setting first. That is two tables, so it is one transaction.
 */
export const disconnectCurrency =
  (uow: UnitOfWork<Repos>) =>
  async (userId: string, code: string): Promise<Result<void, ConflictError | NotFoundError>> =>
    uow(async (repos) => {
      // First, and before anything is read: a record on its way into this currency
      // (`enterCurrency`) is then either counted below or refused after us.
      await repos.userCurrencies.lockList(userId);
      const connected = await repos.userCurrencies.listConnected(userId);
      if (!connected.some((c) => c.code === code)) return err(new NotFoundError('Currency'));
      if (connected.length === 1)
        return err(
          new ConflictError(
            'LAST_CURRENCY',
            'Keep at least one currency: a list of none shows nothing',
          ),
        );

      const usage = await repos.userCurrencies.usage(userId, code);
      const spends = await repos.spends.currencyCount(userId, code);
      if (spends)
        return err(
          new ConflictError('CURRENCY_IN_USE', 'Currency used by spends', {
            usage: { ...usage, spends },
          }),
        );
      const where = describe(usage);
      if (where)
        return err(
          new ConflictError('CURRENCY_IN_USE', `${code} is still used by ${where}`, { usage }),
        );

      const profile = await repos.profiles.findById(userId);
      if (profile && profile.reportingCurrencies.includes(code)) {
        const reporting = profile.reportingCurrencies.filter((c) => c !== code);
        /*
         * The switch must never be empty, and its currencies must be connected
         * — so when the last one goes, the first currency still on the list
         * takes its place rather than the switch disappearing.
         */
        const fallback = connected.find((c) => c.code !== code)?.code;
        const next = reporting.length > 0 ? reporting : fallback ? [fallback] : reporting;
        if (next.length === 0)
          return err(
            new ConflictError('LAST_CURRENCY', 'Keep at least one currency in the switch'),
          );
        await repos.profiles.update(userId, {
          reportingCurrencies: next,
          defaultCurrency: next.includes(profile.defaultCurrency)
            ? profile.defaultCurrency
            : (next[0] as string),
        });
      }

      await repos.userCurrencies.disconnect(userId, code);
      return ok(undefined);
    });
