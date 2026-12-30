<script setup lang="ts">
/** What there is to know about the sums of the tab: at which rates, how old, and what is not in them. */
import { RateNote, type RateGroup } from '@/modules/rates';
import { useSpendWords } from '@/shared/words/spend-words';

defineProps<{ rates: readonly RateGroup[]; old: boolean; unpriced: readonly string[] }>();
const { t } = useSpendWords();
</script>

<template>
  <RateNote
    v-for="group in rates"
    :key="group.date"
    v-bind="group"
    data-testid="budgets-rate-note"
  />
  <p v-if="old" role="status" class="text-xs text-muted-foreground">
    {{ t('readState.refreshFailed') }}
  </p>
  <p v-if="unpriced.length > 0" class="mt-1 text-xs text-muted-foreground">
    {{ t('budgets.unconvertible', { names: unpriced.join(', ') }) }}
  </p>
</template>
