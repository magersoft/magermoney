<script setup lang="ts">
/**
 * How far along the first run is: in words, and drawn as one mark a question.
 * The language stands beside it on every step, because the person may meet the
 * first one in a language they do not read.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { LanguageSwitch } from '@/modules/profile';
import { QUESTIONS, STEPS, type Step } from '../domain/steps';

const { step } = defineProps<{ step: Step }>();
const { t } = useI18n();
const at = computed(() => STEPS.indexOf(step));
</script>

<template>
  <div class="flex flex-col gap-3">
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p class="text-sm text-muted-foreground" data-testid="first-run-progress">
        {{
          step === 'ready'
            ? t('firstRun.last')
            : t('firstRun.step', { n: at + 1, total: QUESTIONS })
        }}
      </p>
      <LanguageSwitch />
    </div>
    <div class="flex gap-1.5" aria-hidden="true">
      <span
        v-for="n in QUESTIONS"
        :key="n"
        class="h-1.5 flex-1 overflow-hidden rounded-full bg-muted-foreground/25"
      >
        <span
          class="block h-full origin-left rounded-full bg-primary transition-transform duration-base ease-out-quart motion-reduce:transition-none"
          :class="n - 1 <= at ? 'scale-x-100' : 'scale-x-0'"
        />
      </span>
    </div>
  </div>
</template>
