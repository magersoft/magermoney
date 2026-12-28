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
 * Every kind is a form of its own: a half-typed expense means nothing to a
 * transfer. A kind that was looked at stays mounted, closed, until the whole
 * sheet is closed, so coming back to it finds what was typed there.
 *
 * The Plan owns this because it is where the modules already meet: it
 * composes them through their public barrels, and no data module has to learn
 * about its siblings' screens.
 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ArrowDownLeftIcon, ArrowLeftRightIcon, ArrowUpRightIcon, WalletIcon } from '@lucide/vue';
import { KindPicker, provideSheetSwitch, type KindOption } from '@magermoney/ui';
import { RecordBalanceSheet } from '@/modules/accounts';
import { retryingImport, useLazyComponent } from '@/shared/layout/lazy-component';
import SheetFallback from '@/shared/layout/SheetFallback.vue';

// The first tap must open a balance even while Home is still loading.
// The other forms can share the closable fallback and the segment switch.
const loadIncome = retryingImport(() => import('@/modules/income'), 'InflowSheet');
const loadTransfer = retryingImport(() => import('@/modules/transfers'), 'TransferSheet');
const loadExpense = retryingImport(() => import('@/modules/expenses'), 'ExpenseSheet');
const sheets = {
  inflow: useLazyComponent(() => loadIncome().then((m) => m.InflowSheet)),
  transfer: useLazyComponent(() => loadTransfer().then((m) => m.TransferSheet)),
  expense: useLazyComponent(() => loadExpense().then((m) => m.ExpenseSheet)),
};
const { component: InflowSheet } = sheets.inflow;
const { component: TransferSheet } = sheets.transfer;
const { component: ExpenseSheet } = sheets.expense;

const TYPES = ['balance', 'transfer', 'inflow', 'expense'] as const;
type OperationType = (typeof TYPES)[number];

const props = withDefaults(defineProps<{ type?: OperationType }>(), { type: 'balance' });
const open = defineModel<boolean>('open', { default: false });

const { t } = useI18n();
const type = ref<OperationType>(props.type);

/* The arrows are the way the money goes; what only lies has none. */
const MARKS = {
  balance: { icon: WalletIcon },
  transfer: { icon: ArrowLeftRightIcon },
  inflow: { icon: ArrowDownLeftIcon, tone: 'in' },
  expense: { icon: ArrowUpRightIcon, tone: 'out' },
} as const;
/* One word in the row; that an expense is a regular one is in its name, in the sheet's title and under it (Q-2). */
const types = computed<KindOption[]>(() =>
  TYPES.map((value) => ({
    ...MARKS[value],
    value,
    label: t(value === 'expense' ? 'quick.expenseShort' : `quick.types.${value}`),
    ...(value === 'expense' && { name: t('quick.types.expense') }),
  })),
);
const isType = (v: string): v is OperationType => (TYPES as readonly string[]).includes(v);
function pick(value: string) {
  if (isType(value)) type.value = value;
}
/** The kinds shown in this opening; each new one starts them all afresh. */
const seen = ref<ReadonlySet<OperationType>>(new Set());
const opening = ref(0);
const { opened, writtenKind } = provideSheetSwitch(() => type.value);
watch(
  open,
  (now) => {
    if (now) {
      type.value = props.type;
      opening.value += 1;
      opened();
      // A speculative import offline before installation poisons WebKit's
      // module map. The list of refused writes also needs the transfer file.
      // An explicit choice below always tries, even without a controller.
      if (navigator.onLine !== false || navigator.serviceWorker?.controller) {
        sheets.transfer.load();
        sheets.expense.load();
      }
    }
    /* Closed, the one on screen is left to give the focus back; the others go with what was typed. */
    seen.value = new Set([type.value]);
  },
  { immediate: true },
);
/* A slow answer may come after the person went on to another kind: that one is not closed over them. */
function show(kind: OperationType, now: boolean) {
  if (kind === type.value) open.value = now;
}
/** And what was written must not wait there as if it still had to be. */
function written(kind: OperationType) {
  if (kind !== type.value) seen.value = new Set([...seen.value].filter((k) => k !== kind));
}
watch(type, (now) => (seen.value = new Set([...seen.value, now])));

const current = computed(() => (type.value === 'balance' ? undefined : sheets[type.value]));
watch(
  () => open.value && current.value,
  (wanted) => {
    if (wanted) wanted.load();
  },
  { immediate: true },
);
const fallback = computed(() => {
  const part = current.value;
  if (part?.state.value === 'failed' || part?.state.value === 'late') return part.state.value;
  if (part?.slow.value) return 'loading';
  return undefined;
});
</script>

<template>
  <RecordBalanceSheet
    v-if="seen.has('balance')"
    :key="`balance-${opening}`"
    :open="open && type === 'balance'"
    :types="types"
    :type="type"
    @update:open="show('balance', $event)"
    @saved="written('balance')"
    @update:type="pick"
  />

  <TransferSheet
    v-if="TransferSheet && seen.has('transfer')"
    :key="`transfer-${opening}`"
    :open="open && type === 'transfer'"
    :types="types"
    :type="type"
    @update:open="show('transfer', $event)"
    @saved="written('transfer')"
    @update:type="pick"
  />

  <ExpenseSheet
    v-if="ExpenseSheet && seen.has('expense')"
    :key="`expense-${opening}`"
    :open="open && type === 'expense'"
    :types="types"
    :type="type"
    @update:open="show('expense', $event)"
    @update:type="pick"
    @done="
      written('expense');
      show('expense', false);
    "
  />

  <component
    :is="InflowSheet"
    v-if="InflowSheet && seen.has('inflow')"
    :key="`inflow-${opening}`"
    :open="open && type === 'inflow'"
    :types="types"
    :type="type"
    @update:open="show('inflow', $event)"
    @saved="written('inflow')"
    @update:type="pick"
  />

  <!-- Nothing for the first moment of a fetch: a chunk already cached must not flash a skeleton. -->
  <SheetFallback
    v-if="fallback"
    :key="opening + type"
    :draft="writtenKind()"
    :open="open"
    :title="t(`quick.types.${type}`)"
    :state="fallback"
    @return="pick"
    @update:open="open = $event"
  >
    <KindPicker
      :model-value="type"
      :options="types"
      :aria-label="t('quick.type')"
      @update:model-value="pick"
    />
  </SheetFallback>
</template>
