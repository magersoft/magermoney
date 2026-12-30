<script setup lang="ts">
/** Every Spend recorded under no Budget: no limit, no bar, and what it comes to stands on the tab. */
import { SkeletonRows } from '@magermoney/ui';
import { usePageTitle } from '@/shared/layout/page-bar';
import { NO_BUDGET } from '@/modules/spends';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem } from '@/shared/query/screen-state';
import { useSpendList } from '../application/use-spend-list';
import SpendList from './SpendList.vue';
import { useSpendWords } from '@/shared/words/spend-words';

const { t } = useSpendWords();
const { spends, pending, period, state, retry, retrying } = useSpendList(NO_BUDGET);
usePageTitle(() => t('spends.loose'));
</script>

<template>
  <section class="flex flex-col gap-6 pb-8" data-testid="loose-spends">
    <h1 class="text-2xl font-semibold tracking-[-0.01em] max-md:sr-only">
      {{ t('spends.loose') }}
    </h1>
    <ReadProblem
      v-if="hasReadProblem(state)"
      :state="state"
      :title="t('spends.notLoaded')"
      :pending="retrying"
      @retry="retry"
    />
    <SkeletonRows v-else-if="state === 'loading'" title lead="day" />
    <SpendList v-else-if="spends && period" :spends="spends" :period="period" />
    <SpendList v-if="!spends && pending.length && period" :spends="pending" :period="period" />
  </section>
</template>
