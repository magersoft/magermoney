<script setup lang="ts">
/**
 * Writing a goal down, and changing one: a name, the amount, the currency it is
 * counted in, and, optionally, a date it is wanted by and the accounts it is
 * saved on.
 *
 * What the goal holds is not a field: it is what is on those accounts (ADR
 * 0003). A new goal takes its accounts with it in one request. Of a goal that
 * exists they are changed on its own screen, where each of them is seen.
 */
import { computed, shallowRef, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  revealFirst,
  FieldPair,
  InputRow,
  MoneyRow,
  SelectRow,
  PercentRow,
  amountsHidden,
  useToast,
  type AmountLocale,
} from '@magermoney/ui';
import { AppCurrencySelect, useCurrencies, useCurrencyRegistry } from '@/modules/currencies';
import { useAccounts } from '@/modules/accounts';
import { useNewRecordCurrency } from '@/modules/rates';
import type { AccountDto } from '@magermoney/contracts';
import {
  Money,
  Decimal,
  isMarkEmoji,
  isActiveOn,
  type GoalRule,
  type MarkColor,
} from '@magermoney/domain';
import { ApiError } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import MarkField from '@/shared/marks/MarkField.vue';
import { EntityForm, FormSection, useDraft, useEdited, useFormCheck } from '@/shared/forms';
import { useCreateGoal, useUpdateGoal } from '../application/use-goal-mutations';
import { GOALS_KEY, useGoals } from '../application/use-goals';
import { links, type FundingGoal } from '../application/funding';
import { useShares } from './use-shares';
import { useGoalTarget } from '../application/use-goal-target';
import { todayIso } from '@/shared/dates/today';
import { formatOwnMoney } from '@/shared/money/format';
import FundingField from './FundingField.vue';

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const { toast } = useToast();
const { dtos } = useGoals();
const { create, isPending: creating } = useCreateGoal();
const { update, isPending: updating } = useUpdateGoal();

const {
  id: editingId,
  record: existing,
  state,
  retry,
  retrying,
} = useEdited(GOALS_KEY, (id) => dtos.value.find((g) => g.id === id && g.archivedAt === null));

const draft = useDraft(
  'goal',
  {
    name: '',
    icon: null as string | null,
    color: null as MarkColor | null,
    targetAmount: '',
    targetRule: 'fixed',
    months: '3',
    percent: '0.1',
    sourceId: '',
    currency: '',
    targetDate: '',
    accountIds: [] as string[],
  },
  [['targetAmount', 'currency', 'targetRule', 'months', 'percent', 'sourceId']],
);
const { form, invalid } = draft;
draft.fillFrom(
  () => existing.value,
  (g) => ({
    name: g.name,
    /* An icon from before the emoji rule would be refused on save; it reads as none. */
    icon: g.icon !== null && isMarkEmoji(g.icon) ? g.icon : null,
    color: g.color,
    targetAmount: g.targetRule ? '' : g.targetAmount,
    targetRule: g.targetRule?.kind ?? 'fixed',
    months: g.targetRule?.kind === 'expenses' ? String(g.targetRule.months) : '3',
    percent:
      g.targetRule?.kind === 'income'
        ? new Decimal(g.targetRule.percent).div(100).toFixed()
        : '0.1',
    sourceId: g.targetRule?.kind === 'income' ? g.targetRule.sourceId : '',
    currency: g.currency,
    targetDate: g.targetDate ?? '',
  }),
);
useNewRecordCurrency({
  taken: () => editingId.value !== null || (form.currency !== '' && draft.touched('currency')),
  put: (code) => draft.put({ currency: code }),
});
const currencies = useCurrencies();
const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);

const { resolve, sources } = useGoalTarget();
const registry = useCurrencyRegistry();
const { shares } = useShares();
const modes = computed(() =>
  ['fixed', 'expenses', 'income'].map((value) => ({ value, label: t('goals.' + value) })),
);
const options = computed(() =>
  sources.value
    .filter((s) => isActiveOn(s, todayIso()))
    .map((s) => ({ value: s.id, label: s.name })),
);
const validMonths = computed(
  () => /^\d+$/.test(form.months) && Number(form.months) > 0 && Number(form.months) <= 1200,
);
const validPercent = computed(() => !invalid.percent && new Decimal(form.percent).gt(0));
const rule = computed<GoalRule | null>(() => {
  if (form.targetRule === 'expenses' && validMonths.value)
    return { kind: 'expenses', months: Number(form.months) };
  if (form.targetRule === 'income' && form.sourceId && validPercent.value)
    return {
      kind: 'income',
      sourceId: form.sourceId,
      percent: new Decimal(form.percent).times(100).toFixed(),
    };
  return null;
});
const derived = computed(() => {
  const currency = registry.value.get(form.currency);
  return rule.value && currency.isOk() ? resolve(rule.value, currency.value) : null;
});
const problem = computed(() =>
  derived.value?.issue && derived.value.issue !== 'hidden'
    ? t('goals.issue.' + derived.value.issue)
    : undefined,
);
const preview = computed(() => {
  if (editingId.value || amountsHidden()) return [];
  const display = registry.value.get(form.currency);
  if (display.isErr()) return [];
  const target =
    derived.value?.target ??
    (form.targetRule === 'fixed' && form.targetAmount && !invalid.targetAmount
      ? Money.of(form.targetAmount, display.value)
      : null);
  if (!target || target.amount.lte(0)) return [];
  const goal: FundingGoal = {
    id: 'draft',
    name: form.name.trim() || t('goals.newGoal'),
    target,
    icon: null,
    color: null,
    targetDate: null,
    achievedAt: null,
    archivedAt: null,
    sortOrder: Number.MAX_SAFE_INTEGER,
  };
  return accounts.value
    .filter((a) => form.accountIds.includes(a.id) && links(a).length)
    .map((a) => ({ account: a, parts: shares(a, goal.id, goal, form.accountIds) }));
});
function says(field: string, record: Record<string, unknown>) {
  if (field !== 'targetRule') return;
  if (amountsHidden()) return t('goals.mode');
  const r = record.targetRule as GoalRule | null;
  if (!r) return t('goals.fixed');
  return r.kind === 'expenses'
    ? t('goals.byPlan', { n: r.months })
    : t('goals.bySource', {
        percent: r.percent,
        name: sources.value.find((s) => s.id === r.sourceId)?.name ?? t('goals.source'),
      });
}
const isPending = computed(() => creating.value || updating.value);
const { errors, check } = useFormCheck({
  name: () => (form.name.trim() === '' ? t('goals.form.nameRequired') : undefined),
  target: () => {
    if (editingId.value && !draft.touched('targetRule')) return;
    if (form.targetRule === 'expenses')
      return !validMonths.value ? t('goals.monthError') : problem.value;
    if (form.targetRule === 'income')
      return !validPercent.value ? t('goals.percentError') : problem.value;
    if (invalid.targetAmount) return t('money.checkAmount', { scale: scale.value });
    return form.targetAmount !== '' && new Decimal(form.targetAmount).gt(0)
      ? undefined
      : t('goals.form.targetPositive');
  },
  /* Only before the currency list has arrived: there is nothing to send yet. */
  currency: () => (form.currency === '' ? t('form.currencyRequired') : undefined),
  date: () => (invalid.targetDate ? t('form.dateUnfinished') : undefined),
  source: () =>
    (!editingId.value || draft.touched('targetRule')) &&
    form.targetRule === 'income' &&
    !form.sourceId
      ? t('goals.chooseSource')
      : undefined,
  accounts: () => deleted.value,
});

/** Why the server refused the last save. */
const failure = shallowRef<unknown>();
const page = useTemplateRef('page');

const { accounts, isLoaded: accountsLoaded } = useAccounts();
/** Every account as it was last seen: one deleted while the form is open still has to be named. */
// A refresh while the form is open is not consent to another link.
const sharedWith = new Map<string, string[]>();
watch(
  () => form.accountIds,
  (ids) => {
    for (const id of sharedWith.keys()) if (!ids.includes(id)) sharedWith.delete(id);
    for (const a of accounts.value)
      if (ids.includes(a.id) && !sharedWith.has(a.id)) sharedWith.set(a.id, links(a));
  },
  { flush: 'sync' },
);
const seen = shallowRef<ReadonlyMap<string, AccountDto>>(new Map());
watch(
  accounts,
  (now) => (seen.value = new Map([...seen.value, ...now.map((a) => [a.id, a] as const)])),
  { immediate: true, flush: 'sync' },
);
/**
 * The chosen accounts that are there no more. A goal is not made without them
 * on the quiet: the person takes them off, or chooses others.
 */
const gone = computed(() =>
  accountsLoaded.value
    ? form.accountIds.flatMap((id) =>
        accounts.value.some((a) => a.id === id) ? [] : (seen.value.get(id) ?? []),
      )
    : [],
);
const named = (list: readonly AccountDto[]) =>
  list.map((a) => (locale.value === 'ru' ? `«${a.name}»` : `“${a.name}”`)).join(', ');
const deleted = computed(() =>
  gone.value.length > 0
    ? t('goals.form.accountsDeleted', { names: named(gone.value) }, gone.value.length)
    : undefined,
);
/**
 * Which of the chosen accounts the server would not take, once it has said so.
 * Only then: an account may also stand as taken by this very goal, whose answer
 * was lost on the way, and that save has to be let through again.
 */
const notFree = computed(() => {
  const e = failure.value;
  if (!(e instanceof ApiError && /^account_(already_linked|archived)$/.test(e.code))) return;
  if (e.code === 'account_already_linked') return t('goals.changedLinks');
  const taken = accounts.value.filter(
    (a) => form.accountIds.includes(a.id) && (links(a).length || a.archivedAt !== null),
  );
  return taken.length > 0
    ? t('goals.form.accountsNotFree', { names: named(taken) }, taken.length)
    : undefined;
});
async function submit() {
  if (!revealFirst()) return;
  failure.value = undefined;
  if (!check()) return;
  const input = {
    name: form.name.trim(),
    icon: form.icon,
    color: form.color,
    targetAmount: derived.value?.target?.toString() ?? form.targetAmount,
    ...(rule.value || existing.value?.targetRule ? { targetRule: rule.value } : {}),
    currency: form.currency,
    targetDate: form.targetDate === '' ? null : form.targetDate,
  };
  try {
    const id = editingId.value;
    const saved = id
      ? await draft.sendTouched(input, (touched, seen) => update(id, touched, seen))
      : await draft.send(() =>
          create({
            ...input,
            accountIds: [...form.accountIds],
            sharedWith: Object.fromEntries([...sharedWith].filter(([, ids]) => ids.length)),
          }),
        );
    /* Nothing touched, nothing written: nothing to say. */
    if (saved && !draft.left() && rule.value && !saved.targetRule) toast.error(t('goals.oldRule'));
    else if (saved && !draft.left())
      toast.success(id ? t('goals.form.saved') : t('goals.form.created'));
    await draft.leave({ name: 'goal', params: { id: saved?.id ?? id } });
  } catch (e) {
    /* The field names the account that is not there; «try again» beside it would be no help. */
    const said = e instanceof ApiError && e.status === 404 && deleted.value !== undefined;
    if (e instanceof ApiError && e.code === 'account_already_linked') {
      // onSettled has reread both lists. A second press confirms that preview.
      for (const a of accounts.value)
        if (form.accountIds.includes(a.id)) sharedWith.set(a.id, links(a));
    }
    failure.value = said ? undefined : e;
    if (said || notFree.value) await page.value?.toInvalid();
  }
}
</script>

<template>
  <EntityForm
    ref="page"
    :title="editingId ? t('goals.form.editTitle') : t('goals.form.newTitle')"
    :submit-label="editingId ? t('goals.form.save') : t('goals.form.create')"
    :draft="draft"
    :says="says"
    :busy="isPending"
    :error="
      failure instanceof ApiError && failure.code === 'separate_income_source'
        ? t('goals.issue.separate')
        : failure && !(failure instanceof ApiError && failure.code === 'account_already_linked')
          ? t(errorKeyFor(failure, 'goals.form.saveFailed'))
          : undefined
    "
    :failure="failure"
    :saved-at="(id) => `/goals/${id}/edit`"
    :state="state"
    :retrying="retrying"
    :problem="t('goals.error.title')"
    :missing="t('goals.form.missing')"
    data-testid="goal-form"
    @submit="submit"
    @retry="retry"
  >
    <FormSection>
      <!-- The disc beside the name it is drawn from: its initial is the name's first letter. -->
      <div class="flex flex-wrap items-start gap-3">
        <MarkField v-model:emoji="form.icon" v-model:color="form.color" :name="form.name" />
        <InputRow
          v-model="form.name"
          :label="t('goals.form.name')"
          required
          maxlength="60"
          :placeholder="t('goals.form.namePlaceholder')"
          :error="errors.name"
          class="min-w-0 flex-[1_1_10rem]"
          data-testid="goal-name"
        />
      </div>
      <SelectRow
        v-model="form.targetRule"
        :label="t('goals.mode')"
        :options="modes"
        data-testid="goal-mode"
      />
      <SelectRow
        v-if="form.targetRule === 'income'"
        v-model="form.sourceId"
        required
        :label="t('goals.source')"
        :options="options"
        :placeholder="t('goals.chooseSource')"
        :error="errors.source"
        data-testid="goal-source"
      />
      <FieldPair>
        <InputRow
          v-if="form.targetRule === 'expenses'"
          v-model="form.months"
          required
          inputmode="numeric"
          :label="t('goals.months')"
          :error="errors.target"
          data-testid="goal-months"
        />
        <PercentRow
          v-else-if="form.targetRule === 'income'"
          v-model="form.percent"
          allow-whole
          required
          :locale="amountLocale"
          :label="t('goals.percent')"
          :invalid-text="t('goals.percentError')"
          :error="errors.target"
          data-testid="goal-percent"
          @invalid-change="invalid.percent = $event"
        />
        <MoneyRow
          v-else
          v-model="form.targetAmount"
          :label="t('goals.form.target')"
          required
          :currency="form.currency"
          :scale="scale"
          :locale="amountLocale"
          :invalid-text="t('money.checkAmount', { scale })"
          :error="errors.target"
          data-testid="goal-target"
          @invalid-change="invalid.targetAmount = $event"
        />
        <AppCurrencySelect
          variant="pair"
          :model-value="form.currency"
          :label="t('goals.form.currency')"
          :error="errors.currency"
          data-testid="goal-currency"
          @pick="form.currency = $event"
        />
      </FieldPair>
      <div
        v-if="derived && !amountsHidden()"
        class="px-3 py-1 text-sm wrap-anywhere"
        aria-live="polite"
        data-testid="goal-form-result"
      >
        <template v-if="derived.target">
          <p class="text-muted-foreground">
            {{ derived.basis }}
          </p>
          <p
            class="overflow-x-auto text-[min(1.125rem,7vw)] font-medium whitespace-nowrap tabular-nums"
          >
            {{ formatOwnMoney(derived.target, amountLocale) }}
          </p>
        </template>
        <p v-else-if="!errors.target">
          {{ problem }}
        </p>
      </div>
      <InputRow
        v-model="form.targetDate"
        :label="t('goals.form.by')"
        :optional="t('form.optional')"
        type="date"
        :empty-text="t('form.dateEmpty')"
        :clear-label="t('form.dateClear')"
        :invalid-text="t('form.dateUnfinished')"
        :error="errors.date"
        data-testid="goal-date"
        @invalid-change="invalid.targetDate = $event"
      />
      <FundingField
        v-if="!editingId"
        v-model="form.accountIds"
        :gone="gone"
        :error="deleted ?? notFree"
        data-testid="goal-accounts"
      />
      <div
        v-if="preview.length"
        data-testid="goal-preview"
        class="flex flex-col gap-2 px-3 py-2 text-sm wrap-anywhere"
      >
        <h3 class="font-medium">
          {{ t('goals.split') }}
        </h3>
        <div v-for="group in preview" :key="group.account.id">
          <p class="text-muted-foreground">
            {{ group.account.name }}
          </p>
          <p v-for="part in group.parts" :key="part.id" class="tabular-nums">
            {{ part.text }}<span v-if="part.change" class="block">{{ part.change }}</span>
          </p>
        </div>
      </div>
    </FormSection>
  </EntityForm>
</template>
