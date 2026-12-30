<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef } from 'vue';
import type { BalanceEntryDto, SpendsFromBalanceInput } from '@magermoney/contracts';
import {
  Button,
  MoneyInput,
  QuickActionSheet,
  amountsHidden,
  revealFirst,
  useToast,
  Skeleton,
} from '@magermoney/ui';
import { useCurrencies } from '@/modules/currencies';
import { useDistribution } from '@/modules/spends';
import { isTold } from '@/shared/api/late-answers';
import { ApiError, isUnanswered, NotSentError } from '@/shared/api/client';
import { useApi } from '@/shared/api/use-api';
import { useOnline } from '@/shared/api/online';
import { localDay } from '@/shared/dates/today';
import { LeaveGuard, RecordedLine, useWriteHold } from '@/shared/forms';
import { formatMoney, type MoneyLocale } from '@/shared/money/format';
import {
  allocation,
  revisedFall,
  toggleAmount,
  type Distribution,
} from '../application/distribution';
import { useAccountMoney } from '../application/use-account-money';
import { useDeleteBalance } from '../application/use-record-balance';
import { useBudgetRows } from '../application/use-budget-rows';
import { accountsApi } from '../infrastructure/accounts-api';
import { useDistributionWords } from './distribution-words';

const { question, position, count } = defineProps<{
  question: Distribution;
  position: number;
  count: number;
}>();
const emit = defineEmits<{
  close: [];
  next: [];
  correct: [value: { accountId: string; entry?: BalanceEntryDto }];
}>();
const { t, locale } = useDistributionWords();
const { toast } = useToast();
const online = useOnline();
const { account } = question;
const code = account.currency;
const currencies = useCurrencies();
const scale = computed(() => currencies.value.find((c) => c.code === code)?.scale ?? 2);
const lang = computed(() => locale.value as MoneyLocale);
const { money } = useAccountMoney();
const show = (n: string) => money(n, code);
const spoken = (n: string) =>
  formatMoney(n, code, lang.value, { scale: scale.value, spoken: true });
const rows = useBudgetRows(question);
const entry = shallowRef(question.entry);
const values = ref<Record<string, string>>({});
const invalid = ref<Record<string, boolean>>({});
const anyInvalid = computed(() => Object.values(invalid.value).some(Boolean));
const split = computed(() => (amountsHidden() ? null : allocation(entry.value.fell, values.value)));
const dirty = () => anyInvalid.value || Object.values(values.value).some(Boolean);
const guard = useTemplateRef<InstanceType<typeof LeaveGuard>>('guard');
const api = accountsApi(useApi());
const send = useDistribution();
const hold = useWriteHold('record', () => true);
const { remove } = useDeleteBalance();
const undoing = ref(false);
const correcting = ref(false);
const saving = hold.held;
const busy = computed(() => saving.value || undoing.value || correcting.value);
const retry = shallowRef<SpendsFromBalanceInput>();
const failure = ref<
  | 'removed'
  | 'changed'
  | 'noFall'
  | 'moved'
  | 'protected'
  | 'error'
  | 'undoFailed'
  | 'readOnly'
  | 'lost'
  | 'gone'
>();
const stale = computed(
  () => failure.value === 'removed' || failure.value === 'noFall' || failure.value === 'moved',
);
const blocked = computed(() => stale.value || failure.value === 'protected');
const frozen = computed(() => busy.value || !!retry.value || blocked.value);
const recorded = () =>
  amountsHidden()
    ? t('distribute.recordedHidden')
    : t('distribute.recorded', { amount: show(entry.value.amount) });
const shownLine = {
  last: computed(() => ({ parked: false, what: recorded, undo: () => remove(entry.value) })),
  undoing: computed(() => undoing.value),
  outcome: computed(() => undefined),
};
const selected = computed(() => !!split.value && (split.value.rows.length > 0 || anyInvalid.value));
const confirm = computed(() =>
  !selected.value || blocked.value ? '' : t(retry.value ? 'distribute.retry' : 'distribute.save'),
);
const disabled = computed(
  () =>
    !online.value ||
    undoing.value ||
    !!split.value?.over ||
    anyInvalid.value ||
    !split.value?.rows.length ||
    (!retry.value && rows.value.some((b) => b.missing && values.value[b.id])),
);
const message = computed(() => {
  if (!online.value) return t('distribute.offline');
  if (!failure.value) return '';
  if (failure.value === 'changed')
    return amountsHidden() ? '' : t('distribute.changed', { amount: show(entry.value.fell) });
  return t('distribute.' + failure.value);
});
// Keep the announcement inside this sheet so masking or dismissal also removes the amounts.
const picked = ref<string>();
const announcement = computed(() => {
  const id = picked.value;
  if (!id || !split.value || anyInvalid.value || split.value.over) return '';
  return t('distribute.checked', {
    budget: question.budgets.find((b) => b.id === id)?.name,
    amount: spoken(values.value[id] || '0'),
    rest: spoken(split.value.left),
  });
});
function toggle(id: string) {
  if (!revealFirst() || frozen.value || anyInvalid.value) return;
  values.value[id] = toggleAmount(entry.value.fell, values.value, id);
  picked.value = id;
}
function typeAmount(id: string, value: string) {
  picked.value = undefined;
  values.value[id] = value;
}
function close() {
  guard.value?.ask(() => emit('close'));
}

async function refresh() {
  const journal = await api.balances(account.id);
  const [now, prior] = journal;
  if (!now) {
    failure.value = 'removed';
    return;
  }
  if (now.id !== entry.value.id) {
    failure.value = journal.some((item) => item.id === entry.value.id) ? 'moved' : 'removed';
    return;
  }
  if (!now.version || !prior) {
    failure.value = 'noFall';
    return;
  }
  const fall = revisedFall(prior.amount, now.amount);
  if (!fall) {
    failure.value = 'noFall';
    return;
  }
  if (localDay(now.recordedAt) !== question.day) {
    failure.value = 'moved';
    return;
  }
  entry.value = { ...now, version: now.version, fell: fall };
  failure.value = 'changed';
}

async function save() {
  if (!revealFirst() || busy.value || disabled.value || blocked.value || !split.value) return;
  const release = hold.take();
  if (!release) return;
  const { id, version } = entry.value;
  const body = retry.value ?? {
    entry: { id, version },
    spentOn: question.day,
    rows: split.value.rows,
  };
  const total = split.value.total;
  const names = body.rows
    .map((row) => question.budgets.find((b) => b.id === row.budgetId)?.name)
    .join(', ');
  failure.value = undefined;
  try {
    const saved = await send(body);
    hold.done();
    emit('next');
    if (isTold(saved)) return;
    toast(
      () =>
        amountsHidden()
          ? t('distribute.savedHidden')
          : t('distribute.saved', { amount: show(total) }),
      { description: () => names },
    );
  } catch (error) {
    if (hold.leftWith(error)) return;
    if (error instanceof NotSentError) failure.value = 'error';
    else if (error instanceof ApiError && error.code === 'spends_read_only')
      failure.value = 'readOnly';
    else if (isUnanswered(error) || !(error instanceof ApiError) || error.status >= 500) {
      retry.value = body;
      failure.value = 'lost';
    } else {
      retry.value = undefined;
      if (
        error.code === 'spend_balance_changed' ||
        error.code === 'distribution_too_large' ||
        error.status === 404
      ) {
        try {
          await refresh();
          if (error.status === 404 && failure.value === 'changed') failure.value = 'gone';
        } catch {
          failure.value = 'error';
        }
      } else failure.value = 'error';
    }
    release();
  }
}
async function undo() {
  if (!revealFirst() || frozen.value || !online.value) return;
  const stop = hold.wait();
  undoing.value = true;
  try {
    await shownLine.last.value.undo();
    emit('close');
  } catch (e) {
    failure.value =
      e instanceof ApiError && e.code === 'balance_has_spends'
        ? 'protected'
        : e instanceof ApiError && e.code === 'entry_not_latest'
          ? 'moved'
          : 'undoFailed';
  } finally {
    stop();
    undoing.value = false;
  }
}
async function correct() {
  if (!revealFirst() || busy.value || !online.value) return;
  if (failure.value === 'moved') return emit('correct', { accountId: account.id });
  correcting.value = true;
  try {
    const [latest] = await api.balances(account.id);
    if (latest?.id !== entry.value.id) {
      failure.value = 'moved';
      return;
    }
    emit('correct', { accountId: account.id, entry: latest });
  } catch {
    failure.value = 'undoFailed';
  } finally {
    correcting.value = false;
  }
}
</script>

<template>
  <QuickActionSheet
    open
    row-amounts
    amount=""
    amount-label=""
    :code="code"
    :title="
      amountsHidden() || stale
        ? t('distribute.hidden')
        : t('distribute.title', { amount: show(entry.fell) })
    "
    :description="
      count > 1
        ? t('distribute.position', { position, count, account: account.name })
        : account.name
    "
    :close-label="t('sheet.close')"
    :confirm-label="confirm"
    :busy="saving"
    :busy-label="t('pending.recording')"
    :waits="disabled"
    data-testid="distribution"
    @update:open="close"
    @confirm="save"
  >
    <template #fields>
      <RecordedLine
        v-if="!stale"
        compact
        :line="shownLine"
        :disabled="(frozen && !undoing) || !online"
        @undo="undo"
      />
      <span class="sr-only" aria-live="polite" data-testid="distribution-said">{{
        announcement
      }}</span>
      <ul class="divide-border/60 divide-y split-list" data-testid="distribution-rows">
        <li
          v-for="row in rows"
          :key="row.id"
          class="split-row flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 py-1.5"
        >
          <button
            type="button"
            class="text-ink hover:text-accent focus-visible:outline-ring flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-md text-start outline-offset-2 focus-visible:outline-2"
            :disabled="frozen || !!row.missing || anyInvalid"
            :aria-pressed="!amountsHidden() && !!values[row.id]"
            :data-testid="'allocate-' + row.id"
            @click="toggle(row.id)"
          >
            <span class="max-w-full break-words font-medium">{{ row.name }}</span>
            <span
              v-if="row.left && !row.missing"
              class="text-muted-foreground max-w-full text-sm break-words"
              >{{
                t(row.left.isNegative() ? 'distribute.overLimit' : 'distribute.left', {
                  amount: money(row.left.amount.abs().toFixed(), row.currency),
                })
              }}</span
            >
            <span v-if="row.missing && !row.loading" class="text-muted-foreground text-sm">{{
              t('distribute.unpriced', { code: row.missing })
            }}</span>
          </button>
          <Skeleton v-if="row.loading" class="h-11 w-28" />
          <label
            v-else
            class="split-field bg-surface-sunken flex h-11 min-w-0 items-center gap-1 rounded-lg px-2 focus-within:ring-2 focus-within:ring-ring"
          >
            <MoneyInput
              :model-value="values[row.id] ?? ''"
              :currency="code"
              :scale="scale"
              :locale="lang"
              :disabled="frozen || !!row.missing"
              :aria-label="t('distribute.field', { budget: row.name, code })"
              class="h-11 min-w-0 border-0 bg-transparent p-0 text-right text-base focus-visible:ring-0"
              placeholder="0"
              @update:model-value="typeAmount(row.id, $event)"
              @invalid-change="invalid[row.id] = $event"
            />
            <span class="text-muted-foreground text-xs">{{ code }}</span>
          </label>
          <p v-if="invalid[row.id] && !amountsHidden()" class="text-destructive w-full text-sm">
            {{ t('money.checkAmount', { scale }) }}
          </p>
        </li>
      </ul>
    </template>
    <template #above>
      <div
        v-if="split && !anyInvalid && !blocked"
        data-testid="distribution-rest"
        class="border-border border-t py-2 break-words group-data-keyboard/sheet:text-sm"
        :class="split.over && 'text-destructive'"
        :role="split.over ? 'alert' : undefined"
      >
        {{ t(split.over ? 'distribute.excess' : 'distribute.rest', { amount: show(split.left) }) }}
        <p
          v-if="!message && !split.over && split.left !== '0'"
          class="text-muted-foreground mt-1 text-sm group-data-keyboard/sheet:hidden"
        >
          {{ t('distribute.hint') }}
        </p>
      </div>
      <div
        v-if="message"
        role="alert"
        class="pb-2 text-sm break-words"
        data-testid="distribution-error"
      >
        {{ message }}
        <Button
          v-if="online && (failure === 'protected' || failure === 'moved')"
          variant="outline"
          class="mt-2 min-h-11 h-auto max-w-full whitespace-normal"
          :pending="correcting"
          :pending-label="t('pending.checking')"
          @click="correct"
        >
          {{ t(failure === 'protected' ? 'distribute.fix' : 'distribute.again') }}
        </Button>
      </div>
    </template>
    <template #beside>
      <Button
        type="button"
        variant="outline"
        class="h-auto min-h-[48px] max-w-full grow whitespace-normal px-3 py-1"
        :disabled="busy"
        data-testid="distribution-skip"
        @click="emit('next')"
      >
        {{ t('distribute.skip') }}
      </Button>
    </template>
  </QuickActionSheet>
  <LeaveGuard ref="guard" :when="dirty" :sending="() => saving || !!retry" />
</template>
<style scoped>
.split-list {
  container-type: inline-size;
}
.split-field {
  width: min(47%, 11rem);
}
@container (max-width: 19rem) {
  .split-row > button,
  .split-field {
    flex-basis: 100%;
  }
}
</style>
