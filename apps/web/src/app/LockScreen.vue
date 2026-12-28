<script setup lang="ts">
/**
 * What stands in place of the account's app while the device lock is shut
 * (ADR 0024). It says that the screen is closed and how to open it, never whose
 * it is, nor whether anything is behind it.
 *
 * Until the device has said that there is a lock, it draws nothing: a person
 * without one would see it blink at every start.
 *
 * Sheets left open behind it still listen on the document, and would take a tap
 * or Escape here for one outside them and close, with the draft inside. The
 * layer attribute is how reka-ui tells a layer over a sheet from the page.
 *
 * One of them can also open while the lock is shut: Back over a half-filled form,
 * an answer that arrived. A modal hides the rest of the body from a reader, and
 * the rest is this screen. It passes over live regions, so this one says it is
 * one, and `off` keeps it as quiet as it was.
 */
import { computed, inject, nextTick, onScopeDispose, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { LockKeyhole } from '@lucide/vue';
import { Button, ConfigProvider } from '@magermoney/ui';
import { pageReloader } from '@/shared/layout/route-fallback';
import { endOpening, useLate } from '@/shared/layout/start-wait';
import { usePrivacy } from '@/shared/privacy';
import CheckProgress from '@/shared/privacy/CheckProgress.vue';
import { provideLockGate, UNLOCK_METHODS_KEY } from './lock-gate';

const { t } = useI18n();
const privacy = usePrivacy();
const methods = inject(UNLOCK_METHODS_KEY, null);
const { load, loaded, missing, busy, slow, cancel } = provideLockGate(privacy);

const failed = computed(() => privacy.failed.value);
const known = computed(() => privacy.enabled.value || failed.value);
/** Verified already, and being read again: it opens by itself in a moment. */
const shut = computed(() => known.value && privacy.locked.value);
/** The PIN can be typed before its code is here, but the person is told without having to try. */
const late = useLate();
const waiting = computed(() => !loaded.value && !missing.value && late.value);
/** A check that waits for the code says the same in its own line. */
const stuck = computed(() => busy.value && slow.value && !loaded.value && missing.value < 2);
watch(
  () => loaded.value || missing.value > 0 || failed.value,
  (settled) => void (settled && endOpening()),
  { immediate: true },
);
const heading = useTemplateRef<HTMLElement>('heading');
const retrying = ref(false);

watch(
  [shut, failed],
  async ([now], [before]) => {
    if (!now) return;
    if (!before) void load();
    await nextTick();
    // What the person was on is gone from under them: the screen, or the PIN field once the
    // lock cannot be read. A field that took focus itself keeps it.
    if (document.activeElement === document.body) heading.value?.focus({ preventScroll: true });
  },
  { immediate: true },
);

/** Escape is for a dialog opened over this screen; with none there is nothing it may close. */
function holdEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;
  const over = '[data-dismissable-layer]:not([data-slot="lock-screen"])';
  if (!document.querySelector(over)) event.stopPropagation();
}
document.addEventListener('keydown', holdEscape);
onScopeDispose(() => document.removeEventListener('keydown', holdEscape));

/** The button goes away with the wait it ended, and the focus must not go with it. */
function giveUp() {
  cancel();
  heading.value?.focus({ preventScroll: true });
}

async function retry() {
  if (retrying.value) return;
  retrying.value = true;
  try {
    await (failed.value ? privacy.resume() : load());
  } finally {
    retrying.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <!-- Its own dialogs are drawn over it, not into the layer that is off the page. -->
    <ConfigProvider teleport-to="body">
      <!-- An open sheet switches the pointer off for the whole body. -->
      <div
        data-slot="lock-screen"
        data-dismissable-layer
        aria-live="off"
        class="fixed inset-0 z-50 overflow-y-auto bg-background text-foreground pointer-events-auto!"
      >
        <main
          v-if="known"
          class="mx-auto flex min-h-full w-full max-w-sm flex-col gap-6 px-4 pt-[calc(env(safe-area-inset-top)+1.5rem)] pb-[calc(env(safe-area-inset-bottom)+2rem)]"
        >
          <p class="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <LockKeyhole class="size-4" aria-hidden="true" />
            {{ t('app.name') }}
          </p>
          <!-- High enough for a phone's keyboard to leave the PIN in sight. -->
          <div v-if="shut" class="flex flex-col gap-6 pt-[min(12vh,7rem)]">
            <template v-if="failed">
              <div role="alert" class="space-y-3">
                <h1
                  ref="heading"
                  tabindex="-1"
                  class="text-[1.375rem] leading-tight font-semibold outline-none"
                >
                  {{ t('privacyUnavailable.title') }}
                </h1>
                <p>{{ t('privacyUnavailable.status') }}</p>
                <p>{{ t('storageUnavailable.help') }}</p>
              </div>
            </template>
            <h1
              v-else
              ref="heading"
              tabindex="-1"
              class="text-[1.75rem] leading-tight font-semibold tracking-[-0.01em] outline-none"
            >
              {{ t('lock.title') }}
            </h1>
            <div v-if="failed || missing" class="space-y-3">
              <p v-if="missing && !failed" role="alert">
                {{ t(missing > 1 ? 'lock.reloadHelps' : 'lock.unavailable') }}
              </p>
              <div class="flex flex-wrap gap-3">
                <Button
                  type="button"
                  class="h-auto min-h-11 whitespace-normal"
                  data-testid="lock-retry"
                  :disabled="retrying"
                  @click="retry"
                >
                  {{ t('readState.retry') }}
                </Button>
                <!-- A file a deploy took away comes back only with a new page. Never by itself: a draft may wait behind the lock. -->
                <Button
                  v-if="missing > 1 && !failed"
                  type="button"
                  variant="outline"
                  class="h-auto min-h-11 max-w-full whitespace-normal"
                  data-testid="lock-reload"
                  @click="pageReloader.reload()"
                >
                  {{ t('route.reload') }}
                </Button>
              </div>
            </div>
            <component :is="methods" v-if="methods" />
            <CheckProgress v-if="busy" :slow="slow" :loading="!loaded" @cancel="giveUp" />
            <p v-if="waiting && !failed && !stuck" role="status" class="text-sm leading-relaxed">
              {{ t('lock.loading') }}
            </p>
            <!-- A lost answer never comes, and an import asked for again waits for the same one. -->
            <Button
              v-if="stuck || (waiting && !failed)"
              type="button"
              variant="outline"
              class="h-auto min-h-11 max-w-full self-start whitespace-normal"
              data-testid="lock-reload"
              @click="pageReloader.reload()"
            >
              {{ t('route.reload') }}
            </Button>
          </div>
        </main>
      </div>
    </ConfigProvider>
  </Teleport>
</template>
