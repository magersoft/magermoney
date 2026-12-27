<script setup lang="ts">
/**
 * What the "+" opens (reference slide 13): one sheet, and a segment at the top
 * that says which of the four things is being written. A balance comes first,
 * and is what every opening starts with: the app lives by balances being
 * brought up to date (Q-1). An expense comes last and is called a regular one:
 * first and called just «an expense» it was where people wrote their dinner
 * down, and got an obligation for every month ahead (Q-2).
 *
 * The segment is the whole point of the pattern: picking the kind of operation
 * is part of writing it down, not a menu in front of it.
 *
 * Only one sheet is mounted at a time, so switching kind starts a clean form
 * rather than carrying a half-typed expense into a transfer, where none of its
 * fields mean anything.
 *
 * The Plan owns this because it is where the modules already meet: it
 * composes them through their public barrels, and no data module has to learn
 * about its siblings' screens.
 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { provideSheetSwitch, SegmentedControl } from '@magermoney/ui';
import { RecordBalanceSheet } from '@/modules/accounts';
import { ExpenseSheet } from '@/modules/expenses';
import { TransferSheet } from '@/modules/transfers';
import { retryingImport, useLazyComponent } from '@/shared/layout/lazy-component';
import SheetFallback from '@/shared/layout/SheetFallback.vue';

/**
 * Lazy, unlike its neighbours: the income barrel is otherwise reached only
 * through routed screens, and a static import here would drag the whole module
 * into the entry chunk for a form most sessions never open.
 *
 * Its fallback is a sheet, not the routed screens' block: that block stood at
 * the foot of the page, ignored `open`, and took the segment with it, so a
 * chunk a deploy took away left the "+" dead until a reload.
 */
/* Asked again after a failure, it asks under a fresh address: a browser keeps the failed one. */
const loadIncome = retryingImport(() => import('@/modules/income'), 'InflowSheet');
const {
  component: InflowSheet,
  state: inflowState,
  slow: inflowSlow,
  load: loadInflow,
} = useLazyComponent(() => loadIncome().then((m) => m.InflowSheet));

const TYPES = ['balance', 'transfer', 'inflow', 'expense'] as const;
type OperationType = (typeof TYPES)[number];

const props = withDefaults(defineProps<{ type?: OperationType }>(), { type: 'balance' });
const open = defineModel<boolean>('open', { default: false });

const { t } = useI18n();
const type = ref<OperationType>(props.type);

const types = computed(() => TYPES.map((value) => ({ value, label: t(`quick.types.${value}`) })));
const isType = (v: string): v is OperationType => (TYPES as readonly string[]).includes(v);
function pick(value: string) {
  if (isType(value)) type.value = value;
}
const { opened } = provideSheetSwitch();
watch(open, (now) => {
  if (!now) return;
  type.value = props.type;
  opened();
});

/*
 * Fetched when the inflow is asked for with the sheet open — never before, and
 * again on every such ask after a failure: closing the fallback and opening the
 * "+" once more is the retry.
 */
watch(
  () => open.value && type.value === 'inflow',
  (wanted) => {
    if (wanted) loadInflow();
  },
  { immediate: true },
);
</script>

<template>
  <RecordBalanceSheet
    v-if="type === 'balance'"
    v-model:open="open"
    :types="types"
    :type="type"
    @update:type="pick"
  />

  <TransferSheet
    v-else-if="type === 'transfer'"
    v-model:open="open"
    :types="types"
    :type="type"
    @update:type="pick"
  />

  <ExpenseSheet
    v-else-if="type === 'expense'"
    :open="open"
    :types="types"
    :type="type"
    @update:open="open = $event"
    @update:type="pick"
    @done="open = false"
  />

  <component
    :is="InflowSheet"
    v-else-if="InflowSheet"
    :open="open"
    :types="types"
    :type="type"
    @update:open="open = $event"
    @update:type="pick"
  />

  <!-- Nothing for the first moment of a fetch: a chunk already cached must not flash a skeleton. -->
  <SheetFallback
    v-else-if="inflowState === 'failed' || inflowSlow"
    :open="open"
    :title="t('quick.types.inflow')"
    :state="inflowState === 'failed' ? 'failed' : 'loading'"
    @update:open="open = $event"
  >
    <SegmentedControl
      wrap
      :model-value="type"
      :options="types"
      :aria-label="t('quick.type')"
      @update:model-value="pick"
    />
  </SheetFallback>
</template>
