<script setup lang="ts">
/**
 * Writing a goal down, and changing one. Four fields and no ceremony: a name,
 * the amount, the currency it is counted in, and — optionally — a date it is
 * wanted by.
 *
 * What the goal holds is not here, and cannot be: it is the accounts linked to
 * it, which are chosen on the goal's own screen once it exists (ADR 0003).
 */
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { useRoute, useRouter } from 'vue-router';
import {
  Button,
  Input,
  MoneyInput,
  Skeleton,
  amountsHidden,
  revealFirst,
  useToast,
  type AmountLocale,
} from '@magermoney/ui';
import { AppCurrencySelect, useCurrencies } from '@/modules/currencies';
import { useDisplayCurrency } from '@/modules/rates';
import { Decimal, isMarkEmoji, type MarkColor } from '@magermoney/domain';
import { errorKeyFor } from '@/shared/api/error-messages';
import MarkField from '@/shared/marks/MarkField.vue';
import { usePageTitle } from '@/shared/layout/page-bar';
import { useCreateGoal, useUpdateGoal } from '../application/use-goal-mutations';
import { GOALS_KEY, useGoals } from '../application/use-goals';

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const uiLocale = computed(() => locale.value as AmountLocale);
const { toast } = useToast();
const { current } = useDisplayCurrency();
const { dtos } = useGoals();
const { create, isPending: creating } = useCreateGoal();
const { update, isPending: updating } = useUpdateGoal();

const { state, retry, retrying } = useReadRegion({ keys: () => [GOALS_KEY] });
const editingId = computed(() => (route.params.id ? String(route.params.id) : null));
const existing = computed(() => dtos.value.find((g) => g.id === editingId.value));
const missing = computed(
  () => editingId.value !== null && state.value === 'ready' && !existing.value,
);

const form = reactive({
  name: '',
  icon: null as string | null,
  color: null as MarkColor | null,
  targetAmount: '',
  currency: current.value,
  targetDate: '',
});
const currencies = useCurrencies();
const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);
const draftInvalid = ref(false);
const submitted = ref(false);

watch(
  existing,
  (g) => {
    if (!g) return;
    form.name = g.name;
    /* An icon from before the emoji rule would be refused on save; it reads as none. */
    form.icon = g.icon !== null && isMarkEmoji(g.icon) ? g.icon : null;
    form.color = g.color;
    form.targetAmount = g.targetAmount;
    form.currency = g.currency;
    form.targetDate = g.targetDate ?? '';
  },
  { immediate: true },
);

const isPending = computed(() => creating.value || updating.value);
const nameInvalid = computed(() => submitted.value && form.name.trim() === '');
const hasAmount = computed(() => form.targetAmount !== '' && new Decimal(form.targetAmount).gt(0));
const amountInvalid = computed(() => draftInvalid.value || (submitted.value && !hasAmount.value));

usePageTitle(() => (editingId.value ? t('goals.form.editTitle') : t('goals.form.newTitle')));

async function submit() {
  if (!revealFirst()) return;
  submitted.value = true;
  if (nameInvalid.value || amountInvalid.value || isPending.value) return;
  const targetAmount = form.targetAmount;
  const input = {
    name: form.name.trim(),
    icon: form.icon,
    color: form.color,
    currency: form.currency,
    targetDate: form.targetDate === '' ? null : form.targetDate,
  };
  try {
    const saved = editingId.value
      ? await update(editingId.value, {
          ...input,
          ...(targetAmount === existing.value?.targetAmount ? {} : { targetAmount }),
        })
      : await create({ ...input, targetAmount });
    toast.success(editingId.value ? t('goals.form.saved') : t('goals.form.created'));
    await router.replace({ name: 'goal', params: { id: saved.id } });
  } catch (e) {
    toast.error(() => t(errorKeyFor(e, 'goals.error.title')));
  }
}
</script>

<template>
  <section class="flex flex-col gap-5 pb-8">
    <h1 class="sr-only text-2xl font-semibold tracking-[-0.01em] md:not-sr-only">
      {{ editingId ? t('goals.form.editTitle') : t('goals.form.newTitle') }}
    </h1>

    <Skeleton v-if="editingId && state === 'loading'" class="h-64 w-full rounded-xl" />

    <ReadProblem
      v-else-if="editingId && hasReadProblem(state)"
      :state="state"
      :title="t('goals.error.title')"
      :pending="retrying"
      @retry="retry"
    />
    <p v-else-if="missing" class="text-muted-foreground text-sm" data-testid="goal-form-missing">
      {{ t('goals.form.missing') }}
    </p>

    <form v-else class="flex flex-col gap-4" data-testid="goal-form" @submit.prevent="submit">
      <!--
        The disc sits beside the name it is drawn from: its initial is the
        name's first letter until an emoji replaces it. A sibling of the label,
        not inside it — a button within a label would hand its taps to the input.
      -->
      <div class="flex items-start gap-3">
        <div class="pt-6.5">
          <MarkField v-model:emoji="form.icon" v-model:color="form.color" :name="form.name" />
        </div>
        <label class="flex min-w-0 flex-1 flex-col gap-1.5">
          <span class="text-sm font-medium">{{ t('goals.form.name') }}</span>
          <Input
            v-model="form.name"
            data-testid="goal-name"
            :aria-invalid="nameInvalid"
            :placeholder="t('goals.form.namePlaceholder')"
            class="min-h-11"
          />
          <span v-if="nameInvalid" class="text-destructive text-xs">{{
            t('goals.form.nameRequired')
          }}</span>
        </label>
      </div>

      <label class="flex flex-col gap-1.5">
        <span class="text-sm font-medium">{{ t('goals.form.target') }}</span>
        <MoneyInput
          v-model="form.targetAmount"
          :scale="scale"
          :currency="form.currency"
          :locale="uiLocale"
          data-testid="goal-target"
          :aria-invalid="amountInvalid && !amountsHidden()"
          class="min-h-11"
          @invalid-change="draftInvalid = $event"
        />
        <span v-if="amountInvalid && !amountsHidden()" class="text-destructive text-xs">{{
          draftInvalid ? t('money.checkAmount', { scale }) : t('goals.form.targetPositive')
        }}</span>
      </label>

      <label class="flex flex-col gap-1.5">
        <span class="text-sm font-medium">{{ t('goals.form.currency') }}</span>
        <AppCurrencySelect v-model="form.currency" data-testid="goal-currency" />
      </label>

      <label class="flex flex-col gap-1.5">
        <span class="text-sm font-medium">{{ t('goals.form.by') }}</span>
        <Input v-model="form.targetDate" type="date" data-testid="goal-date" class="min-h-11" />
        <span class="text-muted-foreground text-xs">{{ t('goals.form.byHint') }}</span>
      </label>

      <div class="flex gap-3 pt-2">
        <Button
          type="submit"
          class="min-h-11 rounded-xl px-5"
          :disabled="isPending"
          data-testid="goal-save"
        >
          {{ isPending ? t('goals.form.saving') : t('goals.form.save') }}
        </Button>
        <Button
          type="button"
          variant="ghost"
          class="min-h-11 rounded-xl px-4"
          @click="router.back()"
        >
          {{ t('action.back') }}
        </Button>
      </div>
    </form>
  </section>
</template>
