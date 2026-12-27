<script setup lang="ts">
/**
 * One month back, one month on: what a finger cannot do on ten years of three
 * px each, and a hand that cannot drag along a picture needs always
 * (docs/design/direction.md, «Как читают месяц»). They stand beside the name of the month they change.
 *
 * At an end the button stays and says it is off: one that vanished or was
 * `disabled` would drop the focus of whoever is pressing it.
 */
import { nextTick, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronLeftIcon, ChevronRightIcon } from '@lucide/vue';
import { amountsHidden } from '@magermoney/ui';

const { at, count, says } = defineProps<{
  /** The month being read among `count` of them; the last one is now. */
  at: number;
  count: number;
  /** What the slider says of it, said aloud after a press: the focus stays on the button. */
  says: string;
}>();
const emit = defineEmits<{ read: [month: number] }>();
const { t } = useI18n();

const said = ref('');
/* It named an amount, and it stays in the page after it was read out. */
watch(amountsHidden, () => (said.value = ''));
async function step(by: -1 | 1) {
  const to = at + by;
  if (to < 0 || to >= count) return;
  emit('read', to);
  await nextTick();
  said.value = says;
}
const BUTTON =
  'grid size-[44px] place-items-center rounded-full text-foreground outline-offset-[-2px] transition-colors duration-fast hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-ring aria-disabled:cursor-default aria-disabled:bg-transparent aria-disabled:text-muted-foreground/50 motion-reduce:transition-none';
</script>

<template>
  <div class="flex shrink-0 items-center" @keydown.esc="emit('read', count - 1)">
    <button
      type="button"
      data-testid="month-prev"
      :class="BUTTON"
      :aria-label="t('relief.prev')"
      :aria-disabled="at === 0"
      @click="step(-1)"
    >
      <ChevronLeftIcon aria-hidden="true" class="size-5" />
    </button>
    <button
      type="button"
      data-testid="month-next"
      :class="BUTTON"
      :aria-label="t('relief.next')"
      :aria-disabled="at === count - 1"
      @click="step(1)"
    >
      <ChevronRightIcon aria-hidden="true" class="size-5" />
    </button>
    <span role="status" class="sr-only" data-testid="month-steps-said">{{ said }}</span>
  </div>
</template>
