import { useI18n } from 'vue-i18n';
import { amountsHidden } from '@magermoney/ui';
import { goalPriority } from '@magermoney/domain';
import type { AccountDto } from '@magermoney/contracts';
import { useAccounts } from '@/modules/accounts';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useRates } from '@/modules/rates';
import { formatOwnMoney } from '@/shared/money/format';
import { links, splitOf, toggleGoal, type FundingGoal } from '../application/funding';
import { progressOf } from '../application/use-goal-progress';
import { useGoals } from '../application/use-goals';

export function linkChange(a: AccountDto, id: string) {
  const goalIds = toggleGoal(a, id);
  return !a.goalIds && goalIds.length <= 1 ? { goalId: goalIds[0] ?? null } : { goalIds };
}

export function useShares() {
  const { goals } = useGoals();
  const { accounts } = useAccounts();
  const rates = useRates();
  const registry = useCurrencyRegistry();
  const { t, locale } = useI18n();
  function shares(a: AccountDto, add?: string, draft?: FundingGoal, selected = [a.id]) {
    if (amountsHidden() || a.archivedAt) return [];
    const ids = links(a);
    if (ids.length + (add && !ids.includes(add) ? 1 : 0) < 2) return [];
    const table = rates.table.value;
    const targets = (draft ? [...goals.value, draft] : [...goals.value])
      .filter((g) => !g.archivedAt)
      .sort(goalPriority);
    const pots = accounts.value.map((row) =>
      add && selected.includes(row.id) && !links(row).includes(add)
        ? { ...row, goalIds: toggleGoal(row, add) }
        : row,
    );
    const preview = add && !ids.includes(add);
    const before =
      preview && table ? splitOf(targets, accounts.value, table, registry.value) : undefined;
    const split = table && splitOf(targets, pots, table, registry.value);
    return targets
      .filter((g) => ids.includes(g.id) || g.id === add)
      .map((g) => {
        const part = split?.get(g.id)?.get(a.id);
        const amount =
          a.balance === null
            ? t('goals.relief.noBalance')
            : part
              ? formatOwnMoney(part, locale.value === 'ru' ? 'ru' : 'en')
              : t('goals.otherShare');
        const total = (rows: AccountDto[], allocation: typeof split) => {
          const progress = progressOf(g, rows, table, registry.value, allocation);
          return progress && !progress.unconvertible.length && !progress.unwritten.length
            ? formatOwnMoney(progress.funded, locale.value === 'ru' ? 'ru' : 'en')
            : null;
        };
        const was = before && total(accounts.value, before);
        const now = before && total(pots, split);
        const change = was && now ? t('goals.totals', { was, now }) : '';
        return { id: g.id, text: g.name + ' · ' + amount, change };
      });
  }
  return { shares };
}
