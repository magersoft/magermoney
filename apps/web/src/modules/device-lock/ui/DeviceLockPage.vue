<script setup lang="ts">
/**
 * The lock of this device (ADR 0024): turned on here, closed at once in every
 * tab, and changed or taken off after a fresh check. Every change closes the
 * screen, so what came of it is written on the page and is there when the
 * screen opens again.
 */
import { computed, nextTick, onActivated, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { useLockSettingsWords } from './lock-settings-words';
import { Check, LockKeyhole, TriangleAlert } from '@lucide/vue';
import { Button, RowGroup } from '@magermoney/ui';
import { usePageTitle } from '@/shared/layout/page-bar';
import { usePrivacy } from '@/shared/privacy';
import { deviceWay } from '@/shared/privacy/device-way';
import { useLockStatus } from '@/shared/privacy/use-lock-status';
import { usePinPause } from '@/shared/privacy/use-pin-pause';
import { createDeviceLock, type Passkeys } from '../application/device-lock';
import ConfirmPin from './ConfirmPin.vue';
import LockRow from './LockRow.vue';
import PasskeySetup from './PasskeySetup.vue';
import PinChange from './PinChange.vue';
import PinSetup from './PinSetup.vue';

const { t } = useLockSettingsWords();
const privacy = usePrivacy();
const way = deviceWay();
const lock = createDeviceLock(privacy);
const { known } = useLockStatus(privacy);
const pause = usePinPause(shallowRef(lock), privacy.failed);
usePageTitle(() => t('lockSettings.title'));

type Done = 'enabled' | 'changed' | 'keyAdded' | 'keyRemoved' | 'off' | 'notEverywhere';
const done = ref<Done | null>(null);
/** Said only while it agrees with what the device answers. */
const notice = computed(() =>
  done.value && !privacy.failed.value && known.value === (done.value === 'off' ? 'off' : 'on')
    ? done.value
    : null,
);
const noticeText = useTemplateRef<HTMLElement>('noticeText');

type Row = 'device' | 'change' | 'off';
const row = ref<Row | null>(null);
/** Set when the row opens: a key that appears or goes must not swap the form that did it. */
const keyStep = ref<'menu' | 'add' | 'remove'>('menu');
const keyPanel = useTemplateRef<HTMLElement>('keyPanel');
function show(name: Row | null) {
  row.value = name;
  keyStep.value = privacy.hasPasskey.value ? 'menu' : 'add';
  done.value = null;
}
function toKey(step: 'add' | 'remove') {
  keyStep.value = step;
  // The button that was pressed is gone.
  void nextTick(() => keyPanel.value?.querySelector('input')?.focus());
}
function finish(what: Done) {
  show(null);
  done.value = what;
}
/**
 * The form that was in use is gone, and so is the screen the lock has closed.
 * The page gets its old scroll back first, down where the button was; the news is at the top.
 */
const toNotice = () =>
  nextTick(() => {
    noticeText.value?.focus({ preventScroll: true });
    noticeText.value?.scrollIntoView({ block: 'nearest' });
  });
onActivated(toNotice);
watch(notice, (now) => void (now && toNotice()));

/** Its form leaves the page together with the lock, before it could hear the answer. */
async function disable(pin: string) {
  const answer = await lock.disable(pin);
  if (answer.isOk()) finish('off');
  return answer;
}
async function lockNow() {
  show(null);
  // This tab is closed either way. What failed is telling the device, and tabs asleep now.
  if (!(await privacy.lockNow())) done.value = 'notEverywhere';
}

const passkeys = shallowRef<Passkeys | null>(null);
const device = ref<'loading' | 'ready' | 'none' | 'failed'>('loading');
async function loadPasskeys() {
  device.value = 'loading';
  try {
    passkeys.value = await lock.passkeys();
    device.value = (await passkeys.value.supported()) ? 'ready' : 'none';
  } catch {
    device.value = 'failed';
  }
}
void loadPasskeys();

const retrying = ref(false);
async function retry() {
  retrying.value = true;
  await privacy.resume();
  retrying.value = false;
}
</script>

<template>
  <section class="flex flex-col gap-6 pb-8">
    <!-- The bar carries this on a phone; a wide window's bar carries the links. -->
    <h1 class="sr-only text-2xl font-semibold tracking-[-0.01em] md:not-sr-only">
      {{ t('lockSettings.heading') }}
    </h1>

    <p
      v-if="notice"
      ref="noticeText"
      role="status"
      tabindex="-1"
      class="flex scroll-mt-24 scroll-mb-32 items-start gap-3 rounded-xl bg-surface p-4 text-sm leading-relaxed shadow-card outline-none"
      data-testid="lock-notice"
    >
      <component
        :is="notice === 'notEverywhere' ? TriangleAlert : Check"
        class="mt-0.5 size-4 shrink-0"
        aria-hidden="true"
      />
      {{ t(`lockSettings.done.${notice}`) }}
    </p>

    <div
      v-if="privacy.failed.value"
      class="space-y-3 rounded-xl bg-surface p-4 shadow-card"
      data-testid="lock-unread"
    >
      <p role="alert" class="text-sm leading-relaxed">
        {{ t('lockSettings.problem.unread') }}
      </p>
      <Button
        type="button"
        variant="outline"
        class="h-auto min-h-11 whitespace-normal"
        :pending="retrying"
        :pending-label="t('pending.checking')"
        reserve
        @click="retry"
      >
        {{ t('readState.retry') }}
      </Button>
    </div>

    <PinSetup v-if="known === 'off'" @done="finish('enabled')" />

    <template v-else-if="known === 'on'">
      <div class="space-y-2">
        <!-- Steps back while a form below has a button of its own. -->
        <Button
          type="button"
          class="h-auto min-h-11 w-full gap-2 sm:w-auto sm:px-5 whitespace-normal"
          :variant="row ? 'outline' : 'default'"
          aria-describedby="lock-now-note"
          data-testid="lock-now"
          @click="lockNow"
        >
          <LockKeyhole aria-hidden="true" />
          {{ t('lockSettings.lockNow') }}
        </Button>
        <p id="lock-now-note" class="text-sm leading-relaxed text-muted-foreground">
          {{ t('lockSettings.lockNowNote') }}
        </p>
      </div>

      <RowGroup :aria-label="t('lockSettings.heading')">
        <LockRow
          :open="row === 'device'"
          :label="t(`deviceWay.name.${way}`)"
          :value="
            t(privacy.hasPasskey.value ? 'lockSettings.device.on' : 'lockSettings.device.off')
          "
          data-testid="lock-row-device"
          @update:open="(open: boolean) => show(open ? 'device' : null)"
        >
          <div v-if="device === 'failed'" class="space-y-3">
            <p role="alert" class="text-sm leading-relaxed">
              {{ t('lockSettings.device.notLoaded') }}
            </p>
            <Button
              type="button"
              variant="outline"
              class="h-auto min-h-11 whitespace-normal"
              @click="loadPasskeys"
            >
              {{ t('readState.retry') }}
            </Button>
          </div>
          <div v-else-if="passkeys && device !== 'loading'" ref="keyPanel">
            <ConfirmPin
              v-if="keyStep === 'remove'"
              :note="t('lockSettings.device.removeNote')"
              :action="t('lockSettings.device.remove')"
              :pause="pause"
              :run="passkeys.remove"
              @done="finish('keyRemoved')"
            />
            <template v-else>
              <p
                v-if="device === 'none'"
                class="mb-3 max-w-prose text-sm leading-relaxed text-muted-foreground"
              >
                {{ t('lockSettings.device.none') }}
              </p>
              <p
                v-else-if="keyStep === 'menu'"
                class="mb-3 max-w-prose text-sm leading-relaxed text-muted-foreground"
              >
                {{ t('lockSettings.device.replaceNote') }}
              </p>
              <div v-if="keyStep === 'menu'" class="flex flex-wrap gap-3">
                <Button
                  v-if="device === 'ready'"
                  type="button"
                  variant="outline"
                  class="h-auto min-h-11 whitespace-normal"
                  data-testid="key-replace"
                  @click="toKey('add')"
                >
                  {{ t('lockSettings.device.replace') }}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  class="h-auto min-h-11 whitespace-normal"
                  data-testid="key-remove"
                  @click="toKey('remove')"
                >
                  {{ t('lockSettings.device.remove') }}
                </Button>
              </div>
              <template v-else-if="device === 'ready'">
                <p class="mb-3 max-w-prose text-sm leading-relaxed text-muted-foreground">
                  {{ t('lockSettings.device.about') }}
                </p>
                <PasskeySetup :passkeys="passkeys" :pause="pause" @done="finish('keyAdded')" />
              </template>
            </template>
          </div>
        </LockRow>

        <LockRow
          :open="row === 'change'"
          :label="t('lockSettings.change')"
          data-testid="lock-row-change"
          @update:open="(open: boolean) => show(open ? 'change' : null)"
        >
          <PinChange
            :lock="lock"
            :passkeys="privacy.hasPasskey.value && device === 'ready' ? passkeys : null"
            :pause="pause"
            @done="finish('changed')"
          />
        </LockRow>
      </RowGroup>

      <RowGroup :aria-label="t('lockSettings.off')">
        <LockRow
          danger
          :open="row === 'off'"
          :label="t('lockSettings.off')"
          data-testid="lock-row-off"
          @update:open="(open: boolean) => show(open ? 'off' : null)"
        >
          <ConfirmPin
            :note="t('lockSettings.offNote')"
            :action="t('lockSettings.off')"
            :pause="pause"
            :run="disable"
          />
        </LockRow>
      </RowGroup>

      <div class="max-w-prose space-y-2 text-sm leading-relaxed text-pretty text-muted-foreground">
        <p>{{ t('lockSettings.about.when') }}</p>
        <p>{{ t('lockSettings.about.limits') }}</p>
        <p>{{ t('lockSettings.about.separate') }}</p>
      </div>
    </template>
  </section>
</template>
