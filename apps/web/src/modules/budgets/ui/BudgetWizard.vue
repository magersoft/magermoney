<script setup lang="ts">
/**
 * The new-budget wizard (reference slide 16): five steps, a progress bar along
 * the bottom and a pill with an arrow that moves on.
 *
 * The reference's budget holds several categories; ours *is* a category with a
 * ceiling (CONTEXT.md). So one pass through these steps writes one budget per
 * category picked — the step that looks like «pick your categories» is the step
 * that decides how many budgets are about to exist.
 *
 * What makes it a wizard rather than five screens: the draft is one object held
 * here from the first step to the last, so going back never loses what was
 * typed, and leaving with something in it asks first.
 *
 * Every step is a heading, a region named by it, and a live line that says
 * which step this is — because a progress bar is a picture, and a picture is
 * not an announcement.
 */
import { computed, reactive, ref, shallowRef, useId, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatMoney } from '@/shared/money/format';
import { ChevronLeftIcon, ChevronRightIcon } from '@lucide/vue';
import {
  askUnfinished,
  Button,
  CategoryChip,
  InputRow,
  MoneyRow,
  ProgressRule,
  amountsHidden,
  revealFirst,
  useToast,
} from '@magermoney/ui';
import { AppCurrencySelect, useCurrencies } from '@/modules/currencies';
import { todayIso, useDisplayCurrency, useNewRecordCurrency } from '@/modules/rates';
import { useOnline } from '@/shared/api/online';
import { isUnanswered } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import { SavedBeforeError } from '@/shared/api/idempotency';
import { SavedBefore, useWriteHold } from '@/shared/forms';
import { formatDay, type DateLocale } from '@/shared/dates/format';
import { BUDGET_PALETTE, customId } from '../domain/palette';
import {
  BUDGET_STEPS,
  budgetInputs,
  emptyDraft,
  isStepComplete,
  nextStep,
  previousStep,
  type BudgetStep,
  type PickedCategory,
} from '../application/budget-draft';
import { useCreateBudget } from '../application/use-budget-mutations';

const emit = defineEmits<{
  /** Every budget the pass wrote is in. */
  done: [];
  /** Backed out of the first step: what happens to the draft is the screen's call. */
  cancel: [];
  /** Something has been entered: leaving now needs a confirmation. */
  'update:dirty': [dirty: boolean];
  /** The budgets are being written; leaving now does not stop the one on its way. */
  'update:sending': [sending: boolean];
  /** To a budget saved by a try whose answer was lost; `more`: others are not saved yet. */
  openSaved: [id: string, more: boolean];
}>();

const { t, locale } = useI18n();
const { toast } = useToast();
const currencies = useCurrencies();
const { options: reportingCurrencies } = useDisplayCurrency();
const { create, isPending } = useCreateBudget();

const step = ref<BudgetStep>('period');
const draft = ref(emptyDraft(todayIso(), ''));
const custom = ref('');
/** What went wrong; the words are put together where it is shown. */
const failure = shallowRef<unknown>();
/** Some of the budgets were saved before one was not: only the rest are still here. */
const partly = ref(false);
const failed = computed(() => {
  if (failure.value === undefined) return '';
  const why = t(errorKeyFor(failure.value, 'budgets.form.saveFailed'));
  return partly.value ? `${why} ${t('budgets.form.partlySaved')}` : why;
});
const hold = useWriteHold();
const busy = computed(() => hold.held.value || isPending.value);

/* Theirs once picked, or once they have gone on from the step that shows it. */
const currencyTaken = ref(false);
useNewRecordCurrency({
  taken: () => currencyTaken.value,
  put: (code) => (draft.value.currency = code),
});

const uiLocale = computed(() => locale.value as DateLocale);
const index = computed(() => BUDGET_STEPS.indexOf(step.value));
const isLast = computed(() => step.value === 'confirm');
const invalidLimits = ref<Record<string, boolean>>({});
const unfinished = reactive({ from: false, to: false });
const root = useTemplateRef<HTMLElement>('root');
/** Budgets are written only online: held at the last step, with the reason beside the button. */
const online = useOnline();
const held = computed(() => isLast.value && !online.value);
const heldId = useId();
/* Hidden, a step with amounts in it does not say what they lack: it asks to show them when pressed. */
const unseen = computed(() => amountsHidden() && ['limits', 'confirm'].includes(step.value));
const canAdvance = computed(
  () =>
    unseen.value ||
    (isStepComplete(draft.value, step.value) &&
      !unfinished.from &&
      !unfinished.to &&
      (step.value !== 'limits' || !draft.value.picked.some((c) => invalidLimits.value[c.id]))),
);
const scale = computed(
  () => currencies.value.find((c) => c.code === draft.value.currency)?.scale ?? 2,
);
const palette = computed(() =>
  BUDGET_PALETTE.map((c) => ({
    id: c.key,
    name: t(`budgets.palette.${c.key}`),
    emoji: c.emoji,
  })),
);
/** What the person typed in themselves, kept beside the palette so it can be dropped again. */
const typedIn = computed(() =>
  draft.value.picked.filter((c) => !BUDGET_PALETTE.some((p) => p.key === c.id)),
);
const isPicked = (id: string) => draft.value.picked.some((c) => c.id === id);
const dirty = computed(
  () =>
    draft.value.picked.length > 0 ||
    custom.value.trim() !== '' ||
    draft.value.activeTo !== '' ||
    unfinished.from ||
    unfinished.to,
);
/* At once: the screen asks over it in the middle of a move. */
watch(dirty, (value) => emit('update:dirty', value), { immediate: true, flush: 'sync' });

function toggle(category: PickedCategory, selected: boolean) {
  draft.value.picked = selected
    ? [...draft.value.picked, category]
    : draft.value.picked.filter((c) => c.id !== category.id);
}
function addCustom() {
  const name = custom.value.trim();
  if (name === '') return;
  const id = customId(name);
  if (!isPicked(id)) draft.value.picked = [...draft.value.picked, { id, name }];
  custom.value = '';
}

function back() {
  if (step.value === 'period') {
    emit('cancel');
    return;
  }
  step.value = previousStep(step.value);
}
async function forward() {
  askUnfinished(root.value);
  if ((unseen.value && !revealFirst()) || !canAdvance.value || held.value || busy.value) return;
  if (!isLast.value) {
    if (step.value === 'currency') currencyTaken.value = true;
    step.value = nextStep(step.value);
    return;
  }
  const letGo = hold.take();
  if (!letGo) return;
  failure.value = undefined;
  partly.value = false;
  emit('update:sending', true);
  let saved = 0;
  try {
    /* One after another rather than at once: each is its own budget, and the
     * first failure says which of them did not make it. */
    for (const input of budgetInputs(draft.value)) {
      await create(input);
      saved++;
    }
    emit('done');
  } catch (e) {
    letGo();
    /* What is saved goes from the list, in its order: a repeat must not write it again. */
    draft.value.picked = draft.value.picked.slice(saved);
    partly.value = saved > 0;
    failure.value = e;
    if (!(e instanceof SavedBeforeError)) toast(() => t(errorKeyFor(e, 'budgets.form.saveFailed')));
  } finally {
    /* With no answer it may be saved, and leaving has to say so as well. */
    emit('update:sending', isUnanswered(failure.value));
  }
}
</script>

<template>
  <section
    ref="root"
    class="flex min-h-[70vh] w-full max-w-lg flex-col gap-5 pb-8"
    data-testid="budget-wizard"
  >
    <header class="flex flex-col gap-1">
      <p class="text-muted-foreground text-xs" aria-live="polite" data-testid="budget-step-of">
        {{ t('budgets.wizard.stepOf', { step: index + 1, total: BUDGET_STEPS.length }) }}
      </p>
      <h1 :id="`budget-step-${step}`" class="text-2xl font-semibold tracking-[-0.01em]">
        {{ t(`budgets.wizard.${step}.title`) }}
      </h1>
      <p class="text-muted-foreground text-sm">
        {{ t(`budgets.wizard.${step}.body`) }}
      </p>
    </header>

    <div
      role="group"
      :aria-labelledby="`budget-step-${step}`"
      class="flex flex-1 flex-col gap-3"
      :data-testid="`budget-step-${step}`"
    >
      <template v-if="step === 'period'">
        <InputRow
          v-model="draft.activeFrom"
          :label="t('budgets.form.activeFrom')"
          type="date"
          :invalid-text="t('form.dateUnfinished')"
          data-testid="budget-active-from"
          @invalid-change="unfinished.from = $event"
        />
        <InputRow
          v-model="draft.activeTo"
          :label="t('budgets.form.activeTo')"
          :optional="t('form.optional')"
          type="date"
          :min="draft.activeFrom"
          :invalid-text="t('form.dateUnfinished')"
          data-testid="budget-active-to"
          @invalid-change="unfinished.to = $event"
        />
      </template>

      <AppCurrencySelect
        v-else-if="step === 'currency'"
        v-model="draft.currency"
        :label="t('budgets.form.currency')"
        :frequent="reportingCurrencies"
        data-testid="budget-currency"
        @pick="currencyTaken = true"
      />

      <template v-else-if="step === 'categories'">
        <ul class="flex flex-wrap gap-2" data-testid="budget-palette">
          <li v-for="c in palette" :key="c.id">
            <CategoryChip
              :label="c.name"
              :emoji="c.emoji"
              :selected="isPicked(c.id)"
              :data-testid="`budget-chip-${c.id}`"
              @update:selected="toggle(c, $event)"
            />
          </li>
          <li v-for="c in typedIn" :key="c.id">
            <CategoryChip
              :label="c.name"
              selected
              :data-testid="`budget-chip-${c.id}`"
              @update:selected="toggle(c, $event)"
            />
          </li>
        </ul>

        <div class="flex flex-wrap items-end gap-2">
          <InputRow
            v-model="custom"
            :label="t('budgets.wizard.own')"
            maxlength="60"
            :placeholder="t('budgets.wizard.ownHint')"
            class="min-w-0 flex-[1_1_10rem]"
            data-testid="budget-custom"
            @keydown.enter.prevent="addCustom"
          />
          <Button
            type="button"
            variant="outline"
            class="min-h-14"
            :disabled="custom.trim() === ''"
            data-testid="budget-custom-add"
            @click="addCustom"
          >
            {{ t('budgets.wizard.add') }}
          </Button>
        </div>
      </template>

      <template v-else-if="step === 'limits'">
        <!-- One currency for all of them, chosen two steps back: the label says it. -->
        <MoneyRow
          v-for="c in draft.picked"
          :key="c.id"
          :model-value="draft.limits[c.id] ?? ''"
          :label="`${c.name} · ${draft.currency}`"
          required
          :currency="draft.currency"
          :scale="scale"
          :locale="uiLocale"
          :invalid-text="t('money.checkAmount', { scale })"
          :data-testid="`budget-limit-${c.id}`"
          @invalid-change="invalidLimits[c.id] = $event"
          @update:model-value="draft.limits[c.id] = $event"
        />
      </template>

      <template v-else>
        <ul
          class="bg-surface shadow-card flex flex-col gap-2 rounded-xl p-4"
          data-testid="budget-summary"
        >
          <li
            v-for="c in draft.picked"
            :key="c.id"
            class="flex items-baseline justify-between gap-3"
          >
            <span class="truncate text-sm">
              <span v-if="c.emoji" aria-hidden="true">{{ c.emoji }} </span>{{ c.name }}
            </span>
            <span class="font-mono text-sm tabular-nums">{{
              formatMoney(draft.limits[c.id] ?? '0', draft.currency, uiLocale, { scale })
            }}</span>
          </li>
        </ul>
        <p class="text-muted-foreground text-sm">
          {{
            t('budgets.wizard.confirm.period', {
              from: formatDay(draft.activeFrom, uiLocale),
              to: draft.activeTo ? formatDay(draft.activeTo, uiLocale) : t('budgets.wizard.open'),
            })
          }}
        </p>
        <p v-if="failed" role="alert" class="text-negative text-sm" data-testid="budget-failed">
          {{ failed }}
        </p>
      </template>
    </div>

    <!--
      The reference's footer: a text link back on the left, a dark pill with an
      arrow on the right, and the progress of the steps under both.
    -->
    <footer class="flex flex-col gap-3">
      <p
        :id="heldId"
        role="status"
        class="text-ink text-sm empty:-mb-3"
        data-testid="budget-offline"
      >
        {{ held ? t('form.offline') : '' }}
      </p>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <Button
          type="button"
          variant="ghost"
          class="min-h-11"
          data-testid="budget-back"
          @click="back"
        >
          <ChevronLeftIcon aria-hidden="true" class="size-4" />
          {{ step === 'period' ? t('budgets.form.cancel') : t('budgets.wizard.back') }}
        </Button>
        <Button
          type="button"
          size="lg"
          class="min-h-12 rounded-full px-6"
          :disabled="!canAdvance || held || busy"
          :aria-describedby="held ? heldId : undefined"
          data-testid="budget-next"
          @click="forward"
        >
          {{
            isLast
              ? t('budgets.wizard.create', { n: draft.picked.length }, draft.picked.length)
              : t('budgets.wizard.next')
          }}
          <ChevronRightIcon aria-hidden="true" class="size-4" />
        </Button>
      </div>
      <ProgressRule
        :value="index + 1"
        :max="BUDGET_STEPS.length"
        :label="t('budgets.wizard.stepOf', { step: index + 1, total: BUDGET_STEPS.length })"
        counts
        data-testid="budget-progress"
      />
    </footer>

    <SavedBefore
      :failure="failure"
      @open="emit('openSaved', $event.id, draft.picked.length > 1)"
      @another="forward"
    />
  </section>
</template>
