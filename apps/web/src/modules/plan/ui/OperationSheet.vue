<script setup lang="ts">
/**
 * What the "+" opens (reference slide 13): one sheet, and a segment at the top
 * that says which of the three things is being written — a transfer, an
 * expense, an inflow. The inflow took the income source's place: money that
 * arrived is written down every few days, a source is set up once, and the
 * segment belongs to what is written most.
 *
 * The segment is the whole point of the pattern: picking the kind of operation
 * is part of writing it down, not a menu in front of it. That is what takes
 * «three taps before an expense can be written down» to one.
 *
 * Only one sheet is mounted at a time, so switching kind starts a clean form
 * rather than carrying a half-typed expense into a transfer, where none of its
 * fields mean anything.
 *
 * The Plan owns this because it is where the three modules already meet: it
 * composes them through their public barrels, and no data module has to learn
 * about its siblings' screens.
 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { SegmentedControl } from '@magermoney/ui';
import { ExpenseSheet } from '@/modules/expenses';
import { TransferSheet } from '@/modules/transfers';
import { retryingImport, useLazyComponent } from '@/shared/layout/lazy-component';
import SheetFallback from '@/shared/layout/SheetFallback.vue';

/**
 * Lazy, unlike its two neighbours: the income barrel is otherwise reached only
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

const TYPES = ['transfer', 'expense', 'inflow'] as const;
type OperationType = (typeof TYPES)[number];

const props = withDefaults(defineProps<{ type?: OperationType }>(), { type: 'expense' });
const open = defineModel<boolean>('open', { default: false });

const { t } = useI18n();
const type = ref<OperationType>(props.type);

const types = computed(() => TYPES.map((value) => ({ value, label: t(`quick.types.${value}`) })));
const isType = (v: string): v is OperationType => (TYPES as readonly string[]).includes(v);
function pick(value: string) {
  if (isType(value)) type.value = value;
}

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
  <TransferSheet
    v-if="type === 'transfer'"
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
      :model-value="type"
      :options="types"
      :aria-label="t('quick.type')"
      @update:model-value="pick"
    />
  </SheetFallback>
</template>
