<script setup lang="ts">
/**
 * Saying what a thing is worth today — or on some earlier day nobody got round
 * to writing down.
 *
 * One opinion per thing per day: the database says so, and the sheet says the
 * same thing back when the date is already taken, rather than leaving the
 * refusal to look like a failure.
 */
import { computed, reactive, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Button,
  Input,
  MoneyInput,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  amountsHidden,
  revealFirst,
  useToast,
  type AmountLocale,
} from '@magermoney/ui';
import { Decimal } from '@magermoney/domain';
import { todayIso } from '@/modules/rates';
import { errorKeyFor } from '@/shared/api/error-messages';
import { SavedBeforeError } from '@/shared/api/idempotency';
import { SavedBefore, useWriteHold } from '@/shared/forms';
import { useAddValuation } from '../application/use-asset-mutations';

const props = defineProps<{ open: boolean; assetId: string; scale: number }>();
const emit = defineEmits<{ 'update:open': [boolean] }>();

const { t, locale } = useI18n();
const uiLocale = computed(() => locale.value as AmountLocale);
const { toast } = useToast();
const { add, fresh, isPending } = useAddValuation(props.assetId);
/** The first try is saved with other values: `SavedBefore` asks what to do about it. */
const saved = shallowRef<SavedBeforeError>();
const hold = useWriteHold(() => props.open);
const busy = computed(() => hold.held.value || isPending.value);

const form = reactive({ value: '', valuedOn: todayIso() });
/** The days the tries before this one were for: one of them is saved. */
const triedDays = new Set<string>();
/** What another one cannot be: there is one a day. */
const oneADay = ref(false);
const draftInvalid = ref(false);
const submitted = ref(false);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    form.value = '';
    form.valuedOn = todayIso();
    submitted.value = false;
    triedDays.clear();
    fresh();
  },
);

const hasAmount = computed(() => form.value !== '' && new Decimal(form.value).gt(0));
const invalid = computed(() => draftInvalid.value || (submitted.value && !hasAmount.value));

async function submit() {
  if (!revealFirst()) return;
  submitted.value = true;
  if (invalid.value || busy.value) return;
  const letGo = hold.take();
  if (!letGo) return;
  saved.value = undefined;
  const day = form.valuedOn;
  try {
    await add({ value: form.value, valuedOn: day });
    hold.done();
    toast.success(t('assets.valuationSaved'));
    emit('update:open', false);
  } catch (e) {
    letGo();
    if (e instanceof SavedBeforeError) {
      oneADay.value = e.same || triedDays.has(day);
      saved.value = e;
      return;
    }
    triedDays.add(day);
    hold.told(toast.error(() => t(errorKeyFor(e, 'assets.valueFailed'))));
  }
}
function openSaved() {
  emit('update:open', false);
}
</script>

<template>
  <Sheet :open="open" @update:open="(v) => emit('update:open', v)">
    <SheetContent side="bottom" :close-label="t('sheet.close')" data-testid="valuation-sheet">
      <SheetHeader>
        <SheetTitle>{{ t('assets.revalue') }}</SheetTitle>
        <SheetDescription>{{ t('assets.revalueHint') }}</SheetDescription>
      </SheetHeader>

      <form class="flex flex-col gap-4 pt-2" @submit.prevent="submit">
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

        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">{{ t('assets.valuedOnLabel') }}</span>
          <Input
            v-model="form.valuedOn"
            type="date"
            data-testid="valuation-date"
            class="min-h-11"
          />
        </label>

        <Button
          type="submit"
          class="min-h-11 rounded-xl px-5"
          :disabled="busy"
          :aria-busy="busy ? 'true' : undefined"
          data-testid="valuation-save"
        >
          {{ t('assets.form.save') }}
        </Button>
      </form>

      <SavedBefore
        :failure="saved"
        :only="oneADay ? t('assets.valuationOneADay') : undefined"
        @open="openSaved"
        @another="submit"
      />
    </SheetContent>
  </Sheet>
</template>
