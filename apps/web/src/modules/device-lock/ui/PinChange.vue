<script setup lang="ts">
/** A new PIN, confirmed by the current one or by the device's own check when the PIN is forgotten. */
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { useLockSettingsWords } from './lock-settings-words';
import { Button } from '@magermoney/ui';
import CheckProgress from '@/shared/privacy/CheckProgress.vue';
import { deviceWay } from '@/shared/privacy/device-way';
import PinField, { PIN_LENGTH } from '@/shared/privacy/PinField.vue';
import PinPause from '@/shared/privacy/PinPause.vue';
import type { PinPause as Pause } from '@/shared/privacy/use-pin-pause';
import type { DeviceLock, Passkeys } from '../application/device-lock';
import { useLockForm } from '../application/use-lock-form';

const props = defineProps<{
  lock: DeviceLock;
  /** Set when a passkey is on this device and can be asked for. */
  passkeys: Passkeys | null;
  pause: Pause;
}>();
const emit = defineEmits<{ done: [] }>();
const { t } = useLockSettingsWords();
const way = deviceWay();
const { busy, slow, wrong, problem, submit, stop, forget } = useLockForm(props.pause);

const chosen = ref<'pin' | 'device'>('pin');
const by = computed(() => (props.passkeys ? chosen.value : 'pin'));
const current = ref('');
const pin = ref('');
const repeat = ref('');
const tried = ref(false);
const fields = {
  current: useTemplateRef<InstanceType<typeof PinField>>('currentField'),
  pin: useTemplateRef<InstanceType<typeof PinField>>('pinField'),
  repeat: useTemplateRef<InstanceType<typeof PinField>>('repeatField'),
};
/** The pause is for the PIN. The device's check goes on through it. */
const paused = computed(() => by.value === 'pin' && props.pause.on.value);
const errors = computed(() => {
  const short = (typed: string) =>
    tried.value && typed.length < PIN_LENGTH ? t('lockSettings.short') : undefined;
  return {
    current:
      by.value === 'pin'
        ? (short(current.value) ?? (wrong.value ? t('lock.wrong') : undefined))
        : undefined,
    pin: short(pin.value),
    repeat:
      tried.value && pin.value.length === PIN_LENGTH && repeat.value !== pin.value
        ? t('lockSettings.mismatch')
        : undefined,
  };
});

async function change() {
  if (busy.value || paused.value) return;
  tried.value = true;
  forget();
  const bad = (['current', 'pin', 'repeat'] as const).find((name) => errors.value[name]);
  if (bad) return fields[bad].value?.focus();
  // Straight from the press: the device's question waits for nothing.
  const answer = await submit(() =>
    by.value === 'device'
      ? props.passkeys!.changePin(pin.value, repeat.value)
      : props.lock.change(current.value, pin.value, repeat.value),
  );
  if (!answer) return;
  tried.value = false;
  current.value = '';
  if (answer.isOk()) {
    pin.value = repeat.value = '';
    emit('done');
  } else if (wrong.value) fields.current.value?.focus();
}

/** The button goes with the wait it ended. The PIN that opens the screen is asked for again. */
function cancel() {
  stop();
  tried.value = false;
  current.value = '';
  fields[by.value === 'pin' ? 'current' : 'pin'].value?.focus();
}

function confirmBy(next: 'pin' | 'device') {
  chosen.value = next;
  current.value = '';
  tried.value = false;
  forget();
  void nextTick(() => fields[next === 'pin' ? 'current' : 'pin'].value?.focus());
}
</script>

<template>
  <form class="flex max-w-sm flex-col gap-5" novalidate @submit.prevent="change">
    <div class="space-y-2">
      <template v-if="by === 'pin'">
        <PinField
          ref="currentField"
          v-model="current"
          :label="t('lockSettings.currentPin')"
          :hint="t('lockSettings.next')"
          :error="errors.current"
          :held="busy || paused"
          @update:model-value="(typed: string) => typed && forget()"
          @complete="fields.pin.value?.focus()"
        />
        <PinPause :pause="pause" />
      </template>
      <p v-else class="text-sm leading-relaxed">
        {{ t('lockSettings.deviceWillAsk') }}
      </p>
      <Button
        v-if="passkeys"
        type="button"
        variant="link"
        class="h-auto min-h-11 px-0 text-start whitespace-normal"
        :disabled="busy"
        data-testid="change-by"
        @click="confirmBy(by === 'pin' ? 'device' : 'pin')"
      >
        {{ by === 'pin' ? t(`lockSettings.changeByDevice.${way}`) : t('lockSettings.changeByPin') }}
      </Button>
    </div>
    <PinField
      ref="pinField"
      v-model="pin"
      :label="t('lockSettings.newPin')"
      :hint="t('lockSettings.next')"
      :error="errors.pin"
      :held="busy"
      @complete="fields.repeat.value?.focus()"
    />
    <PinField
      ref="repeatField"
      v-model="repeat"
      :label="t('lockSettings.repeatPin')"
      :hint="t('lockSettings.sixDigits')"
      :error="errors.repeat"
      :held="busy"
    />
    <p v-if="problem" role="alert" class="text-sm leading-relaxed text-destructive">
      {{ t(`lockSettings.problem.${problem}`) }}
    </p>
    <CheckProgress v-if="busy" :slow="slow" @cancel="cancel" />
    <div class="space-y-2">
      <p id="pin-change-note" class="text-sm leading-relaxed text-pretty text-muted-foreground">
        {{ t('lockSettings.changeNote') }}
      </p>
      <Button
        type="submit"
        class="h-auto min-h-11 w-full whitespace-normal"
        aria-describedby="pin-change-note"
        :disabled="paused"
        :pending="busy"
        inside
        data-testid="lock-change"
      >
        {{ t('lockSettings.change') }}
      </Button>
    </div>
  </form>
</template>
