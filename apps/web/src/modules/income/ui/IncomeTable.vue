<script setup lang="ts">
/**
 * What stands behind the large sum of «Доходы»: the same plan over a year, a
 * month, a working day and an hour, net and before tax. It is for reference, so
 * the choice of whose income it is lives here and is gone with the table: the
 * sum above, the sources and what is left of the plan never hear of it.
 *
 * All eight figures are set in one size, the largest at which the longest of
 * them stands on one line. Where that would be under 11px side by side, by the
 * length of the sums or in large text, a period is a heading with its two
 * figures under it.
 *
 * Hidden, the line about tax is gone whatever the rates are: that it is there
 * would say that there is a difference between the two columns.
 */
import { computed, ref } from 'vue';
import type { IncomeTable, Money } from '@magermoney/domain';
import {
  AmountLockup,
  SegmentedControl,
  amountEms,
  amountsHidden,
  formatAmountLockup,
  type AmountLocale,
} from '@magermoney/ui';
import { RateNote, type RateGroup } from '@/modules/rates';
import { useIncomeTableWords } from './income-table-words';

const { table, rates } = defineProps<{
  table: IncomeTable;
  /** What the income outside the plan is converted at, unless the sum above has said it. */
  rates: RateGroup[];
}>();
const { t, locale } = useIncomeTableWords();
const amountLocale = computed(() => locale.value as AmountLocale);

const chosen = ref('own');
const together = computed(() => (table.together.kind === 'known' ? table.together : null));
/** Without a rate there is nothing to choose, and the own sums come back by themselves. */
const all = computed(() => (chosen.value === 'together' ? together.value : null));
const sums = computed(() => all.value ?? table.own);
const options = computed(() =>
  (['own', 'together'] as const).map((value) => ({ value, label: t(`incomeTable.who.${value}`) })),
);
const taken = computed(() => {
  const { tax, commission } = sums.value;
  if (amountsHidden() || !(tax || commission)) return null;
  return tax && commission ? 'both' : tax ? 'tax' : 'commission';
});

const lockup = (money: Money) => ({
  amount: money.toString(),
  code: money.currency.code,
  scale: money.currency.scale,
  locale: amountLocale.value,
});
/** On the wide side: with the plus of the own column, and a fraction as large as the figure. */
const ems = computed(() =>
  Math.max(
    ...sums.value.rows
      .flatMap((row) => [row.net, row.gross])
      .map((money) => 0.68 + amountEms(formatAmountLockup(money.toString(), lockup(money)), 1)),
  ).toFixed(2),
);
/*
 * A container query cannot read a variable, but its `em` is the font size of the container: that is set
 * to the room of two columns, the names of the periods and the longest figure twice at 11px. So `1em`
 * below is the width the table turns at. Whatever stands in the container sets a size of its own.
 */
const ROOM = 'text-[length:max(14rem,calc(3.75rem+2*(var(--ems)*0.6875rem+0.5rem)))]';
/*
 * The room is worked out from the widths the face has. Chromium on Linux rounds each figure to a whole
 * pixel instead, which made a long sum at 11px wider than its column by a glyph.
 */
const EXACT = '[text-rendering:geometricPrecision]';
/** In large text the least size of the fraction is over that of a long sum: it is never the larger one. */
const FRACTION = '[&_[data-slot=amount-fraction]]:text-[length:min(1em,max(0.6em,0.6875rem))]';
const LABEL = 'hidden font-normal text-muted-foreground @max-[1em]/income:block';
/** In a sentence, and on one line there too. `ems` is an estimate, a long figure sets a hundredth or two wider. */
const NOTED = 'text-[length:min(1em,calc(97cqi/var(--ems)))] whitespace-nowrap';
const CELL =
  'border-t border-line py-2.5 ps-2 text-end @max-[1em]/income:block @max-[1em]/income:border-0 @max-[1em]/income:p-0 @max-[1em]/income:pt-1 @max-[1em]/income:text-start';
</script>

<template>
  <div
    class="rounded-xl bg-surface p-3 shadow-card transition-[opacity,translate] duration-base ease-out-quart motion-reduce:transition-none starting:-translate-y-1 starting:opacity-0"
    :style="{ '--ems': ems }"
    data-testid="income-table"
  >
    <div class="@container/income flex flex-col gap-3" :class="[ROOM, FRACTION, EXACT]">
      <SegmentedControl
        v-if="together"
        v-model="chosen"
        :options="options"
        :aria-label="t('incomeTable.whose')"
        class="@max-[14rem]/income:flex-col @max-[14rem]/income:items-stretch"
      />
      <!-- The roles are said aloud: a table laid out as blocks loses its own. -->
      <table
        role="table"
        :aria-label="t(all ? 'incomeTable.together' : 'incomeTable.own')"
        class="w-full table-fixed border-separate border-spacing-0 text-sm [--label:clamp(3.75rem,calc(100cqi-2*(var(--ems)*0.9375rem+0.5rem)),6.25rem)] [--size:min(0.9375rem,calc((50cqi-var(--label)/2-0.5rem)/var(--ems)))] @max-[1em]/income:block @max-[1em]/income:[--size:min(0.9375rem,calc(97cqi/var(--ems)))]"
      >
        <thead role="rowgroup" class="@max-[1em]/income:sr-only">
          <tr role="row" class="text-xs text-muted-foreground">
            <th scope="col" role="columnheader" class="w-(--label)">
              <span class="sr-only">{{ t('incomeTable.period') }}</span>
            </th>
            <th scope="col" role="columnheader" class="pb-1.5 ps-2 text-end font-normal">
              {{ t('incomeTable.net') }}
            </th>
            <th scope="col" role="columnheader" class="pb-1.5 ps-2 text-end font-normal">
              {{ t('incomeTable.gross') }}
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup" class="@max-[1em]/income:block">
          <tr
            v-for="row in sums.rows"
            :key="row.period"
            role="row"
            class="@max-[1em]/income:block @max-[1em]/income:border-t @max-[1em]/income:border-line @max-[1em]/income:py-2"
          >
            <th
              scope="row"
              role="rowheader"
              class="border-t border-line py-2.5 text-start text-[0.8125rem] leading-tight font-normal @max-[1em]/income:block @max-[1em]/income:border-0 @max-[1em]/income:p-0 @max-[1em]/income:font-semibold"
              :class="
                row.period === 'month' ? 'font-medium text-foreground' : 'text-muted-foreground'
              "
            >
              {{ t(`incomeTable.periods.${row.period}`) }}
              <span
                v-if="row.period === 'month' && !all"
                class="mt-0.5 block text-xs font-normal text-muted-foreground"
              >
                {{ t('incomeTable.inPlan') }}
              </span>
            </th>
            <td role="cell" :class="CELL">
              <span aria-hidden="true" :class="LABEL">{{ t('incomeTable.net') }}</span>
              <AmountLockup
                v-bind="lockup(row.net)"
                :variant="all ? 'balance' : 'in'"
                class="text-[length:var(--size)] whitespace-nowrap"
              />
            </td>
            <td role="cell" :class="[CELL, !amountsHidden() && 'text-muted-foreground']">
              <span aria-hidden="true" :class="LABEL">{{ t('incomeTable.gross') }}</span>
              <AmountLockup
                v-bind="lockup(row.gross)"
                class="text-[length:var(--size)] whitespace-nowrap"
              />
            </td>
          </tr>
        </tbody>
      </table>

      <div class="flex flex-col gap-1.5 text-sm text-pretty text-muted-foreground">
        <i18n-t
          v-if="all"
          keypath="incomeTable.outside"
          tag="p"
          scope="global"
          data-testid="income-table-outside"
        >
          <template #amount>
            <AmountLockup v-bind="lockup(all.outside)" variant="in" :class="NOTED" />
          </template>
        </i18n-t>
        <i18n-t
          v-if="taken"
          :keypath="`incomeTable.taken.${taken}`"
          tag="p"
          scope="global"
          data-testid="income-table-taken"
        >
          <template #amount>
            <AmountLockup v-bind="lockup(sums.taken)" :class="NOTED" />
          </template>
        </i18n-t>
        <p v-if="table.together.kind === 'noRate'" data-testid="income-table-no-rate">
          {{ t('incomeTable.noRate', { codes: table.together.codes.join(', ') }) }}
        </p>
        <template v-if="all">
          <RateNote v-for="group in rates" :key="group.date" v-bind="group" />
        </template>
        <p class="text-xs">
          {{ t('incomeTable.basis') }}
        </p>
      </div>
    </div>
  </div>
</template>
