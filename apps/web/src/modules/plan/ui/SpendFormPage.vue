<script setup lang="ts">
/**
 * A Spend that is recorded already: `/plan/spends/:id/edit`. Its Account stays as it is,
 * and what it comes to is said before the press (ADR 0040). The promise is worked out
 * from the balances on the screen, and goes out with them: over others the server writes
 * nothing, the new number is shown and the person decides again.
 */
import { computed, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { UpdateSpendInput } from '@magermoney/contracts';
import { Decimal, isActiveOn } from '@magermoney/domain';
import {
  Button,
  FieldPair,
  FormField,
  InputRow,
  MoneyRow,
  NoteRow,
  SelectRow,
  amountsHidden,
  type AmountLocale,
} from '@magermoney/ui';
import { ACCOUNTS_KEY, useAccounts, useNamedAccounts } from '@/modules/accounts';
import { BUDGETS_KEY, toBudget, useBudgets } from '@/modules/budgets';
import { AppCurrencySelect, useCurrencies, useCurrencyRegistry } from '@/modules/currencies';
import { useRates } from '@/modules/rates';
import {
  afterSpend,
  isBalanceChanged,
  isLive,
  seenOf,
  spendKey,
  useDeleteSpend,
  useSpend,
  useUpdateSpend,
  wayOn,
  type OnAccount,
  type SpendAnswer,
  type SpendToDelete,
} from '@/modules/spends';
import { ApiError } from '@/shared/api/client';
import { deleteErrorKeyFor, errorKeyFor } from '@/shared/api/error-messages';
import { useOnline } from '@/shared/api/online';
import { formatDay, type DateLocale } from '@/shared/dates/format';
import { useToday } from '@/shared/dates/today';
import {
  DeleteQuestion,
  EntityForm,
  FormSection,
  useDeleteQuestion,
  useDeletionEnd,
  useDraft,
  useFormCheck,
  useOneWrite,
  type Say,
} from '@/shared/forms';
import { formatMoney, formatOwnMoney } from '@/shared/money/format';
import { useReadRegion, type ScreenState } from '@/shared/query/screen-state';
import { useSpendWords } from '@/shared/words/spend-words';
import TakenQuestion from './TakenQuestion.vue';

const router = useRouter();
const { t, locale } = useSpendWords();
const uiLocale = computed(() => locale.value as AmountLocale & DateLocale);
const online = useOnline();
const today = useToday();
const currencies = useCurrencies();
const registry = useCurrencyRegistry();
const { accounts } = useAccounts();
const { dtos: budgetDtos, isLoaded: budgetsLoaded } = useBudgets();
const { update } = useUpdateSpend();
const { remove } = useDeleteSpend();

const id = String(router.currentRoute.value.params.id);
const spend = useSpend(id);
const account = computed(() => accounts.value.find((a) => a.id === spend.value?.accountId));
/* The server keeps an Account with Spends, so one the list lacks is unknown and never gone. */
const named = useNamedAccounts(
  () => (spend.value ? [spend.value.accountId] : []),
  () => true,
);
const region = useReadRegion({ keys: () => [spendKey(id), ACCOUNTS_KEY, BUDGETS_KEY] });
const state = computed<ScreenState>(() => {
  if (deleted.value) return 'ready';
  if (spend.value === null) return 'missing';
  if (spend.value && account.value && budgetsLoaded.value) return 'ready';
  if (region.state.value !== 'ready') return region.state.value;
  return named.problem.value ?? 'loading';
});
const retry = () => void Promise.all([region.retry(), named.retry()]);

/** What is done to it past the form's own save. */
const writes = useOneWrite<'delete'>();
const question = useDeleteQuestion<SpendToDelete>();
/** Deleted from here: the screen is on its way out and does not say «not found» first. */
const deleted = ref(false);

const draft = useDraft(
  'spend',
  {
    budgetId: '',
    amount: '',
    currency: '',
    spentOn: '',
    way: 'debit' as SpendAnswer['way'],
    note: '',
  },
  [
    ['amount', 'currency'],
    ['spentOn', 'way'],
  ],
);
const { form, invalid } = draft;
draft.fillFrom(
  () => spend.value ?? undefined,
  (s) => ({
    budgetId: s.budgetId ?? '',
    amount: s.amount,
    currency: s.currency,
    spentOn: s.spentOn,
    way: s.way,
    note: s.note ?? '',
  }),
);

/** Whether it moves the Account still: then its day and the person say if it was taken. */
const live = computed(() => !!spend.value && !!account.value && isLive(spend.value, account.value));
/** The person has chosen it here, over this balance: a new day or a new balance asks afresh. */
const answered = ref(false);
watch([() => form.spentOn, () => account.value?.stated?.id], () => (answered.value = false));
const byDay = computed(() =>
  live.value && account.value && form.spentOn !== '' ? wayOn(form.spentOn, account.value) : null,
);
const sameDay = computed(() => form.spentOn === spend.value?.spentOn);
const way = computed<SpendAnswer['way'] | undefined>(() => {
  if (!live.value || sameDay.value) return form.way;
  if (byDay.value !== 'ask') return byDay.value ?? undefined;
  return answered.value ? form.way : undefined;
});
const picked = computed({
  get: () => (way.value === 'balance' ? undefined : way.value),
  set: (next) => {
    if (!next) return;
    form.way = next;
    answered.value = true;
  },
});

const scaleOf = (code: string) => currencies.value.find((c) => c.code === code)?.scale ?? 2;
const scale = computed(() => scaleOf(form.currency));
const typed = computed(
  () => !invalid.amount && form.amount !== '' && new Decimal(form.amount).greaterThan(0),
);
/* The server prices it by the day of the Spend. */
const across = computed(() => !!account.value && form.currency !== account.value.currency);
const rates = useRates(
  () => (form.spentOn === '' || form.spentOn >= today.value ? undefined : form.spentOn),
  across,
);
function comesTo(as: SpendAnswer['way']): OnAccount | null {
  if (!spend.value || !account.value || !typed.value || form.spentOn === '') return null;
  const next = {
    amount: form.amount,
    currency: form.currency,
    spentOn: form.spentOn,
    way: as,
  };
  return afterSpend(spend.value, account.value, next, rates.table.value, registry.value);
}
/** One line of what an answer leaves on the Account. Nothing of it while amounts are hidden. */
function promise(on: OnAccount): string {
  const to = on.kind === 'moves' ? formatOwnMoney(on.to, uiLocale.value) : '';
  if (on.kind === 'moves') return t(`spends.account.${on.about ? 'about' : 'to'}`, { to });
  return t(`spends.account.${on.kind}`, { account: account.value?.name ?? '' });
}
const asks = computed(() => byDay.value === 'ask');
/** The balance each answer leaves, where both can be told to the cent. */
const answers = computed(() => {
  const balance = account.value?.balance;
  const told = (as: 'counted' | 'debit') => {
    const on = amountsHidden() ? null : comesTo(as);
    if (!on || on.kind === 'unknown' || (on.kind === 'moves' && on.about) || balance == null)
      return null;
    const to =
      on.kind === 'moves'
        ? formatOwnMoney(on.to, uiLocale.value)
        : formatMoney(balance, account.value!.currency, uiLocale.value, {
            scale: scaleOf(account.value!.currency),
          });
    return t(`spends.form.${as}`, { to });
  };
  const [counted, debit] = [told('counted'), told('debit')];
  return counted && debit ? { counted, debit } : null;
});
const plain = computed(() => ({
  counted: t('spends.form.countedOnly'),
  debit: t('spends.form.debitOnly'),
}));
const asked = computed(() => {
  const stated = account.value?.stated;
  if (!stated) return '';
  return t('spends.form.ask', {
    balance: formatMoney(stated.amount, account.value!.currency, uiLocale.value, {
      scale: scaleOf(account.value!.currency),
    }),
    account: account.value!.name,
    amount: typed.value
      ? formatMoney(form.amount, form.currency, uiLocale.value, { scale: scale.value })
      : '…',
  });
});
/** Said once something is changed, and not again where the answers have said it. */
const promised = computed(() => {
  if (amountsHidden() || !draft.unsaved.value || way.value === undefined) return '';
  if ((asks.value && answers.value) || (across.value && rates.isLoading.value)) return '';
  const on = comesTo(way.value);
  return on ? promise(on) : '';
});

const budgets = computed(() =>
  budgetDtos.value.map((dto) => ({ dto, budget: toBudget(dto, registry.value) })),
);
const options = computed(() => {
  const on = form.spentOn || today.value;
  return [
    ...budgets.value
      .filter(
        ({ dto, budget }) =>
          isActiveOn(budget, on) || dto.id === form.budgetId || dto.id === spend.value?.budgetId,
      )
      .map(({ dto }) => ({ value: dto.id, label: dto.name })),
    { value: '', label: t('spends.form.noBudget') },
  ];
});
const chosen = computed(() => budgets.value.find(({ dto }) => dto.id === form.budgetId));
const says: Say = (field, record) => {
  if (field === 'budgetId')
    return record.budgetId
      ? budgetDtos.value.find((b) => b.id === record.budgetId)?.name
      : t('spends.form.noBudget');
  return undefined;
};

const { errors, check } = useFormCheck({
  /* One it has already stays, whatever its days are by now. */
  budget: () => {
    const of = chosen.value;
    if (!of || form.spentOn === '' || isActiveOn(of.budget, form.spentOn)) return undefined;
    if (sameDay.value && form.budgetId === spend.value?.budgetId) return undefined;
    const { name, activeFrom, activeTo } = of.dto;
    return form.spentOn < activeFrom
      ? t('spends.form.starts', { name, date: formatDay(activeFrom, uiLocale.value) })
      : t('spends.form.ended', { name, date: formatDay(activeTo ?? activeFrom, uiLocale.value) });
  },
  amount: () => {
    if (invalid.amount) return t('money.checkAmount', { scale: scale.value });
    return typed.value ? undefined : t('spends.form.amountRequired');
  },
  currency: () => (form.currency === '' ? t('form.currencyRequired') : undefined),
  spentOn: () => {
    if (invalid.spentOn) return t('form.dateUnfinished');
    if (form.spentOn === '') return t('form.dateRequired');
    return form.spentOn > today.value ? t('spends.form.future') : undefined;
  },
  way: () => (way.value === undefined ? t('spends.form.wayRequired') : undefined),
});

/** Its Budget as it was opened: a deleted Spend does not say it any more. */
const under = shallowRef<string | null>();
watch(
  () => spend.value?.budgetId,
  (now) => {
    if (under.value === undefined) under.value = now;
  },
  { immediate: true },
);
/** Back to where it was opened from: the Budget, or the Account whose operation it is. */
function back() {
  const from: unknown = router.options.history.state.back;
  if (typeof from === 'string' && /^\/(plan\/budgets|accounts)\/[^/]+$/.test(from))
    return draft.leave(from);
  return draft.leave(
    under.value
      ? { name: 'budget', params: { id: under.value } }
      : { name: 'spends-without-budget' },
  );
}

/** Why the server refused the last action. */
const failure = shallowRef<unknown>();
const failedToDelete = ref(false);
/** The failure of a save: only that is asked about in the form. */
const ofSave = shallowRef<unknown>();
const problem = computed(() => {
  const e = failure.value;
  if (!e) return undefined;
  if (failedToDelete.value) return t(deleteErrorKeyFor(e, 'offline.deleteFailed'));
  if (isBalanceChanged(e)) return t('spends.form.moved');
  if (e instanceof ApiError && e.code === 'amount_too_small') return t('spends.form.tooSmall');
  return t(errorKeyFor(e, 'spends.form.saveFailed'));
});
const busy = computed(() => draft.held.value || writes.busy.value);
function begin() {
  failure.value = ofSave.value = undefined;
  failedToDelete.value = false;
}
/** The balances what is promised here was worked out from. One taken from a balance moves none. */
const seen = () =>
  account.value && spend.value?.way !== 'balance' ? seenOf(account.value) : undefined;

async function submit() {
  if (busy.value || !check()) return;
  const input: UpdateSpendInput = {
    budgetId: form.budgetId || null,
    amount: form.amount,
    currency: form.currency,
    spentOn: form.spentOn,
    note: form.note.trim() || null,
    ...(live.value && way.value !== 'balance' && { way: way.value }),
  };
  begin();
  const over = seen();
  try {
    await draft.sendTouched(input, (touched, record) => update(id, touched, record, over));
    await back();
  } catch (e) {
    failure.value = ofSave.value = e;
  }
}

/** The balance has changed since the question was put, and it is put again. */
const moved = ref(false);
const deletion = useDeletionEnd('spend', back);
const deleteWords = computed(() => {
  const about = question.about.value;
  if (!about || !account.value || amountsHidden()) return '';
  const on = afterSpend(about, account.value, null, undefined, registry.value);
  return [moved.value && t('spends.form.movedDelete'), promise(on)].filter(Boolean).join(' ');
});
function askToDelete() {
  moved.value = false;
  question.ask(spend.value ?? undefined);
}
function del(record: SpendToDelete) {
  begin();
  deleted.value = true;
  const over = seen();
  void writes.run('delete', () =>
    deletion(() => remove({ ...record, ...(over && { seen: over }) }), {
      failed(e) {
        deleted.value = false;
        if (question.askAgain(e)) return () => {};
        if (isBalanceChanged(e)) {
          moved.value = true;
          question.ask(spend.value ?? record);
          return () => {};
        }
        failedToDelete.value = true;
        failure.value = e;
        return () => {
          if (failure.value === e) failure.value = undefined;
        };
      },
    }),
  );
}
</script>

<template>
  <EntityForm
    :title="t('spends.form.title')"
    :submit-label="t('spends.form.save')"
    :pending-label="t('pending.saving')"
    :draft="draft"
    :other="writes.busy.value"
    :error="problem"
    :failure="ofSave"
    :says="says"
    :state="state"
    :retrying="region.retrying.value || named.retrying.value"
    :problem="t('spends.notLoaded')"
    :missing="t('spends.form.notFound')"
    data-testid="spend-form"
    @submit="submit"
    @retry="retry"
  >
    <FormSection>
      <SelectRow
        v-model="form.budgetId"
        :label="t('spends.form.budget')"
        :options="options"
        :error="errors.budget"
        data-testid="spend-budget"
      />
      <FieldPair>
        <MoneyRow
          v-model="form.amount"
          :label="t('spends.form.amount')"
          required
          :currency="form.currency"
          :scale="scale"
          :locale="uiLocale"
          :invalid-text="t('money.checkAmount', { scale })"
          :error="errors.amount"
          data-testid="spend-amount"
          @invalid-change="invalid.amount = $event"
        />
        <AppCurrencySelect
          variant="pair"
          :model-value="form.currency"
          :label="t('spends.form.currency')"
          :frequent="[account?.currency, chosen?.dto.currency].filter((code) => code !== undefined)"
          :error="errors.currency"
          data-testid="spend-currency"
          @pick="form.currency = $event"
        />
      </FieldPair>
      <InputRow
        v-model="form.spentOn"
        :label="t('spends.form.day')"
        required
        type="date"
        :max="today"
        :empty-text="t('form.dateEmpty')"
        :invalid-text="t('form.dateUnfinished')"
        :error="errors.spentOn"
        data-testid="spend-day"
        @invalid-change="invalid.spentOn = $event"
      />
      <TakenQuestion
        v-if="asks"
        v-model="picked"
        :question="asked"
        :answers="answers ?? plain"
        :error="errors.way"
      />
      <NoteRow
        v-model="form.note"
        :label="t('spends.form.note')"
        :optional="t('form.optional')"
        maxlength="1000"
        data-testid="spend-note"
      />
      <FormField :label="t('spends.form.account')" disabled data-testid="spend-account">
        <template #default="{ control }">
          <output :id="control.id" class="text-base font-medium wrap-anywhere">
            {{ account?.name }}
          </output>
        </template>
      </FormField>
      <p
        role="status"
        class="px-[12px] text-sm text-pretty wrap-anywhere text-muted-foreground"
        data-testid="spend-promise"
      >
        {{ promised }}
      </p>
    </FormSection>

    <template #after>
      <Button
        type="button"
        variant="ghost"
        class="min-h-11 w-full text-destructive"
        :disabled="busy || !online"
        :pending="writes.is('delete')"
        :pending-label="t('pending.deleting')"
        data-testid="spend-delete"
        @click="askToDelete"
      >
        {{ t('spends.form.delete') }}
      </Button>
      <DeleteQuestion
        :question="question"
        :title="t('spends.form.deleteTitle')"
        :body="deleteWords"
        :confirm="t('spends.form.delete')"
        :cancel="t('spends.form.cancel')"
        :names="['amount', 'spentOn']"
        testid="spend-delete"
        @confirm="del"
      />
    </template>

    <template #missing>
      <Button as-child variant="outline" class="min-h-11 self-start">
        <RouterLink :to="{ path: '/plan', query: { tab: 'budgets' } }">
          {{ t('budgets.title') }}
        </RouterLink>
      </Button>
    </template>
  </EntityForm>
</template>
