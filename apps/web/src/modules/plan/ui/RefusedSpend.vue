<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Button, amountsHidden, revealFirst } from '@magermoney/ui';
import type { CreateSpendInput } from '@magermoney/contracts';
import { useAccounts } from '@/modules/accounts';
import { seenOf } from '@/modules/spends';
import { usePurchaseWords } from './purchase-words';
import { usePurchaseDecision } from './use-purchase-decision';
import PurchaseQuestion from './PurchaseQuestion.vue';

const props = defineProps<{ draft: CreateSpendInput; busy: boolean }>();
const emit = defineEmits<{ answer: [input: CreateSpendInput, price: string | null] }>();
const { t } = usePurchaseWords();
const { accounts } = useAccounts();
const account = computed(() =>
  accounts.value.find((a) => !a.archivedAt && a.id === props.draft.accountId),
);
const answer = ref<CreateSpendInput['way']>();
const tried = ref(false);
const { prompt, price, way, tooMuch, effect, shown } = usePurchaseDecision({
  account,
  amount: computed(() => props.draft.amount),
  code: computed(() => props.draft.currency),
  date: computed(() => props.draft.spentOn),
  answer,
  validAmount: computed(() => !amountsHidden()),
  busy: computed(() => props.busy),
});
watch(
  [
    () => account.value?.current?.id,
    () => account.value?.current?.version,
    () => account.value?.stated?.id,
    () => account.value?.stated?.version,
  ],
  () => {
    answer.value = undefined;
    tried.value = false;
  },
  { flush: 'sync' },
);
function submit() {
  if (!revealFirst() || props.busy) return;
  tried.value = true;
  if (!account.value || !way.value || tooMuch.value) return;
  emit(
    'answer',
    { ...props.draft, way: way.value, seen: seenOf(account.value), queued: false },
    price.value,
  );
}
</script>
<template>
  <div
    v-if="!amountsHidden() && account && account.balance !== null"
    class="mt-3 space-y-2"
    data-testid="refused-spend"
  >
    <PurchaseQuestion v-if="prompt" v-model="answer" :prompt="prompt" :tried="tried" />
    <p v-if="tooMuch" class="text-sm text-destructive" role="alert">
      {{ t('purchase.short', { amount: shown(account.balance) }) }}
    </p>
    <p v-else-if="effect" class="text-sm">
      {{ effect }}
    </p>
    <Button
      type="button"
      class="w-full"
      :pending="busy"
      :pending-label="t('pending.recording')"
      @click="submit"
    >
      {{ t('purchase.save') }}
    </Button>
  </div>
</template>
