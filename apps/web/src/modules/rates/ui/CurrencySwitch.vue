<script setup lang="ts">
/**
 * Which currency the app shows amounts in. A segmented control rather than a
 * select: there are two to four options, they are the point of the app, and one
 * tap is the whole interaction.
 *
 * The indicator is a single element that moves between segments, so the change
 * reads as the same thing relocating rather than two things blinking.
 *
 * The segment is 36px under a mouse, where the header would otherwise grow for
 * no one, and 44px under a finger. `pointer-coarse:` rather than the design
 * system's base-layer rule for touch targets: a `min-h-*` utility sits in the
 * `utilities` layer and would win against `base` on the same property.
 *
 * It holds currencies and nothing else. The way to the rates is the line that
 * says which day's rates a total was summed at.
 *
 * Two currencies is the common case and both codes fit on a 375px phone. Three
 * or four do not, so below `sm:` the codes drop to the screen reader and each
 * currency's own mark identifies its segment — except the selected one, which
 * keeps its code at every width. Three flags in a row say which currencies
 * there are and nothing about which one is on; the word is what answers that,
 * and answering it is the whole job of the control.
 */
import { useI18n } from 'vue-i18n';
import { CurrencyIcon, slideFrom } from '@magermoney/ui';
import { computed, useTemplateRef, watch } from 'vue';
import { useCurrencies } from '@/modules/currencies';
import { useDisplayCurrency } from '../application/use-display-currency';

const { t } = useI18n();
const currencies = useCurrencies();
const { current, options, set } = useDisplayCurrency();

const kindOf = computed(
  () => (code: string) => currencies.value.find((c) => c.code === code)?.kind ?? ('fiat' as const),
);

/* Where the plate is seen now, in mid-slide too, before the change is drawn. */
const plate = useTemplateRef<HTMLElement[]>('plate');
let from: DOMRect | undefined;
watch(current, () => (from = plate.value?.[0]?.getBoundingClientRect()));
watch(
  current,
  () => {
    const el = plate.value?.[0];
    if (el && from) slideFrom(el, from);
  },
  { flush: 'post' },
);
</script>

<template>
  <div
    v-if="options.length > 1"
    data-testid="currency-switch"
    role="group"
    :aria-label="t('a11y.displayCurrency')"
    class="isolate flex items-center gap-0.5 rounded-lg bg-surface-sunken p-0.5"
  >
    <button
      v-for="code in options"
      :key="code"
      type="button"
      :aria-pressed="code === current"
      :title="t('a11y.showIn', { code })"
      data-slot="button"
      class="relative flex min-h-9 items-center justify-center gap-1.5 pointer-coarse:min-h-11 pointer-coarse:min-w-[44px] rounded-lg px-2 py-1 text-xs outline-offset-2 transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-ring"
      :class="code === current ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'"
      @click="set(code)"
    >
      <span
        v-if="code === current"
        ref="plate"
        data-slot="currency-plate"
        class="absolute inset-0 -z-10 origin-left rounded-lg bg-surface-raised shadow-card ring-1 ring-card-edge"
      />
      <!-- The code beside it is the name; the mark would say it twice. -->
      <span aria-hidden="true" class="contents">
        <CurrencyIcon :code="code" :kind="kindOf(code)" :size="16" />
      </span>
      <span
        class="font-mono uppercase tracking-[0.08em]"
        :class="[
          { 'max-sm:sr-only': options.length > 2 && code !== current },
          code === current ? 'font-semibold' : undefined,
        ]"
        >{{ code }}</span
      >
    </button>
  </div>
</template>
