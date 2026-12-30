<script setup lang="ts">
/**
 * Adds the device's own check, or puts a new key in place of the old one. Three
 * presses, because Safari gives one question to one press: the PIN, the key,
 * and a try of that key. Until the last one the lock is as it was.
 */
import { computed, nextTick, ref, shallowRef, useId, useTemplateRef } from 'vue';
import { useLockSettingsWords } from './lock-settings-words';
import { Button } from '@magermoney/ui';
import CheckProgress from '@/shared/privacy/CheckProgress.vue';
import PinField from '@/shared/privacy/PinField.vue';
import PinPause from '@/shared/privacy/PinPause.vue';
import type { PinPause as Pause } from '@/shared/privacy/use-pin-pause';
import type { Passkeys } from '../application/device-lock';
import type { Step } from '../application/passkeys';
import { useLockForm } from '../application/use-lock-form';

const props = defineProps<{ passkeys: Passkeys; pause: Pause }>();
const emit = defineEmits<{ done: [] }>();
const { t } = useLockSettingsWords();
const id = useId();
const { busy, slow, wrong, problem, submit, stop, forget } = useLockForm(props.pause);

const create = shallowRef<Step<Step> | null>(null);
const attempt = shallowRef<Step | null>(null);
const step = computed(() => (attempt.value ? 3 : create.value ? 2 : 1));
const pin = ref('');
/** Each step can be taken once, so after a refusal it all begins again. */
const again = ref(false);
const field = useTemplateRef<InstanceType<typeof PinField>>('field');
const root = useTemplateRef<HTMLElement>('root');

const toButton = () =>
  nextTick(() => root.value?.querySelector<HTMLElement>('[data-step]')?.focus());
function restart() {
  create.value = attempt.value = null;
  void nextTick(() => field.value?.focus());
}

async function confirm(digits: string) {
  if (busy.value || props.pause.on.value) return;
  again.value = false;
  const answer = await submit(() => props.passkeys.prepare(digits));
  if (!answer) return;
  pin.value = '';
  if (answer.isErr()) return;
  create.value = answer.value;
  void toButton();
}
async function make() {
  const answer = await submit(create.value!);
  if (!answer) return;
  if (answer.isErr()) return begin();
  attempt.value = answer.value;
  void toButton();
}
async function check() {
  const answer = await submit(attempt.value!);
  if (answer?.isOk()) emit('done');
  else if (answer) begin();
}
/** A refused step is spent. The storage says its own reason, the rest one line for both. */
function begin() {
  again.value = !!problem.value && problem.value !== 'storage';
  if (again.value) forget();
  restart();
}
function cancel() {
  stop();
  pin.value = '';
  restart();
}
</script>

<template>
  <div ref="root" class="flex max-w-sm flex-col gap-4">
    <div class="space-y-1">
      <p class="text-sm font-medium">
        {{ t('lockSettings.device.step', { n: step }) }}
      </p>
      <p :id="id" class="text-sm leading-relaxed text-pretty text-muted-foreground">
        {{
          step === 1
            ? t('lockSettings.device.confirm')
            : step === 2
              ? t('lockSettings.device.create')
              : t('lockSettings.device.try')
        }}
      </p>
    </div>
    <p v-if="again || problem" role="alert" class="text-sm leading-relaxed text-destructive">
      {{ again ? t('lockSettings.device.failed') : t(`lockSettings.problem.${problem!}`) }}
    </p>
    <template v-if="step === 1">
      <PinField
        ref="field"
        v-model="pin"
        :label="t('lockSettings.currentPin')"
        :hint="t('lock.pinHint')"
        :error="wrong ? t('lock.wrong') : undefined"
        :held="busy || pause.on.value"
        @update:model-value="(typed: string) => typed && forget()"
        @complete="confirm"
      />
      <PinPause :pause="pause" />
    </template>
    <Button
      v-else
      type="button"
      class="h-auto min-h-11 w-full whitespace-normal"
      data-step
      :aria-describedby="id"
      :pending="busy"
      inside
      :data-testid="step === 2 ? 'key-create' : 'key-try'"
      @click="step === 2 ? make() : check()"
    >
      {{ step === 2 ? t('lockSettings.device.createAction') : t('lockSettings.device.tryAction') }}
    </Button>
    <CheckProgress v-if="busy" :slow="slow" @cancel="cancel" />
  </div>
</template>
