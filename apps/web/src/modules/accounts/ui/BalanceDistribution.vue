<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue';
import {
  BudgetDtoSchema,
  type BalanceEntryDto,
  type SpendsFromBalanceInput,
} from '@magermoney/contracts';
import {
  Button,
  MoneyInput,
  QuickActionSheet,
  amountsHidden,
  revealFirst,
  untilNextSheet,
  useToast,
  Skeleton,
} from '@magermoney/ui';
import { useCurrencies } from '@/modules/currencies';
import { useDistribution } from '@/modules/spends';
import { isTold } from '@/shared/api/late-answers';
import { ApiError, isUnanswered, NotSentError, listOf, parse } from '@/shared/api/client';
import { useApi } from '@/shared/api/use-api';
import { useOnline } from '@/shared/api/online';
import { useEarlyTap } from '@/shared/layout/double-tap';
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
const client = useApi();
const api = accountsApi(client);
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
  !selected.value || blocked.value
    ? ''
    : t(retry.value || failure.value === 'readOnly' ? 'distribute.retry' : 'distribute.save'),
);
const disabled = computed(
  () =>
    !online.value ||
    undoing.value ||
    !!split.value?.over ||
    anyInvalid.value ||
    !split.value?.rows.length ||
    (!retry.value &&
      rows.value.some((b) => (b.missing || removed.value.has(b.id)) && values.value[b.id])),
);
const removed = ref(new Set<string>());
const unavailable = computed(() =>
  question.budgets.filter((b) => removed.value.has(b.id) && values.value[b.id]),
);
const message = computed(() => {
  if (!online.value) return t('distribute.offline');
  if (!failure.value) return '';
  if (failure.value === 'gone')
    return unavailable.value.map((b) => t('distribute.gone', { budget: b.name })).join(' ');
  if (failure.value === 'changed')
    return amountsHidden() ? '' : t('distribute.changed', { amount: show(entry.value.fell) });
  if (failure.value === 'readOnly') return t('errors.spendsReadOnly');
  return t('distribute.' + failure.value);
});
// Keep the announcement inside this sheet so masking or dismissal also removes the amounts.
const picked = ref<string>();
const hasRest = computed(() => !!split.value?.rows.length && split.value.left !== '0');
const announcement = computed(() => {
  const id = picked.value;
  if (!id || !split.value || anyInvalid.value || split.value.over) return '';
  return t(hasRest.value ? 'distribute.checked' : 'distribute.picked', {
    budget: question.budgets.find((b) => b.id === id)?.name,
    amount: spoken(values.value[id] || '0'),
    rest: spoken(split.value.left),
  });
});
function toggle(id: string) {
  if (early()) return;
  if (!revealFirst() || frozen.value || anyInvalid.value) return;
  values.value[id] = toggleAmount(entry.value.fell, values.value, id);
  picked.value = id;
}
function typeAmount(id: string, value: string) {
  picked.value = undefined;
  values.value[id] = value;
}
// The component is keyed by balance entry, including each step of a round.
const { shown, early } = useEarlyTap();
function skip() {
  if (early() || busy.value) return;
  if (retry.value) guard.value?.ask(() => emit('next'));
  else emit('next');
}
function close() {
  if (early()) return;
  guard.value?.ask(() => emit('close'));
}

// With enlarged text the footer scrolls with the fields. Keep the error and
// the retry together when the new message makes the panel start scrolling.
const warning = useTemplateRef<HTMLElement>('warning');
watch(
  failure,
  (reason) => {
    if (!reason) return;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const panel = warning.value?.closest<HTMLElement>(
          '[data-slot="quick-action-sheet"][data-whole]',
        );
        if (panel) panel.scrollTop = panel.scrollHeight;
      }),
    );
  },
  { flush: 'post' },
);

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
  if (early()) return;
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
          if (error.status === 404 && failure.value === 'changed') {
            const budgets = await parse(
              await client.fetch('/budgets', { method: 'GET' }),
              listOf(BudgetDtoSchema),
            );
            const live = new Set(budgets.map((b) => b.id));
            removed.value = new Set(
              question.budgets.filter((b) => !live.has(b.id)).map((b) => b.id),
            );
            failure.value = unavailable.value.length ? 'gone' : 'error';
          }
        } catch {
          failure.value = 'error';
        }
      } else failure.value = 'error';
    }
    release();
  }
}
async function undo() {
  if (early()) return;
  if (!revealFirst() || frozen.value || !online.value) return;
  const stop = hold.wait();
  failure.value = undefined;
  undoing.value = true;
  try {
    const outcome = await shownLine.last.value.undo();
    emit('close');
    untilNextSheet(toast(() => t(outcome === 'parked' ? 'offline.deleted' : 'written.undone')));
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
  if (early()) return;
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
    @shown="shown"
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
            class="text-ink hover:text-accent-foreground focus-visible:outline-ring flex min-h-11 min-w-0 flex-1 items-center justify-between gap-1 rounded-md text-start outline-offset-2 focus-visible:outline-2"
            :disabled="frozen || !!row.missing || anyInvalid || removed.has(row.id)"
            :aria-pressed="!amountsHidden() && !!values[row.id]"
            :data-testid="'allocate-' + row.id"
            @click="toggle(row.id)"
          >
            <span class="flex min-w-0 flex-col"
              ><span class="max-w-full break-words font-medium">{{ row.name }}</span>
              <span
                v-if="row.left && !row.missing && !removed.has(row.id)"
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
            </span>
            <span
              v-if="
                !row.missing &&
                !removed.has(row.id) &&
                split &&
                (values[row.id] || (!split.over && split.left !== '0'))
              "
              class="text-ink bg-accent shrink-0 rounded-md px-2 py-1 text-sm font-medium"
            >
              {{
                t(
                  values[row.id]
                    ? 'distribute.clear'
                    : split.rows.length
                      ? 'distribute.restTo'
                      : 'distribute.all',
                )
              }}
            </span>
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
              :disabled="frozen || !!row.missing || (removed.has(row.id) && !values[row.id])"
              :aria-label="t('distribute.field', { budget: row.name, code })"
              class="h-11 min-w-0 border-0 bg-transparent p-0 text-right text-base focus-visible:ring-0"
              placeholder="0"
              @update:model-value="typeAmount(row.id, $event)"
              @invalid-change="invalid[row.id] = $event"
            />
            <span v-if="row.currency !== code" class="text-muted-foreground text-xs">{{
              code
            }}</span>
          </label>
          <p v-if="invalid[row.id] && !amountsHidden()" class="text-destructive w-full text-sm">
            {{ t('money.checkAmount', { scale }) }}
          </p>
        </li>
      </ul>
    </template>
    <template #above>
      <div
        v-if="split && hasRest && !anyInvalid && !blocked"
        data-testid="distribution-rest"
        class="border-border border-t py-2 break-words group-data-keyboard/sheet:text-sm"
        :class="split.over && 'text-destructive'"
        :role="split.over ? 'alert' : undefined"
      >
        {{ t(split.over ? 'distribute.excess' : 'distribute.rest', { amount: show(split.left) }) }}
      </div>
      <div
        v-if="message"
        ref="warning"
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
        @click="skip"
      >
        {{ t('distribute.skip') }}
      </Button>
    </template>
  </QuickActionSheet>
  <LeaveGuard
    ref="guard"
    :when="dirty"
    :sending="() => saving || !!retry"
    :sending-body="retry ? t('distribute.uncertain') : undefined"
  />
</template>
<style scoped>
.split-list {
  container-type: inline-size;
}
.split-field {
  width: min(39%, 11rem);
}
@container (min-width: 16.5rem) and (max-width: 20rem) {
  .split-row {
    column-gap: 0.5rem;
  }
  .split-field {
    width: 31%;
  }
}
/* A currency code must never displace the last digits of the amount. */
@container (max-width: 24rem) {
  .split-row:has(.split-field > span) > button,
  .split-row:has(.split-field > span) > .split-field {
    flex-basis: 100%;
    width: 100%;
  }
}
@container (max-width: 16.5rem) {
  .split-row > button {
    flex-wrap: wrap;
  }
  .split-field:has(> span) :deep(input) {
    font-size: clamp(16px, 8cqw, 1rem);
  }

  .split-row > button,
  .split-field {
    flex-basis: 100%;
  }
}
</style>
