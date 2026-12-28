<script setup lang="ts">
/** What the month will leave, with the way into the plan for whoever has none yet. */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { MonthPlan } from '@magermoney/domain';
import RemainderRule from '@/shared/money/RemainderRule.vue';

const { plan } = defineProps<{ plan: MonthPlan; empty: boolean }>();

const { t } = useI18n();
const names = computed(() => plan.unconvertible.map((r) => r.name).join(', '));
</script>

<template>
  <section data-testid="dash-plan" class="flex flex-col gap-3">
    <div
      v-if="empty"
      class="bg-surface shadow-card flex flex-col items-start gap-2 rounded-xl p-4"
      data-testid="dash-plan-empty"
    >
      <h2 class="text-sm text-muted-foreground">
        {{ t('dashboard.plan.title') }}
      </h2>
      <p class="text-sm text-muted-foreground">
        {{ t('dashboard.plan.empty') }}
      </p>
      <RouterLink
        :to="{ name: 'plan', query: { tab: 'income' } }"
        class="inline-flex items-center text-sm text-accent-foreground underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
      >
        {{ t('dashboard.plan.emptyCta') }}
      </RouterLink>
    </div>

    <div
      v-else
      class="bg-surface shadow-card flex flex-col gap-1 rounded-xl px-4 py-3 md:gap-2 md:py-4"
    >
      <h2 class="text-sm text-muted-foreground">
        {{ t('dashboard.plan.title') }}
      </h2>
      <RemainderRule :plan="plan" test-prefix="dash-plan" class="max-md:gap-2" />
      <p
        v-if="plan.unconvertible.length > 0"
        class="text-xs text-muted-foreground"
        data-testid="dash-plan-unconvertible"
      >
        {{ t('dashboard.unconvertible', { codes: names }) }}
      </p>
    </div>
  </section>
</template>
