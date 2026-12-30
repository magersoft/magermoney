<script setup lang="ts">
import { useId } from 'vue';
import { usePurchaseWords } from './purchase-words';
const { t } = usePurchaseWords();
const id = useId();
defineProps<{ prompt: { ask: string; counted: string; debit: string }; tried: boolean }>();
const answer = defineModel<'counted' | 'debit' | undefined>({ default: undefined });
</script>
<template>
  <fieldset data-field-shell class="min-w-0 space-y-1 py-2" data-testid="spend-question">
    <legend class="text-base font-medium break-words">
      {{ prompt.ask }}
    </legend>
    <label
      v-for="option in ['counted', 'debit'] as const"
      :key="option"
      class="flex min-h-11 items-center gap-3 py-1"
      ><input
        v-model="answer"
        type="radio"
        :name="id"
        :value="option"
        class="accent-accent size-5 shrink-0"
        :aria-invalid="tried && !answer"
      /><span>{{ prompt[option] }}</span></label
    >
    <p v-if="tried && !answer" role="alert" class="text-destructive text-sm">
      {{ t('purchase.choose') }}
    </p>
  </fieldset>
</template>
