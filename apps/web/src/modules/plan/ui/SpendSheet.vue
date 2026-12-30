<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { CreateSpendInput, BudgetDto } from '@magermoney/contracts';
import { Decimal, budgetPeriod } from '@magermoney/domain';
import {
  Button,
  Skeleton,
  QuickActionSheet,
  InputRow,
  SelectRow,
  NoteRow,
  amountsHidden,
  revealFirst,
  useSheetStart,
  type KindOption,
  type AmountLocale,
} from '@magermoney/ui';
import { ACCOUNTS_KEY, RecordBalanceSheet, useAccounts, useAccountMoney } from '@/modules/accounts';
import { BUDGETS_KEY, useBudgets } from '@/modules/budgets';
import { AppCurrencySelect, useCurrencies } from '@/modules/currencies';
import { useSnapshots } from '@/modules/snapshots';
import { useExpenses } from '@/modules/expenses';
import { usePurchaseDecision } from './use-purchase-decision';
import PurchaseQuestion from './PurchaseQuestion.vue';
import {
  seenOf,
  useLastSpendAccount,
  useQuickSpend,
  useStatement,
  useWaitingSpends,
} from '@/modules/spends';
import { queueStuck } from '@/shared/api/offline-write';
import { ApiError, isUnanswered } from '@/shared/api/client';
import { useOnline } from '@/shared/api/online';
import { isPendingId } from '@/shared/api/pending-ids';
import type { RefusedWrite } from '@/shared/api/unsaved-writes';
import { useToday } from '@/shared/dates/today';

import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { useReadRegion } from '@/shared/query/screen-state';
import { useEarlyTap } from '@/shared/layout/double-tap';
import { SavedBeforeError } from '@/shared/api/idempotency';
import { SavedBefore, useRecorded, useWriteHold } from '@/shared/forms';
import { usePurchaseWords } from './purchase-words';

const props = defineProps<{
  open: boolean;
  types?: readonly KindOption[] | undefined;
  type?: string | undefined;
  budgetId?: string | undefined;
  draft?: CreateSpendInput | undefined;
  refused?: RefusedWrite | undefined;
}>();
const emit = defineEmits<{
  'update:open': [boolean];
  'update:type': [string];
  saved: [id?: string];
}>();
const { t, locale } = usePurchaseWords();
const { shown: opened, early } = useEarlyTap();
const previous = shallowRef<SavedBeforeError>();
function openSaved() {
  emit('saved', props.refused?.id);
  emit('update:open', false);
}
const accounts = useAccounts();
const budgets = useBudgets();
const expenses = useExpenses();
const snapshots = useSnapshots();
const {
  state,
  retry: readAgain,
  retrying,
} = useReadRegion({ keys: () => [ACCOUNTS_KEY, BUDGETS_KEY] });
const currencies = useCurrencies();

const today = useToday();
const online = useOnline();
const { money, needsCode } = useAccountMoney();
const purchase = useQuickSpend();
const hold = useWriteHold('spend', () => props.open);
const written = useRecorded(hold.told);
const active = computed(() => accounts.accounts.value.filter((a) => !a.archivedAt));
const suggested = useLastSpendAccount(active);
const selected = ref('');
const accountId = computed(() => selected.value || suggested.value);
const account = useStatement(computed(() => active.value.find((a) => a.id === accountId.value)));
const selectedBudget = ref('');
const budget = computed(() => budgets.dtos.value.find((b) => b.id === selectedBudget.value));
const amount = ref('');
const invalid = ref(false);
const chosen = ref('');
const day = ref<string>();
const date = computed(() => day.value ?? today.value);
const unfinished = ref(false);
const badDate = computed(() => !date.value || unfinished.value || date.value > today.value);
const past = computed(() => {
  if (badDate.value || !snapshots.isLoaded.value) return false;
  const period = budgetPeriod(snapshots.snapshots.value, today.value);
  // A new purchase on the day of a close is recorded after that close.
  return date.value < (period.close?.takenOn ?? period.from);
});
const note = ref('');
const answer = ref<CreateSpendInput['way']>();
const tried = ref(false);
const error = ref('');
const correcting = ref(false);
const retry = shallowRef<CreateSpendInput>();
const busy = hold.held;
// The previous debit stays pending through the read that supplies its new
// balance stamp. Offline and parked writes still go through the queue.
const waiting = useWaitingSpends();
const awaitingBalance = ref(false);
const BALANCE_WAIT_MS = 10_000;
watch(
  () => {
    if (!props.open || !online.value || queueStuck.value || busy.value) return;
    return waiting.value.findLast(
      ({ input }) => input.accountId === accountId.value && input.way === 'debit',
    )?.at;
  },
  (at, _, cleanup) => {
    // Switching accounts must not restart the wait. After it the server checks seen.
    const elapsed = at ? Math.max(0, Date.now() - Date.parse(at)) : BALANCE_WAIT_MS;
    awaitingBalance.value = elapsed < BALANCE_WAIT_MS;
    if (!awaitingBalance.value) return;
    const timer = setTimeout(() => (awaitingBalance.value = false), BALANCE_WAIT_MS - elapsed);
    cleanup(() => clearTimeout(timer));
  },
  { immediate: true },
);
const code = computed(
  () =>
    chosen.value ||
    budget.value?.currency ||
    account.value?.currency ||
    currencies.value[0]?.code ||
    '',
);
const scale = computed(() => currencies.value.find((c) => c.code === code.value)?.scale ?? 2);
const activeOn = (b: Pick<BudgetDto, 'activeFrom' | 'activeTo'>) =>
  b.activeFrom <= date.value && (!b.activeTo || date.value <= b.activeTo);
const planned = computed(() => expenses.dtos.value.some(activeOn));
const options = computed(() => [
  ...budgets.dtos.value
    .filter((b) => activeOn(b) || b.id === selectedBudget.value)
    .map((b) => ({ label: b.name, value: b.id })),
  { label: t('purchase.none'), value: '' },
]);
const choices = computed(() =>
  active.value.map((a) => ({ value: a.id, label: a.name + ' · ' + a.currency })),
);
const validAmount = computed(
  () =>
    !amountsHidden() &&
    !invalid.value &&
    !!amount.value &&
    new Decimal(amount.value).isPositive() &&
    !new Decimal(amount.value).isZero(),
);
const { price, budgetPrice, way, shown, formatted, effect, tooMuch, rates, prompt } =
  usePurchaseDecision({
    account,
    amount,
    code,
    date,
    validAmount: computed(() => validAmount.value && !badDate.value),
    answer,
    busy,
    budgetCurrency: computed(() => budget.value?.currency),
  });
const accountError = computed(() => {
  if (!accounts.isLoaded.value) return;
  if (error.value === 'accountGone' || (accountId.value && !account.value))
    return t('purchase.accountGone');
  if (account.value?.balance === null || error.value === 'balance_required')
    return t('purchase.first');
  if (!accountId.value && tried.value) return t('accounts.balance.accountRequired');
  if (
    !amountsHidden() &&
    !retry.value &&
    account.value?.balance != null &&
    (tooMuch.value || error.value === 'INSUFFICIENT_FUNDS')
  )
    return t('purchase.short', { amount: shown(account.value.balance) });
  return undefined;
});
const budgetError = computed(() => {
  if (!budgets.isLoaded.value) return;
  const b = budget.value;
  if (error.value === 'budgetGone' || (selectedBudget.value && !b)) return t('purchase.budgetGone');
  if (b && !badDate.value && !activeOn(b)) {
    const starts = b.activeFrom > date.value;
    return t(starts ? 'purchase.starts' : 'purchase.ended', {
      name: b.name,
      date: formatted(starts ? b.activeFrom : b.activeTo!),
    });
  }
  if (error.value === 'budget_inactive') return t('purchase.inactive');
  return undefined;
});
const amountError = computed(() => {
  if (amountsHidden()) return;
  if (error.value === 'RATE_MISSING') {
    const missing = [code.value, account.value?.currency, budget.value?.currency].find(
      (c) => c && c !== 'USD' && !rates.table.value?.rateOf(c).isOk(),
    );
    return t('purchase.rate', { code: missing ?? code.value });
  }
  if (error.value === 'amount_too_small') return t('purchase.tiny');
  if (tried.value && !validAmount.value) return t('form.amountRequired');
  return undefined;
});
// A new statement can introduce a question below the fold on a small phone.
const choice = useTemplateRef<InstanceType<typeof PurchaseQuestion>>('choice');
watch(
  error,
  (reason) => {
    if (reason !== 'spend_balance_changed') return;
    requestAnimationFrame(() => {
      const el = choice.value?.$el as HTMLElement | undefined;
      if (props.open && el?.isConnected) el.scrollIntoView({ block: 'nearest' });
    });
  },
  { flush: 'post' },
);
const general = computed(() => {
  switch (error.value) {
    case 'spend_balance_changed':
      return t('purchase.changed');
    case 'spends_read_only':
      return t('errors.spendsReadOnly');
    case 'lost':
      return t('purchase.lost');
    case 'failed':
      return t('purchase.failed');
    default:
      return '';
  }
});
watch(
  [
    accountId,
    date,
    amount,
    code,
    invalid,
    () => account.value?.stated?.id,
    () => account.value?.stated?.version,
    () => account.value?.current?.id,
    () => account.value?.current?.version,
  ],
  () => {
    answer.value = undefined;
    tried.value = false;
    error.value = '';
  },
  { flush: 'sync' },
);
watch(selectedBudget, () => {
  error.value = '';
});
useSheetStart(
  () => props.open,
  () => {
    hold.opened();
    previous.value = undefined;
    const d = props.draft;
    purchase.fresh(props.refused?.key);
    selected.value = d?.accountId ?? '';
    selectedBudget.value = d?.budgetId ?? props.budgetId ?? '';
    chosen.value = d?.currency ?? '';
    amount.value = d?.amount ?? '';
    note.value = d?.note ?? '';
    day.value = d?.spentOn;
    tried.value = false;
    invalid.value = false;
    answer.value = undefined;
    retry.value = undefined;
    error.value = '';
  },
);
function typeAmount(value: string) {
  // Once typing starts an archive or a later account suggestion must not
  // silently move this purchase onto another card.
  if (value && !selected.value && account.value) selected.value = account.value.id;
  if (value && !chosen.value) chosen.value = code.value;
  amount.value = value;
}
async function submit() {
  if (early() || !revealFirst() || busy.value || awaitingBalance.value) return;
  tried.value = true;
  const a = account.value;
  if (
    !retry.value &&
    (!a ||
      a.balance === null ||
      !way.value ||
      !validAmount.value ||
      accountError.value ||
      budgetError.value ||
      amountError.value ||
      badDate.value)
  )
    return;
  const input = retry.value ?? {
    accountId: a!.id,
    budgetId: selectedBudget.value || null,
    amount: amount.value,
    currency: code.value,
    spentOn: date.value,
    way: way.value!,
    seen: seenOf(a!),
    note: note.value.trim() || null,
    ...((!online.value || isPendingId(a!.stated?.id ?? '')) && { queued: true }),
  };
  const release = hold.take();
  if (!release) return;
  const here = hold.here();
  const id = props.refused?.id;
  const name = budget.value?.name ?? t('purchase.none');
  const cost = price.value;
  error.value = '';
  try {
    const saved = await purchase.create(input, cost, budgetPrice.value);
    hold.done();
    emit('saved', id);
    if (here()) emit('update:open', false);
    const undo = saved === 'parked' ? undefined : purchase.undoOf(saved);
    opened();
    written({
      earlyUndo: early,
      parked: saved === 'parked',
      what: () =>
        amountsHidden()
          ? name
          : t('purchase.saved', { budget: name, amount: money(input.amount, input.currency) }),
      undo: undo?.undo,
      left: () => t(undo?.same() ? 'purchase.sameAfter' : 'purchase.undo'),
    });
  } catch (e) {
    release();
    if (hold.leftWith(e)) return;
    if (e instanceof SavedBeforeError) {
      previous.value = e;
      return;
    }
    if (isUnanswered(e) || !(e instanceof ApiError)) {
      retry.value = input;
      error.value = 'lost';
      return;
    }
    retry.value = undefined;
    if (e.status === 409 && e.code === 'spend_balance_changed') opened();
    if (e.status === 404) {
      await Promise.all([budgets.refetch(), accounts.refetch()]);
      error.value = account.value ? 'budgetGone' : 'accountGone';
    } else
      error.value = [
        'spends_read_only',
        'spend_balance_changed',
        'budget_inactive',
        'balance_required',
        'RATE_MISSING',
        'INSUFFICIENT_FUNDS',
        'amount_too_small',
      ].includes(e.code)
        ? e.code
        : 'failed';
  }
}
</script>
<template>
  <QuickActionSheet
    :open="open"
    bar-action
    :title="t('quick.types.spend')"
    :amount="amount"
    :amount-label="t('purchase.amount')"
    :amount-error="amountError"
    :amount-invalid-text="t('money.checkAmount', { scale })"
    :code="code"
    :show-code="needsCode(code)"
    :scale="scale"
    :locale="locale as AmountLocale"
    :types="types"
    :type="type"
    :type-label="t('quick.type')"
    :confirm-label="t(retry ? 'purchase.retry' : 'purchase.save')"
    :close-label="t('sheet.close')"
    :busy="busy"
    :frozen="!!retry"
    :busy-label="t('pending.recording')"
    :waits="state !== 'ready'"
    :held-by="awaitingBalance ? t('purchase.updatingBalance') : undefined"
    data-testid="spend-form"
    @shown="opened"
    @update:open="!early() && emit('update:open', $event)"
    @update:type="!early() && emit('update:type', $event)"
    @update:amount="typeAmount"
    @amount-invalid-change="invalid = $event"
    @confirm="submit"
  >
    <template #currency>
      <AppCurrencySelect
        :model-value="code"
        variant="compact"
        :label="t('purchase.currency')"
        :frequent="[budget?.currency, account?.currency].filter((c): c is string => !!c)"
        data-testid="spend-currency"
        @update:model-value="chosen = $event"
        @pick="chosen = $event"
      />
    </template>
    <template #fields>
      <Skeleton v-if="state === 'loading'" class="h-14 w-full rounded-lg" />
      <ReadProblem
        v-else-if="state !== 'ready'"
        :state="state"
        :title="t('purchase.read')"
        :pending="retrying"
        @retry="!early() && readAgain()"
      />
      <template v-else>
        <SelectRow
          v-model="selectedBudget"
          :label="t('purchase.budget')"
          :options="options"
          :hint="planned ? t('purchase.plan') : undefined"
          :error="budgetError"
          data-testid="spend-budget"
        />
        <SelectRow
          v-if="choices.length !== 1 || !account"
          :model-value="accountId"
          :label="t('purchase.account')"
          :placeholder="t('accounts.balance.accountRequired')"
          :options="choices"
          :error="accountError"
          required
          data-testid="spend-account"
          @update:model-value="selected = $event"
        />
        <p v-else-if="accountError" role="alert" class="text-destructive text-sm">
          {{ accountError }}
        </p>
        <Button
          v-if="account?.balance === null"
          variant="outline"
          @click="!early() && (correcting = true)"
        >
          {{ t('purchase.balance') }}
        </Button>
        <InputRow
          :model-value="date"
          :label="t('purchase.day')"
          type="date"
          :max="today"
          required
          :empty-text="t('form.dateEmpty')"
          :invalid-text="t('form.dateUnfinished')"
          :error="badDate ? t('purchase.badDay') : undefined"
          data-testid="spend-day"
          @invalid-change="unfinished = $event"
          @update:model-value="day = $event"
        />
        <PurchaseQuestion
          v-if="prompt && !retry"
          ref="choice"
          v-model="answer"
          :prompt="prompt"
          :tried="tried"
        />
        <NoteRow
          v-model="note"
          :label="t('purchase.note')"
          maxlength="1000"
          data-testid="spend-note"
        />
      </template>
    </template>
    <template #above>
      <p
        v-if="general"
        class="text-destructive pb-2 text-sm"
        role="alert"
        data-testid="spend-error"
      >
        {{ general }}
      </p>
      <p
        v-if="!retry && effect && !tooMuch"
        class="pb-2 text-sm"
        role="status"
        data-testid="spend-result"
      >
        {{ effect }}
      </p>
      <p v-if="past" class="text-muted-foreground pb-2 text-sm">
        {{ t('purchase.past') }}
      </p>
    </template>
    <SavedBefore
      :failure="previous"
      :to="() => '/accounts/' + accountId"
      @open="openSaved"
      @another="submit"
    />
  </QuickActionSheet>
  <RecordBalanceSheet v-if="correcting" v-model:open="correcting" :account-id="accountId" />
</template>
