<script setup lang="ts">
/**
 * Whether the money for a Spend had been taken when the balance of that day was written:
 * only the person knows. Each answer says what the Account comes to with it.
 */
import { useId } from 'vue';
import { FieldNote } from '@magermoney/ui';
import type { SpendAnswer } from '@/modules/spends';

type Way = Exclude<SpendAnswer['way'], 'balance'>;

const model = defineModel<Way | undefined>({ required: true });
defineProps<{
  question: string;
  answers: Readonly<Record<Way, string>>;
  error?: string | undefined;
}>();

const id = useId();
const WAYS: readonly Way[] = ['counted', 'debit'];
</script>

<template>
  <fieldset
    data-field-shell
    class="flex min-w-0 flex-col rounded-lg border bg-surface px-[12px] py-2"
    :class="error ? 'border-destructive' : 'border-input'"
    :aria-describedby="error ? `${id}-note` : undefined"
    data-testid="spend-way"
  >
    <!-- Floated, a legend stands inside the edge and not on it. -->
    <legend class="float-left mb-1 w-full text-sm text-pretty wrap-anywhere">
      {{ question }}
    </legend>
    <label
      v-for="way in WAYS"
      :key="way"
      class="flex min-h-11 cursor-pointer items-center gap-3 py-1.5 text-base font-medium"
    >
      <input
        v-model="model"
        type="radio"
        :name="id"
        :value="way"
        :aria-invalid="error ? 'true' : undefined"
        class="size-5 shrink-0 accent-primary"
        :data-testid="`spend-way-${way}`"
      />
      <span class="min-w-0 text-pretty wrap-anywhere">{{ answers[way] }}</span>
    </label>
    <FieldNote :id="`${id}-note`" :error="error" />
  </fieldset>
</template>
