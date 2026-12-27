<script setup lang="ts">
/** To the next question: the main button once there is an answer, a quiet one while there is none. */
import { useRouter } from 'vue-router';
import { Button } from '@magermoney/ui';
import { after, pathOf, type Step } from '../domain/steps';

const { step, quiet = false } = defineProps<{ step: Step; label: string; quiet?: boolean }>();
const router = useRouter();
</script>

<template>
  <Button
    type="button"
    :variant="quiet ? 'ghost' : 'default'"
    class="h-auto min-h-12 w-full py-2 text-base whitespace-normal"
    :class="quiet && 'text-accent-foreground hover:text-accent-foreground'"
    :data-testid="quiet ? 'step-without' : 'step-next'"
    @click="router.push(pathOf(after(step)))"
  >
    {{ label }}
  </Button>
</template>
