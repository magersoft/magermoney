<script setup lang="ts">
/**
 * The route behind the income-source sheet. `/plan/income/new` and
 * `/plan/income/:id/edit` stay links anyone can keep; what opens on them is the
 * same sheet the "+" raises.
 *
 * A saved source goes to its own screen, as it always did; closing the sheet
 * without saving goes back to the Plan.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { INCOME_SOURCES_KEY, useIncomeSources } from '../application/use-income-sources';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { Skeleton } from '@magermoney/ui';
import { useRoute, useRouter } from 'vue-router';
import IncomeSourceSheet from './IncomeSourceSheet.vue';

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const { dtos } = useIncomeSources();
const { state, retry, retrying } = useReadRegion({ keys: () => [INCOME_SOURCES_KEY] });
const editingId = computed(() => (route.params.id ? String(route.params.id) : null));

const found = computed(
  () => editingId.value === null || dtos.value.some((source) => source.id === editingId.value),
);

const back = () => router.replace({ name: 'plan', query: { tab: 'income' } });
const opened = (id: string) => router.replace(`/plan/income/${id}`);
</script>

<template>
  <IncomeSourceSheet v-if="found" open :source-id="editingId" @update:open="back" @saved="opened" />
  <ReadProblem
    v-else-if="hasReadProblem(state)"
    :state="state"
    :title="t('readState.incomeSource')"
    :pending="retrying"
    @retry="retry"
  />
  <Skeleton v-else-if="state === 'loading'" class="h-64 w-full rounded-xl" />
  <p v-else class="mt-10 text-center text-sm text-muted-foreground">
    {{ t('income.source.notFound') }}
  </p>
</template>
