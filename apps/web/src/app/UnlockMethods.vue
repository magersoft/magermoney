<script setup lang="ts">
/**
 * The ways to open the closed screen, for `LockScreen` (ADR 0024): the device's
 * own check first and large, the PIN beside it, and "Forgot PIN" under both.
 *
 * The device's check is never asked for by the screen itself. WebAuthn wants a
 * press, and Safari refuses a question that came without one.
 */
import { computed, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { FingerprintPattern, ScanFace } from '@lucide/vue';
import { Button } from '@magermoney/ui';
import type { PasskeyResult, PinResult } from '@/modules/device-lock';
import { usePinReset } from '@/modules/auth';
import { usePrivacy } from '@/shared/privacy';
import { deviceWay } from '@/shared/privacy/device-way';
import PinField, { PIN_LENGTH } from '@/shared/privacy/PinField.vue';
import { useLockGate } from './lock-gate';
import PinResetDialog from './PinResetDialog.vue';
import PinResetState from './PinResetState.vue';
import { usePinPause } from './use-pin-pause';

const { t } = useI18n();
const gate = useLockGate();
const privacy = usePrivacy();
const reset = usePinReset();
const way = deviceWay();

const pin = ref('');
const field = useTemplateRef<InstanceType<typeof PinField>>('field');
const passkeyButton = useTemplateRef<HTMLElement>('passkeyButton');
const asking = ref(false);

/** What the last check came to: a key of the message, and where it stands. */
const pinProblem = ref<'wrong' | null>(null);
const problem = ref<
  'storage' | 'unfinished' | 'keyGone' | 'keyUnsupported' | 'keyNotLoaded' | 'keyRejected' | null
>(null);
const method = ref<'pin' | 'passkey'>('pin');
const checkingPin = computed(() => gate.busy.value && method.value === 'pin');
const pause = usePinPause(gate);

function forget() {
  pinProblem.value = null;
  problem.value = null;
}
watch(gate.failed, forget);
// A new digit begins a new try: the old answer is not about it.
watch(pin, (typed) => void (typed && forget()), { flush: 'sync' });
// However a check ended, called off included, its digits are spent.
watch(gate.busy, (busy) => void (!busy && (pin.value = '')), { flush: 'sync' });

/** Without this there is no PIN to check, whatever is typed. */
const crypto = computed(() => gate.lock.value?.supported() ?? true);

async function openByPin() {
  const lock = gate.lock.value;
  // Typed before the module came: it goes in as soon as it does.
  if (!lock || pin.value.length < PIN_LENGTH || checkingPin.value || pause.on.value) return;
  method.value = 'pin';
  const digits = pin.value;
  const answer = await gate.attempt<PinResult>(() => lock.unlock(digits));
  // Damage comes first: the screen itself says what to do about it.
  if (!answer || gate.failed.value || answer.isOk()) return;
  const { error } = answer;
  if (typeof error === 'object') pause.begin(error.retryAfterMs);
  else if (error === 'wrong') pinProblem.value = 'wrong';
  else if (error === 'unavailable') problem.value = 'storage';
}
watch(gate.lock, openByPin);

type Passkeys = Awaited<ReturnType<NonNullable<typeof gate.lock.value>['passkeys']>>;
/** Fetched ahead: between the press and the question there is no time to wait for a file. */
const passkeys = shallowRef<Passkeys | null>(null);
const offered = ref(true);
async function loadPasskeys() {
  const loaded = await gate.lock.value!.passkeys();
  passkeys.value = loaded;
  offered.value = await loaded.supported();
  return loaded;
}
watch(
  [gate.lock, privacy.hasPasskey],
  ([lock, has]) => {
    if (lock && has && !passkeys.value) loadPasskeys().catch(() => undefined);
  },
  { immediate: true },
);
const hasPasskey = computed(() => privacy.hasPasskey.value && offered.value);

const PROBLEMS = {
  cancelled: 'unfinished',
  'provider-unavailable': 'unfinished',
  missing: 'keyGone',
  unsupported: 'keyUnsupported',
  rejected: 'keyRejected',
  unavailable: 'storage',
} as const;

async function openByPasskey() {
  if (!gate.lock.value) return;
  forget();
  pin.value = '';
  method.value = 'passkey';
  const loaded = passkeys.value;
  const answer = await gate.attempt<PasskeyResult | 'not-loaded'>(() =>
    loaded
      ? loaded.unlock()
      : loadPasskeys().then(
          (keys) => keys.unlock(),
          () => 'not-loaded' as const,
        ),
  );
  if (!answer || gate.failed.value) return;
  if (answer === 'not-loaded') problem.value = 'keyNotLoaded';
  else if (answer.isErr() && typeof answer.error === 'string' && answer.error in PROBLEMS)
    problem.value = PROBLEMS[answer.error as keyof typeof PROBLEMS];
}

onMounted(() => {
  // With a mouse there is a keyboard at hand. On a phone the cursor would only pretend: its
  // keyboard comes with a tap.
  if (!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;
  if (hasPasskey.value) passkeyButton.value?.focus({ preventScroll: true });
  else field.value?.focus();
});
</script>

<template>
  <PinResetState @again="asking = true" />

  <div v-if="gate.failed.value" class="space-y-3">
    <p>{{ t('lock.recoverHint') }}</p>
    <Button
      type="button"
      variant="outline"
      class="min-h-11 h-auto w-full whitespace-normal"
      data-testid="lock-forgot"
      aria-haspopup="dialog"
      @click="asking = true"
    >
      {{ t('lock.recover') }}
    </Button>
  </div>

  <div v-else-if="reset.state.value !== 'working'" class="flex flex-col gap-6">
    <div v-if="hasPasskey || problem" class="space-y-3">
      <Button v-if="hasPasskey" as-child>
        <button
          ref="passkeyButton"
          type="button"
          class="h-auto min-h-16 w-full gap-3 px-4 py-3 text-base whitespace-normal"
          data-testid="lock-passkey"
          :disabled="gate.busy.value && method === 'passkey'"
          @click="openByPasskey"
        >
          <component
            :is="way === 'face' || way === 'hello' ? ScanFace : FingerprintPattern"
            class="size-7"
            aria-hidden="true"
          />
          {{ t(`lock.openBy.${way}`) }}
        </button>
      </Button>
      <p v-if="problem" role="alert" class="text-sm leading-relaxed">
        {{ t(`lock.${problem}`) }}
      </p>
    </div>

    <div class="space-y-2">
      <p v-if="privacy.hasPasskey.value && !offered" class="mb-4 text-sm text-muted-foreground">
        {{ t('lock.keyUnsupported') }}
      </p>
      <p v-if="!crypto">
        {{ t('lock.noCrypto') }}
      </p>
      <template v-else>
        <PinField
          ref="field"
          v-model="pin"
          :label="t(hasPasskey ? 'lock.orEnterPin' : 'lock.enterPin')"
          :hint="t('lock.pinHint')"
          :error="pinProblem ? t('lock.wrong') : undefined"
          :held="checkingPin || pause.on.value"
          @complete="openByPin"
        />
        <!-- Heard once. The figures below change every second, and a reader would never stop. -->
        <p v-if="pause.on.value" role="alert" class="sr-only">
          {{ t('lock.pausedFor', { n: pause.from.value }, pause.from.value) }}
        </p>
        <p v-if="pause.on.value" aria-hidden="true" class="text-sm leading-relaxed tabular-nums">
          {{ t('lock.paused', { time: pause.time.value }) }}
        </p>
        <p v-if="pause.on.value" class="text-sm leading-relaxed text-muted-foreground">
          {{ t(hasPasskey ? 'lock.pausedOther' : 'lock.pausedForgot') }}
        </p>
        <p v-if="pause.over.value" role="status" class="text-sm">
          {{ t('lock.pauseOver') }}
        </p>
      </template>
      <Button
        type="button"
        variant="link"
        class="min-h-11 px-0"
        data-testid="lock-forgot"
        aria-haspopup="dialog"
        @click="asking = true"
      >
        {{ t('lock.forgot') }}
      </Button>
    </div>
  </div>

  <PinResetDialog v-model:open="asking" />
</template>
