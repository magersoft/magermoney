<script setup lang="ts">
/**
 * The ways to open the closed screen, for `LockScreen` (ADR 0024): the device's
 * own check first and large, the PIN beside it, and "Forgot PIN" under both.
 *
 * The device's check is never asked for by the screen itself. WebAuthn wants a
 * press, and Safari refuses a question that came without one.
 */
import { computed, nextTick, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { err } from 'neverthrow';
import { FingerprintPattern, ScanFace } from '@lucide/vue';
import { Button } from '@magermoney/ui';
import type { PasskeyResult, PinResult } from '@/modules/device-lock';
import { usePinReset } from '@/modules/auth';
import { usePrivacy } from '@/shared/privacy';
import { deviceWay } from '@/shared/privacy/device-way';
import PinField, { PIN_LENGTH } from '@/shared/privacy/PinField.vue';
import PinPause from '@/shared/privacy/PinPause.vue';
import { usePinPause } from '@/shared/privacy/use-pin-pause';
import { useLockGate } from './lock-gate';
import PinResetDialog from './PinResetDialog.vue';
import PinResetState from './PinResetState.vue';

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
  | 'storage'
  | 'unfinished'
  | 'pinUnfinished'
  | 'keyGone'
  | 'keyUnsupported'
  | 'keyNotLoaded'
  | 'keyReady'
  | 'keyRejected'
  | null
>(null);
const method = ref<'pin' | 'passkey'>('pin');
const checkingPin = computed(() => gate.busy.value && method.value === 'pin');
const pause = usePinPause(gate.lock, gate.failed);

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
  if (pin.value.length < PIN_LENGTH || checkingPin.value || pause.on.value) return;
  method.value = 'pin';
  // Typed before the module came, the PIN waits for it as a part of the check: the person
  // sees that it is on, that it is slow, and can call it off. It stays in the field alone,
  // so that whatever ends the wait erases it; and the check itself is held for the same.
  const answer = await gate.attempt<PinResult | undefined>(async (hold) => {
    const lock = await hold(gate.ready());
    // `null`: without the module it is the screen itself that says so.
    if (lock === null) return;
    return (lock && (await hold(lock.unlock(pin.value)))) ?? err('stale');
  });
  // Damage comes first: the screen itself says what to do about it.
  if (!answer || gate.failed.value || answer.isOk()) return;
  const { error } = answer;
  if (typeof error === 'object') pause.begin(error.retryAfterMs);
  else if (error === 'wrong') pinProblem.value = 'wrong';
  else if (error === 'stale') problem.value = hasPasskey.value ? 'unfinished' : 'pinUnfinished';
  else if (error === 'unavailable') problem.value = 'storage';
}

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
  // The lock has shut again, or changed, under a check nobody called off.
  stale: 'unfinished',
  cancelled: 'unfinished',
  'provider-unavailable': 'unfinished',
  missing: 'keyGone',
  unsupported: 'keyUnsupported',
  rejected: 'keyRejected',
  unavailable: 'storage',
} as const;

async function openByPasskey() {
  forget();
  pin.value = '';
  method.value = 'passkey';
  const answer = await gate.attempt<PasskeyResult | 'keyNotLoaded' | 'keyReady' | undefined>(
    async (hold) => {
      const question = async (keys: Passkeys) => (await hold(keys.unlock())) ?? err('stale');
      // Nothing is awaited before this one: Safari gives the question to a press only.
      if (passkeys.value) return question(passkeys.value);
      const keys = await hold(
        gate.ready().then((lock) => lock && loadPasskeys().catch(() => 'keyNotLoaded' as const)),
      );
      // Without the module it is the screen itself that says so.
      if (keys === null || keys === 'keyNotLoaded') return keys ?? undefined;
      if (!keys) return err('stale');
      // The press is remembered for as long as the browser counts it, and then asked for again.
      return navigator.userActivation?.isActive === false ? 'keyReady' : question(keys);
    },
  );
  if (!answer || gate.failed.value) return;
  if (typeof answer === 'string') problem.value = answer;
  else if (answer.isErr() && typeof answer.error === 'string' && answer.error in PROBLEMS)
    problem.value = PROBLEMS[answer.error as keyof typeof PROBLEMS];
  if (!problem.value) return;
  // The button was off for the check and let the focus go. It is the one to press again.
  await nextTick();
  if (document.activeElement === document.body) passkeyButton.value?.focus({ preventScroll: true });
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
      <Button
        v-if="hasPasskey"
        as-child
        class="h-auto min-h-16 w-full gap-3 px-4 py-3 text-base whitespace-normal"
      >
        <button
          ref="passkeyButton"
          type="button"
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
        <PinPause :pause="pause">
          {{ t(hasPasskey ? 'lock.pausedOther' : 'lock.pausedForgot') }}
        </PinPause>
      </template>
      <Button
        type="button"
        variant="link"
        class="h-auto min-h-11 px-0 whitespace-normal"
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
