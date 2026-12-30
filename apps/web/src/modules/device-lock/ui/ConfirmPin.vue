<script setup lang="ts">
/** A step that takes something off the lock: what it costs, the current PIN, and the button. */
import { computed, ref, useId, useTemplateRef } from 'vue';
import { useLockSettingsWords } from './lock-settings-words';
import { Button } from '@magermoney/ui';
import CheckProgress from '@/shared/privacy/CheckProgress.vue';
import PinField, { PIN_LENGTH } from '@/shared/privacy/PinField.vue';
import PinPause from '@/shared/privacy/PinPause.vue';
import type { PinPause as Pause } from '@/shared/privacy/use-pin-pause';
import type { PinResult } from '../application/device-lock';
import type { PasskeyResult } from '../application/passkeys';
import { useLockForm } from '../application/use-lock-form';

const props = defineProps<{
  note: string;
  action: string;
  pause: Pause;
  run: (pin: string) => Promise<PinResult | PasskeyResult>;
}>();
const emit = defineEmits<{ done: [] }>();
const { t } = useLockSettingsWords();
const id = useId();
const { busy, slow, wrong, problem, submit, stop, forget } = useLockForm(props.pause);

const pin = ref('');
const tried = ref(false);
const field = useTemplateRef<InstanceType<typeof PinField>>('field');
const short = computed(() => tried.value && pin.value.length < PIN_LENGTH);
const held = computed(() => busy.value || props.pause.on.value);

async function confirm() {
  if (held.value) return;
  tried.value = true;
  if (short.value) return field.value?.focus();
  const digits = pin.value;
  const answer = await submit(() => props.run(digits));
  if (!answer) return;
  tried.value = false;
  pin.value = '';
  if (answer.isOk()) emit('done');
  else if (wrong.value) field.value?.focus();
}
function cancel() {
  stop();
  tried.value = false;
  pin.value = '';
  field.value?.focus();
}
</script>

<template>
  <form class="flex max-w-sm flex-col gap-4" novalidate @submit.prevent="confirm">
    <p :id="id" class="text-sm leading-relaxed text-pretty text-muted-foreground">
      {{ note }}
    </p>
    <PinField
      ref="field"
      v-model="pin"
      :label="t('lockSettings.currentPin')"
      :hint="t('lockSettings.sixDigits')"
      :error="short ? t('lockSettings.short') : wrong ? t('lock.wrong') : undefined"
      :held="held"
      @update:model-value="(typed: string) => typed && forget()"
    />
    <PinPause :pause="pause" />
    <p v-if="problem" role="alert" class="text-sm leading-relaxed text-destructive">
      {{ t(`lockSettings.problem.${problem}`) }}
    </p>
    <CheckProgress v-if="busy" :slow="slow" @cancel="cancel" />
    <Button
      type="submit"
      variant="destructive"
      class="h-auto min-h-11 w-full whitespace-normal"
      :aria-describedby="id"
      :disabled="pause.on.value"
      :pending="busy"
      inside
      data-testid="lock-confirm"
    >
      {{ action }}
    </Button>
  </form>
</template>
