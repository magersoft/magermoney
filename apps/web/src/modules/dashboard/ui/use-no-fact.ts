import { computed, ref, type Component } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import {
  CalendarCheckIcon,
  HandCoinsIcon,
  LandmarkIcon,
  PencilLineIcon,
  RefreshCwIcon,
} from '@lucide/vue';
import { amountsHidden } from '@magermoney/ui';
import { daysBetween, firstDayOf, type CloseReminder, type IsoDate } from '@magermoney/domain';
import { useUnsavedInflow } from '@/modules/income';
import { upcomingWords } from '@/modules/snapshots';
import { formatMonthName, type DateLocale } from '@/shared/dates/format';
import type { DashboardModel } from '../application/build-dashboard';
import { toldByAmounts, type VesselProgress } from '../application/vessel';
import { useVesselWords } from './vessel-words';

interface Action {
  icon: Component;
  label: string;
  sub?: string;
  to?: RouteLocationRaw;
  press?: () => void;
}

/**
 * Why nobody knows how much has gone, in words, and the one thing to do about it: for
 * the vessel of Home and for the line of the Budgets tab that tells the same number.
 */
export function useNoFact(
  of: () => {
    model: DashboardModel;
    progress: Exclude<VesselProgress, { kind: 'no-plan' }>;
    today: IsoDate;
    /** What the close still waits for, said on the button that opens it. */
    reminder: CloseReminder | null;
    /** The names of accounts, assets and sources, by id. */
    names: ReadonlyMap<string, string>;
  } | null,
  retry: () => void,
) {
  const { t, locale } = useVesselWords();
  const dateLocale = computed(() => locale.value as DateLocale);

  /* Under the mask a reason that an amount decides is not told apart from a fact. */
  const plan = computed(() => {
    const progress = of()?.progress;
    if (progress?.kind !== 'plan') return null;
    return amountsHidden() && toldByAmounts(progress.why) ? null : progress;
  });
  const why = computed(() => plan.value?.why ?? null);
  const omitted = computed(() => plan.value?.unconvertible.map((x) => x.name).join(', ') ?? '');
  const named = (ids: readonly string[]) => ids.map((id) => of()?.names.get(id) ?? '').join(', ');
  /** Written already, and only the server has not got it: asked for again, it would be there twice. */
  const inflowUnsaved = useUnsavedInflow();
  const whyText = computed(() => {
    const reason = why.value;
    if (!reason) return '';
    const say = (key: string, args: Record<string, unknown> = {}) =>
      t(`dashboard.vessel.why.${key}`, args);
    const { model, today } = of()!;
    switch (reason.code) {
      case 'old-balances': {
        const n = model.asOf ? daysBetween(model.asOf, today) : null;
        return n === null ? say('neverWritten') : t('dashboard.vessel.why.oldBalances', { n }, n);
      }
      case 'no-close':
        return plan.value?.upcoming
          ? say('noCloseYet', upcomingWords(plan.value.upcoming, dateLocale.value))
          : say('noClose');
      case 'late-close':
        return say('lateClose');
      case 'mixed-days':
        return reason.accounts.length
          ? say('mixedDays', { names: named(reason.accounts) })
          : say('chargesToday');
      case 'archived-money':
        return say('archivedMoney', { names: named(reason.accounts) });
      case 'asset-price':
        return say('assetPrice', { names: named(reason.assets) });
      case 'unplaced':
        return say('unplaced', { names: named(reason.accounts) });
      case 'missing-inflow':
        if (inflowUnsaved.value) return say('inflowUnsaved');
        return say(reason.inflows.length ? 'inflowRecorded' : 'missingInflow', {
          names: named(reason.sources),
        });
      case 'more-money':
        if (inflowUnsaved.value) return say('inflowUnsaved');
        return say(reason.inflows.length ? 'moreRecorded' : 'moreMoney');
      case 'no-order':
        return say('noOrder');
      case 'no-rate':
        return say('noRate', { codes: reason.currencies.join(', ') });
      case 'spends-not-loaded':
        return say('spendsNotLoaded');
      default:
        return say('notLoaded');
    }
  });
  /** Whatever holds the fact back, a month that cannot be closed yet has its day. Once: `no-close` has it in its own words. */
  const opens = computed(() =>
    plan.value?.upcoming && why.value?.code !== 'no-close'
      ? t('close.opens', upcomingWords(plan.value.upcoming, dateLocale.value))
      : '',
  );

  /** Whose balances it waits for; undefined where the list finds the old ones itself. */
  const toUpdate = computed(() => {
    const reason = why.value;
    if (reason?.code === 'old-balances') return undefined;
    return reason?.code === 'mixed-days' || reason?.code === 'unplaced' ? reason.accounts : [];
  });
  /** The sheet for money that arrived. */
  const inflowOpen = ref(false);
  const month = computed(() => {
    const closable = of()?.progress.closable;
    return closable ? formatMonthName(firstDayOf(closable), dateLocale.value) : '';
  });
  const action = computed<Action | null>(() => {
    const reason = why.value;
    if (!reason) return null;
    const label = (key: string, args: Record<string, unknown> = {}) =>
      t(`dashboard.vessel.do.${key}`, args);
    const { model, progress, reminder } = of()!;
    switch (reason.code) {
      case 'no-close':
      case 'late-close':
        return progress.closable
          ? {
              icon: CalendarCheckIcon,
              label: label('close', { month: month.value }),
              to: { name: 'close-month' },
              ...(reminder?.state === 'waiting'
                ? { sub: label('waiting', { names: reminder.pending.join(', ') }) }
                : {}),
            }
          : null;
      case 'archived-money': {
        const [id, ...others] = reason.accounts;
        return {
          icon: LandmarkIcon,
          label: label('account'),
          to: id && !others.length ? { name: 'account', params: { id } } : { name: 'accounts' },
        };
      }
      case 'asset-price':
        return {
          icon: PencilLineIcon,
          label: label('price'),
          to: { name: 'asset-edit', params: { id: reason.assets[0] } },
        };
      case 'missing-inflow':
      case 'more-money':
        if (inflowUnsaved.value) return null;
        if (reason.inflows.length)
          return {
            icon: HandCoinsIcon,
            label: label('inflows'),
            to: model.inflowSource
              ? { name: 'income-source', params: { id: model.inflowSource } }
              : { name: 'plan', query: { tab: 'income' } },
          };
        return {
          icon: HandCoinsIcon,
          label: label('inflow'),
          press: () => (inflowOpen.value = true),
        };
      case 'no-rate':
        return { icon: RefreshCwIcon, label: label('rates'), to: { name: 'rates' } };
      case 'not-loaded':
      case 'spends-not-loaded':
        return {
          icon: RefreshCwIcon,
          label: t('dashboard.error.retry'),
          press: retry,
        };
      default:
        return null;
    }
  });

  return {
    why,
    omitted,
    whyText,
    named,
    opens,
    toUpdate,
    month,
    action,
    inflowOpen,
    inflowUnsaved,
  };
}
