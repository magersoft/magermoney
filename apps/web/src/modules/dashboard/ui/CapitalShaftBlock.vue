<script setup lang="ts">
/**
 * What the capital is made of (docs/design/direction.md, «Вал»): the picture,
 * and the same thing in words under it. The picture is hidden from a screen
 * reader; the row of currencies is the real control, the picture only takes a
 * finger as well. Reading one currency says how much of it there is, in how many
 * accounts, and what it comes to in the display currency.
 *
 * The line under the row keeps its height, so reading a currency moves nothing.
 */
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { AmountLockup, type AmountLocale } from '@magermoney/ui';
import { ShaftStage } from '@/shared/shaft';
import { ASSETS, type CapitalComposition, type CapitalPart } from '../application/compose-capital';
import { capitalBody, partTint } from './capital-body';

const { composition } = defineProps<{ composition: CapitalComposition }>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);

const picked = ref<string | null>(null);
/* A currency can leave while it is being read: its last account archived on another device. */
const reading = computed(() => composition.parts.find((p) => p.id === picked.value) ?? null);
const toggle = (id: string | null) => (picked.value = id === picked.value ? null : id);

/** A disc taken by its picture may have its name past the edge of the row: bring it in. */
const row = useTemplateRef<HTMLElement>('row');
async function takeDisc(id: string | null) {
  toggle(id);
  await nextTick();
  row.value?.querySelector('[aria-pressed="true"]')?.scrollIntoView({
    block: 'nearest',
    inline: 'nearest',
  });
}

const body = computed(() => capitalBody(composition));
const name = (p: CapitalPart) => (p.id === ASSETS ? t('dashboard.capital.assets') : p.id);
const percent = computed(
  () =>
    new Intl.NumberFormat(locale.value === 'ru' ? 'ru-RU' : 'en-US', {
      style: 'percent',
      maximumFractionDigits: 0,
    }),
);
/** A holding that rounds to nothing is still held, and says so. */
const share = (p: CapitalPart) =>
  p.share.lessThan('0.01')
    ? t('dashboard.capital.under')
    : percent.value.format(p.share.toNumber());
const dot = (p: CapitalPart) => {
  const { l, c, h } = partTint(p.id);
  return { backgroundColor: `oklch(${l} ${c} ${h})` };
};
</script>

<template>
  <section
    v-if="composition.parts.length > 0"
    data-testid="dash-composition"
    class="flex flex-col"
    :aria-label="t('dashboard.capital.parts')"
  >
    <ShaftStage
      :body="body"
      :active="reading?.id ?? null"
      class="-mx-4 h-52 cursor-pointer sm:h-60 md:mx-0 lg:h-80"
      @pick="takeDisc"
    />
    <ul
      ref="row"
      class="-mx-4 flex scroll-px-4 gap-1.5 overflow-x-auto px-4 py-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0"
    >
      <li v-for="p in composition.parts" :key="p.id" class="shrink-0">
        <button
          type="button"
          :aria-pressed="p.id === reading?.id"
          :data-testid="`dash-part-${p.id}`"
          class="flex min-h-11 items-center gap-2 rounded-full px-3 text-sm outline-offset-2 transition-[background-color,transform] duration-fast active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transform-none"
          :class="
            p.id === reading?.id
              ? 'bg-foreground text-background'
              : 'bg-surface shadow-card hover:bg-surface-sunken'
          "
          @click="toggle(p.id)"
        >
          <span aria-hidden="true" class="size-2.5 rounded-full" :style="dot(p)" />
          <span class="font-medium">{{ name(p) }}</span>
          <span
            class="tabular-nums"
            :class="p.id === reading?.id ? 'text-background' : 'text-muted-foreground'"
            >{{ share(p) }}</span
          >
        </button>
      </li>
    </ul>
    <p
      aria-live="polite"
      data-testid="dash-part-detail"
      class="flex min-h-12 flex-wrap items-center gap-x-2 text-sm text-muted-foreground"
    >
      <template v-if="reading">
        <AmountLockup
          v-if="reading.held"
          class="text-base text-ink"
          :amount="reading.held.toString()"
          :code="reading.held.currency.code"
          :scale="reading.held.currency.scale"
          :locale="amountLocale"
        />
        <span v-if="reading.accounts > 0">
          {{ t('dashboard.capital.accounts', { n: reading.accounts }, reading.accounts) }}
        </span>
        <span v-if="reading.held?.currency.code !== reading.value.currency.code">
          <span aria-hidden="true">≈ </span>
          <AmountLockup
            class="text-ink"
            :amount="reading.value.round().toString()"
            :code="reading.value.currency.code"
            :scale="reading.value.currency.scale"
            :locale="amountLocale"
          />
        </span>
      </template>
      <template v-else>
        {{ t('dashboard.capital.hint') }}
      </template>
    </p>
  </section>
</template>
