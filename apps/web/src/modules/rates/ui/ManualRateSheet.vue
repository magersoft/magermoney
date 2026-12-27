<script setup lang="ts">
/** One override: a currency, a date, its USD price. The API hint keeps a typo from becoming a rate. */
import { ref, watch, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Button,
  Input,
  MoneyInput,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  amountsHidden,
  revealFirst,
  useToast,
} from '@magermoney/ui';
import { AppCurrencySelect } from '@/modules/currencies';
import { formatRate, type MoneyLocale } from '@/shared/money/format';
import { errorKeyFor } from '@/shared/api/error-messages';
import { useWriteHold } from '@/shared/forms';
import { todayIso } from '../domain';
import { useManualRate } from '../application/use-manual-rate';
import { useNewRecordCurrency } from '../application/use-new-record-currency';
import { useRates } from '../application/use-rates';

const props = defineProps<{ open: boolean; base?: string }>();
const emit = defineEmits<{ 'update:open': [open: boolean] }>();
const { t, locale } = useI18n();
const { toast } = useToast();
const { set, isPending } = useManualRate();
const hold = useWriteHold(() => props.open);
const busy = computed(() => hold.held.value || isPending.value);
/* Rates are stored against the dollar, so the dollar cannot be the one being priced. */
const priced = (code: string) => code !== 'USD';
const base = ref(props.base ?? '');
const date = ref(todayIso());
const value = ref('');
const invalid = ref(false);
/** Something of the rate is written: it is the rate of this currency. */
const typed = ref(false);
const picked = ref(false);
watch(
  () => props.open,
  (o) => {
    if (o) {
      base.value = props.base ?? '';
      typed.value = false;
      picked.value = false;
      date.value = todayIso();
      value.value = '';
    }
  },
);
useNewRecordCurrency({
  taken: () =>
    !props.open || props.base !== undefined || (base.value !== '' && (picked.value || typed.value)),
  put: (code) => (base.value = code),
  among: priced,
});
const { table } = useRates();
/**
 * A plain computed rather than an inline `as 'ru' | 'en'` cast in the
 * template: the eslint-plugin-vue template parser misreads the union type's
 * `|` inside a bound attribute as a (deprecated) filter pipe.
 */
const uiLocale = computed(() => locale.value as MoneyLocale);
const apiValue = computed(() =>
  amountsHidden()
    ? null
    : (table.value?.rateOf(base.value).match(
        (v) => formatRate(v, uiLocale.value),
        () => null,
      ) ?? null),
);
async function submit() {
  if (!revealFirst()) return;
  if (busy.value || invalid.value || value.value === '' || base.value === '') return;
  const letGo = hold.take();
  if (!letGo) return;
  try {
    await set({ base: base.value, date: date.value, value: value.value });
    hold.done();
    emit('update:open', false);
  } catch (e) {
    letGo();
    hold.told(toast(() => t(errorKeyFor(e, 'rates.failed'))));
  }
}
</script>

<template>
  <Sheet :open="open" @update:open="emit('update:open', $event)">
    <!-- Nothing here describes the sheet beyond its title, so the dialog is told it has no description. -->
    <SheetContent
      side="bottom"
      :aria-describedby="undefined"
      :close-label="t('sheet.close')"
      class="rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <SheetHeader>
        <SheetTitle>{{ t('rates.sheetTitle') }}</SheetTitle>
      </SheetHeader>
      <form class="mt-4 space-y-4" @submit.prevent="submit">
        <AppCurrencySelect
          v-model="base"
          :label="t('rates.currency')"
          :filter="(c) => priced(c.code)"
          data-testid="manual-base"
          @pick="picked = true"
        />
        <label class="block"
          ><span class="text-xs text-muted-foreground">{{ t('rates.date') }}</span
          ><Input v-model="date" type="date" class="mt-1" data-testid="manual-date"
        /></label>
        <label class="block"
          ><span class="text-xs text-muted-foreground">{{ t('rates.value', { code: base }) }}</span>
          <MoneyInput
            v-model="value"
            :scale="10"
            :locale="uiLocale"
            class="mt-1"
            data-testid="manual-value"
            @invalid-change="invalid = $event"
            @input="typed = true"
          />
          <span v-if="apiValue" class="mt-1 block text-xs text-muted-foreground">{{
            t('rates.hint', { code: base, value: apiValue })
          }}</span>
        </label>
        <Button
          type="submit"
          size="lg"
          class="w-full"
          :disabled="!amountsHidden() && (invalid || busy || value === '' || base === '')"
          data-testid="manual-save"
        >
          {{ t('rates.save') }}
        </Button>
      </form>
    </SheetContent>
  </Sheet>
</template>
