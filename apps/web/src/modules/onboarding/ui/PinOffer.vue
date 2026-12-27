<script setup lang="ts">
/**
 * A PIN, offered once somebody has something to put behind it, and nothing that
 * stands in the way: the button that ends the run stays where it is. The fields
 * and their words are the lock's own (`PinSetup`), fetched when they are asked
 * for. Turning it on closes the screen, and this step is here when it opens.
 *
 * Nothing is offered to who has a PIN, nor while the device does not say.
 */
import { computed, nextTick, onActivated, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { Check } from '@lucide/vue';
import { Button } from '@magermoney/ui';
import { routeComponent } from '@/shared/layout/route-fallback';
import { usePrivacy } from '@/shared/privacy';
import { useLockStatus } from '@/shared/privacy/use-lock-status';

/* Never statically: the lock's cryptography would come with the first screen. */
const PinSetup = routeComponent(() => import('@/modules/device-lock').then((m) => m.PinSetup));

/** Whether the fields are open: their button is then the main one. */
const open = defineModel<boolean>('open', { required: true });
const { t } = useI18n();
const { known, status } = useLockStatus(usePrivacy());
const enabled = ref(false);

/* What is wrong with the device is said by the fields themselves, so they stay once open. */
const offered = computed(() => (open.value ? known.value : status.value) === 'off');
const done = computed(() => enabled.value && status.value === 'on');

const title = useTemplateRef<HTMLElement>('title');
const opener = useTemplateRef<InstanceType<typeof Button>>('opener');
const news = useTemplateRef<HTMLElement>('news');
/* The button that was pressed is gone each time. */
async function show(fields: boolean) {
  open.value = fields;
  await nextTick();
  if (fields) title.value?.focus();
  else (opener.value?.$el as HTMLElement | undefined)?.focus();
}
function finish() {
  open.value = false;
  enabled.value = true;
}
onActivated(async () => {
  await nextTick();
  news.value?.focus({ preventScroll: true });
  news.value?.scrollIntoView({ block: 'start' });
});
</script>

<template>
  <!-- The sides are in pixels: with twice the text they would take a quarter of a small phone. -->
  <p
    v-if="done"
    ref="news"
    role="status"
    tabindex="-1"
    class="flex items-start gap-[12px] rounded-xl bg-surface p-[16px] text-sm leading-relaxed shadow-card outline-none"
    data-testid="pin-offer-done"
  >
    <Check class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
    <span class="min-w-0 wrap-anywhere">{{ t('firstRun.pin.done') }}</span>
  </p>
  <section
    v-else-if="offered"
    class="flex flex-col gap-4 rounded-xl bg-surface p-[16px] shadow-card"
    aria-labelledby="pin-offer-title"
    data-testid="pin-offer"
  >
    <div class="flex flex-col gap-1">
      <h2
        id="pin-offer-title"
        ref="title"
        tabindex="-1"
        class="text-base leading-6 font-semibold outline-none"
      >
        {{ t('firstRun.pin.title') }}
      </h2>
      <p v-if="!open" class="text-sm leading-relaxed text-muted-foreground">
        {{ t('firstRun.pin.about') }}
      </p>
    </div>
    <template v-if="open">
      <PinSetup @done="finish" />
      <Button
        type="button"
        variant="ghost"
        class="h-auto min-h-11 w-full whitespace-normal text-accent-foreground hover:text-accent-foreground"
        data-testid="pin-offer-close"
        @click="show(false)"
      >
        {{ t('firstRun.pin.close') }}
      </Button>
    </template>
    <Button
      v-else
      ref="opener"
      type="button"
      variant="outline"
      class="h-auto min-h-11 w-full whitespace-normal"
      data-testid="pin-offer-open"
      @click="show(true)"
    >
      {{ t('firstRun.pin.open') }}
    </Button>
  </section>
</template>
