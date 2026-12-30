<script setup lang="ts">
/**
 * Turning the PIN on: what it does and does not do, said before anything is
 * typed, and the PIN twice. Settings show it, and the first-run setup may
 * (TASK-122). Mount it inside the account's app: the moment the PIN is on the
 * screen closes and asks for it, and whatever stood here waits behind the lock.
 */
import { computed, ref, useTemplateRef } from 'vue';
import { useLockSettingsWords } from './lock-settings-words';
import { ChevronDown } from '@lucide/vue';
import { Button } from '@magermoney/ui';
import { usePrivacy } from '@/shared/privacy';
import CheckProgress from '@/shared/privacy/CheckProgress.vue';
import PinField, { PIN_LENGTH } from '@/shared/privacy/PinField.vue';
import { createDeviceLock } from '../application/device-lock';
import { useLockForm } from '../application/use-lock-form';

/** The PIN is on. The screen has closed by then or is about to. */
const emit = defineEmits<{ done: [] }>();
const { t } = useLockSettingsWords();
const privacy = usePrivacy();
const lock = createDeviceLock(privacy);
const supported = lock.supported();
const { busy, slow, problem, submit, stop } = useLockForm();

const pin = ref('');
const repeat = ref('');
const tried = ref(false);
const first = useTemplateRef<InstanceType<typeof PinField>>('first');
const second = useTemplateRef<InstanceType<typeof PinField>>('second');

const short = computed(() => tried.value && pin.value.length < PIN_LENGTH);
const differs = computed(() => tried.value && !short.value && repeat.value !== pin.value);

async function enable() {
  if (busy.value) return;
  tried.value = true;
  if (short.value) return first.value?.focus();
  if (differs.value) return second.value?.focus();
  if (!(await submit(() => lock.enroll(pin.value, repeat.value)))?.isOk()) return;
  tried.value = false;
  pin.value = repeat.value = '';
  emit('done');
}
/** The button goes with the wait it ended, and the focus must not go with it. */
function cancel() {
  stop();
  first.value?.focus();
}
</script>

<template>
  <div class="flex flex-col gap-6" data-testid="pin-setup">
    <div class="text-sm leading-relaxed text-pretty">
      <p>{{ t('lockSettings.about.lead') }}</p>
      <p>{{ t('lockSettings.about.noCipher') }}</p>
      <p>{{ t('lockSettings.about.forgot') }}</p>
      <details class="group mt-1 text-muted-foreground" data-testid="pin-more">
        <summary
          class="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-lg font-medium text-foreground outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
        >
          {{ t('lockSettings.about.more') }}
          <ChevronDown
            aria-hidden="true"
            class="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-180"
          />
        </summary>
        <ul class="space-y-2 pb-2">
          <li>{{ t('lockSettings.about.when') }}</li>
          <li>{{ t('lockSettings.about.reach') }}</li>
          <li>{{ t('lockSettings.about.anyone') }}</li>
          <li>{{ t('lockSettings.about.separate') }}</li>
        </ul>
      </details>
    </div>

    <p v-if="!supported" role="alert" data-testid="pin-setup-unsupported">
      {{ t('lockSettings.problem.noCrypto') }}
    </p>
    <form v-else class="flex max-w-sm flex-col gap-5" novalidate @submit.prevent="enable">
      <PinField
        ref="first"
        v-model="pin"
        :label="t('lockSettings.newPin')"
        :hint="t('lockSettings.next')"
        :error="short ? t('lockSettings.short') : undefined"
        :held="busy"
        @complete="second?.focus()"
      />
      <PinField
        ref="second"
        v-model="repeat"
        :label="t('lockSettings.repeatPin')"
        :hint="t('lockSettings.sixDigits')"
        :error="differs ? t('lockSettings.mismatch') : undefined"
        :held="busy"
      />
      <p v-if="problem" role="alert" class="text-sm leading-relaxed text-destructive">
        {{ t(`lockSettings.problem.${problem}`) }}
      </p>
      <CheckProgress v-if="busy" :slow="slow" @cancel="cancel" />
      <div class="space-y-2">
        <p id="pin-enable-note" class="text-sm leading-relaxed text-muted-foreground">
          {{ t('lockSettings.enableNote') }}
        </p>
        <Button
          type="submit"
          class="h-auto min-h-11 w-full whitespace-normal"
          aria-describedby="pin-enable-note"
          :pending="busy"
          inside
          data-testid="lock-enable"
        >
          {{ t('lockSettings.enable') }}
        </Button>
      </div>
    </form>
  </div>
</template>
