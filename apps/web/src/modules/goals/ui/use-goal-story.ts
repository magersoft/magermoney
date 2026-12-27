import { computed, type ComputedRef, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { AccountDto } from '@magermoney/contracts';
import type { Goal, GoalProgress } from '@magermoney/domain';
import { amountsHidden } from '@magermoney/ui';
import { formatDay, type DateLocale } from '@/shared/dates/format';
import { formatOwnMoney } from '@/shared/money/format';
import { useGoalOutlook } from '../application/use-goal-outlook';
import { goalWords, type GoalWords } from './goal-words';

/**
 * Everything the list and the goal's own screen say about a goal, so the two
 * cannot say different things.
 *
 * Hidden, only what no amount decides is left: the name, the date its owner
 * set and which account has no rate or is in the archive. Whether it is on
 * time, how much is left and which account has no balance are all told by
 * amounts.
 */
export function useGoalStory(
  goal: Ref<Goal>,
  progress: Ref<GoalProgress | undefined>,
  linked: Ref<AccountDto[]>,
) {
  const { t, locale } = useI18n();
  const dates = computed(() => locale.value as DateLocale);
  /** The accounts the goal is made of: one in the archive stays linked and is not among them. */
  const counted = computed(() => linked.value.filter((a) => a.archivedAt === null));
  const { outlook, pace, measured, months, retry } = useGoalOutlook(goal, progress, counted);

  const words: ComputedRef<GoalWords | null> = computed(() =>
    amountsHidden() || !outlook.value ? null : goalWords(outlook.value, pace.value, t, dates.value),
  );
  /** Hidden it is not known to be reached, like everything the amounts decide. */
  const reached = computed(() => !amountsHidden() && outlook.value?.kind === 'reached');
  /** «Срок 1 июня 2028», and beside it when the pace gets there. */
  const deadline = computed(() => {
    if (!goal.value.targetDate) return null;
    const date = formatDay(goal.value.targetDate, dates.value);
    const month = words.value?.about;
    return {
      day: t('goals.outlook.by', { date }),
      whole: month
        ? t('goals.outlook.byAndAbout', { date, month })
        : t('goals.outlook.by', { date }),
    };
  });
  /** What is still to go, unless the words above have named that very amount. */
  const left = computed(() => {
    const o = outlook.value;
    if (amountsHidden() || o?.kind !== 'underway') return null;
    const said = o.deadline?.state === 'passed' || (o.deadline !== null && o.deadline.lastMonth);
    return said ? null : formatOwnMoney(o.left, dates.value);
  });
  /** Not one of the accounts could be counted, so there is no amount to show and no bar of it. */
  const uncounted = computed(() => {
    const p = progress.value;
    if (!p || counted.value.length === 0) return false;
    const missing = new Set(
      [...p.unconvertible, ...(amountsHidden() ? [] : p.unwritten)].map((a) => a.id),
    );
    return missing.size === counted.value.length;
  });

  const names = (accounts: readonly { name: string }[]) =>
    accounts.map((a) => (dates.value === 'ru' ? `«${a.name}»` : `“${a.name}”`)).join(', ');
  /** Accounts the amount above leaves out, and why. */
  const leftOut = computed(() => {
    const p = progress.value;
    if (!p) return [];
    const notes: { id: 'archived' | 'noRate' | 'unwritten'; text: string }[] = [];
    if (p.archived.length > 0)
      notes.push({
        id: 'archived',
        text: t('goals.outlook.archived', { names: names(p.archived) }, p.archived.length),
      });
    if (p.unconvertible.length > 0)
      notes.push({
        id: 'noRate',
        text: t(
          'goals.outlook.noRate',
          {
            names: names(p.unconvertible),
            codes: [...new Set(p.unconvertible.map((a) => a.balance.currency.code))].join(', '),
          },
          p.unconvertible.length,
        ),
      });
    if (p.unwritten.length > 0 && !amountsHidden())
      notes.push({
        id: 'unwritten',
        text: t('goals.outlook.unwritten', { names: names(p.unwritten) }, p.unwritten.length),
      });
    return notes;
  });

  return {
    counted,
    outlook,
    pace,
    measured,
    months,
    retry,
    words,
    reached,
    deadline,
    left,
    uncounted,
    leftOut,
  };
}
