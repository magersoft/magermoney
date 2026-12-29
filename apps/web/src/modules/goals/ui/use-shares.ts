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
  function shares(a: AccountDto) {
    if (amountsHidden() || a.archivedAt) return [];
    const ids = links(a);
    if (ids.length < 2) return [];
    const table = rates.table.value;
    const split = table && splitOf(goals.value, accounts.value, table, registry.value);
    return goals.value
      .filter((g) => !g.archivedAt && ids.includes(g.id))
      .sort(goalPriority)
      .map((g) => {
        const part = split?.get(g.id)?.get(a.id);
        const text =
          a.balance === null
            ? t('goals.relief.noBalance')
            : part
              ? formatOwnMoney(part, locale.value === 'ru' ? 'ru' : 'en')
              : t('goals.otherShare');
        return { id: g.id, name: g.name, text };
      });
  }

  function previewLinks(selected: AccountDto[], add: string, draft?: FundingGoal) {
    if (amountsHidden()) return [];
    const active = selected.filter((a) => !a.archivedAt);
    const ids = new Set(active.flatMap(links));
    ids.add(add);
    if (ids.size < 2) return [];
    const targets = (draft ? [...goals.value, draft] : goals.value)
      .filter((g) => !g.archivedAt)
      .sort(goalPriority);
    const chosen = new Set(active.map((a) => a.id));
    const pots = accounts.value.map((row) =>
      chosen.has(row.id) && !links(row).includes(add)
        ? { ...row, goalIds: toggleGoal(row, add) }
        : row,
    );
    const table = rates.table.value;
    const before = table && splitOf(targets, accounts.value, table, registry.value);
    const after = table && splitOf(targets, pots, table, registry.value);
    return targets
      .filter((g) => ids.has(g.id))
      .map((g) => {
        const total = (rows: AccountDto[], allocation: typeof before) => {
          const progress = progressOf(g, rows, table, registry.value, allocation);
          return progress && !progress.unconvertible.length && !progress.unwritten.length
            ? formatOwnMoney(progress.funded, locale.value === 'ru' ? 'ru' : 'en')
            : null;
        };
        const was = before && total(accounts.value, before);
        const now = after && total(pots, after);
        const text = was && now ? t('goals.totals', { was, now }) : t('goals.otherShare');
        return { id: g.id, name: g.name, text };
      });
  }
  return { shares, previewLinks };
}
