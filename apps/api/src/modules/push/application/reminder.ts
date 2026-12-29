import {
  addDays,
  daysBetween,
  Decimal,
  Money,
  nextPayday,
  owedPayouts,
  PAY_LOOKBACK_DAYS,
  planPeriod,
  oldBalanceList,
  upcomingEvents,
  type IncomeSource,
} from '@magermoney/domain';
import type { Preferences } from '@magermoney/contracts/push';
import type { AppDeps } from '../../../app.js';
import { toExpense } from '../../snapshots/application/domain-rows.js';

export function localTime(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return { day: [part('year'), part('month'), part('day')].join('-'), hour: Number(part('hour')) };
}
export interface Reminder {
  body: string;
  path: string;
  balances: boolean;
}
export async function reminder(
  deps: AppDeps,
  user: string,
  p: Preferences,
  today: string,
  lastBalances: string | null,
): Promise<Reminder | null> {
  const { repos, registry } = deps;
  const ru = p.locale === 'ru';
  const lines: string[] = [];
  let path = '';
  let balances = false;
  const detail = (name: string, amount: string | null, currency: string) =>
    p.details ? ' · ' + name.slice(0, 55) + (amount ? ' ' + amount + ' ' + currency : '') : '';
  if (p.payday) {
    const sources: IncomeSource[] = (await repos.incomeSources.list(user)).map((r) => ({
      ...r,
      grossAmount: Money.of(r.grossAmount, registry.get(r.currency)._unsafeUnwrap()),
      taxRate: new Decimal(r.taxRate),
      commissionRate: new Decimal(r.commissionRate),
    }));
    // The repository orders the primary first. Ask the same selector again to identify
    // the source (including the fallback when the primary has no schedule).
    if (nextPayday(sources, today) === today) {
      const source = sources.find((s) => nextPayday([s], today) === today)!;
      // Match the plan's open period. Without a current close there is no
      // earlier period to settle, so ask only about today's scheduled parts.
      const last = (await repos.snapshots.closes(user)).at(-1);
      const period = last?.kind === 'closed' && last.takenOn ? planPeriod(last.takenOn) : null;
      const from = period && period.from <= today && today <= period.to ? period.from : today;
      const receipts = await repos.inflows.list(user, {
        sourceId: source.id,
        from: addDays(from, -PAY_LOOKBACK_DAYS),
        to: today,
        limit: 2147483647,
      });
      const inflows = receipts.map((r) => ({
        ...r,
        amount: Money.of(r.amount, registry.get(r.currency)._unsafeUnwrap()),
        realisedRateToUsd: r.realisedRateToUsd === null ? null : new Decimal(r.realisedRateToUsd),
        // As on Home, matching uses the source amount, never the account credit.
        creditedAmount: null,
      }));
      const due = owedPayouts({ source, inflows, from, to: today, today }).filter(
        (x) => x.payout.date === today,
      );
      if (due.length) {
        const outstanding = due.reduce(
          (sum, x) => sum.add(x.payout.amount)._unsafeUnwrap(),
          Money.zero(source.grossAmount.currency),
        );
        lines.push(
          (ru ? 'Сегодня выплата. Запишите поступление' : 'Payday today. Record your income') +
            detail(source.name, outstanding.toString(), outstanding.currency.code),
        );
        path = '/plan/income/' + source.id + '?record=1';
      }
    }
  }
  if (p.expenses) {
    const expenses = (await repos.expenses.list(user)).map((r) =>
      toExpense(registry, r)._unsafeUnwrap(),
    );
    const due = upcomingEvents({ sources: [], expenses, today: addDays(today, 1), days: 1 });
    const first = due[0];
    if (first) {
      const n = due.length;
      const form = new Intl.PluralRules('ru').select(n);
      const word = form === 'one' ? 'списание' : form === 'few' ? 'списания' : 'списаний';
      lines.push(
        (ru ? 'Завтра ' + n + ' ' + word : n + ' charge' + (n === 1 ? '' : 's') + ' tomorrow') +
          detail(first.name, first.amount.toString(), first.amount.currency.code),
      );
      path ||= n === 1 ? '/plan/expenses/' + first.refId + '/edit' : '/plan?tab=expenses';
    }
  }
  if (p.balances && (!lastBalances || daysBetween(lastBalances, today) >= 7)) {
    const first = oldBalanceList(
      await repos.accounts.list(user),
      today,
      (s) => localTime(new Date(s), p.zone).day,
    )[0];
    if (first) {
      balances = true;
      lines.push(
        (ru ? 'Обновите остатки' : 'Update your balances') +
          detail(first.name, first.balance, first.currency),
      );
      path ||= '/accounts?old=1';
    }
  }
  return path ? { path, body: lines.join('\n'), balances } : null;
}
