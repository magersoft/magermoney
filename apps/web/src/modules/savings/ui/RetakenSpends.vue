<script setup lang="ts">
/**
 * A month closed again takes in every Spend recorded since it was closed first
 * (ADR 0040), and the Limits start over. Said before the press, and with no
 * number: a Spend made offline may still be on its way. A list that did not come
 * is no reason to keep silent.
 */
import { computed } from 'vue';
import { isLater, type ClosedSnapshot } from '@magermoney/domain';
import { useSpendsSince } from '@/modules/spends';
import { useSpendWords } from '@/shared/words/spend-words';

const { month } = defineProps<{ month: ClosedSnapshot }>();

const { t } = useSpendWords();
const { spends } = useSpendsSince(() => month.takenOn);
const moved = computed(
  () => spends.value?.some((s) => !month.takenAt || isLater(s.knownAt, month.takenAt)) ?? true,
);
</script>

<template>
  <p v-if="moved" class="text-ink text-sm" data-testid="close-spends">
    {{ t('spends.closedAgain') }}
  </p>
</template>
