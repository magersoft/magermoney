<script setup lang="ts">
/**
 * Saying what a thing is worth today — or on some earlier day nobody got round
 * to writing down.
 *
 * One opinion per thing per day: the database says so, and the sheet says the
 * same thing back when the date is already taken, rather than leaving the
 * refusal to look like a failure.
 */
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Button,
  InputRow,
  MoneyInput,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  amountsHidden,
  askUnfinished,
  revealFirst,
  useToast,
  type AmountLocale,
} from '@magermoney/ui';
import { Decimal } from '@magermoney/domain';
import { todayIso } from '@/modules/rates';
import { errorKeyFor } from '@/shared/api/error-messages';
import { useAddValuation } from '../application/use-asset-mutations';

const props = defineProps<{ open: boolean; assetId: string; scale: number }>();
const emit = defineEmits<{ 'update:open': [boolean] }>();

const { t, locale } = useI18n();
const uiLocale = computed(() => locale.value as AmountLocale);
const { toast } = useToast();
const { add, isPending } = useAddValuation(props.assetId);

const form = reactive({ value: '', valuedOn: todayIso() });
const draftInvalid = ref(false);
const dateUnfinished = ref(false);
const submitted = ref(false);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    form.value = '';
    form.valuedOn = todayIso();
    submitted.value = false;
  },
);

const hasAmount = computed(() => form.value !== '' && new Decimal(form.value).gt(0));
const invalid = computed(() => draftInvalid.value || (submitted.value && !hasAmount.value));

async function submit(event: Event) {
  if (!revealFirst()) return;
  submitted.value = true;
  askUnfinished(event.currentTarget as HTMLFormElement);
  if (invalid.value || dateUnfinished.value || form.valuedOn === '' || isPending.value) return;
  try {
    await add({ value: form.value, valuedOn: form.valuedOn });
    toast.success(t('assets.valuationSaved'));
    emit('update:open', false);
  } catch (e) {
    toast.error(() => t(errorKeyFor(e, 'assets.valueFailed')));
  }
}
</script>

<template>
  <Sheet :open="open" @update:open="(v) => emit('update:open', v)">
    <SheetContent side="bottom" :close-label="t('sheet.close')" data-testid="valuation-sheet">
      <SheetHeader>
        <SheetTitle>{{ t('assets.revalue') }}</SheetTitle>
        <SheetDescription>{{ t('assets.revalueHint') }}</SheetDescription>
      </SheetHeader>

      <form class="flex flex-col gap-4 pt-2" novalidate @submit.prevent="submit">
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">{{ t('assets.worth') }}</span>
          <MoneyInput
            v-model="form.value"
            :scale="scale"
            :locale="uiLocale"
            data-testid="valuation-value"
            :aria-invalid="invalid && !amountsHidden()"
            class="min-h-11"
            @invalid-change="draftInvalid = $event"
          />
          <span v-if="invalid && !amountsHidden()" class="text-destructive text-xs">
            {{ draftInvalid ? t('money.checkAmount', { scale }) : t('assets.worthPositive') }}
          </span>
        </label>

        <InputRow
          v-model="form.valuedOn"
          :label="t('assets.valuedOnLabel')"
          required
          type="date"
          :empty-text="t('form.dateEmpty')"
          :invalid-text="t('form.dateUnfinished')"
          :error="submitted && form.valuedOn === '' ? t('form.dateRequired') : undefined"
          data-testid="valuation-date"
          @invalid-change="dateUnfinished = $event"
        />

        <Button
          type="submit"
          class="min-h-11 rounded-xl px-5"
          :disabled="isPending"
          :aria-busy="isPending ? 'true' : undefined"
          data-testid="valuation-save"
        >
          {{ t('assets.form.save') }}
        </Button>
      </form>
    </SheetContent>
  </Sheet>
</template>
