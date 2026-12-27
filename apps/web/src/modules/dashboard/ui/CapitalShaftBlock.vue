<script setup lang="ts">
/**
 * Where the headline number came from (docs/design/direction.md, «Вал»). One
 * body, cut two ways:
 *
 * - since the close, which is what the screen opens on: the shaft is as long as
 *   the capital, a collar marks where it ended at the last close, and what
 *   stands past the collar is what was put aside and what the rates did;
 * - by currency: the same money as discs, as thick as each currency's share.
 *
 * The picture is hidden from a screen reader and everything in it is written
 * under it. Before the first close there is only the second cut, and no choice.
 *
 * What is under the picture keeps its height, so changing the cut or reading a
 * currency moves nothing below.
 */
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { AmountLockup, SegmentedControl, type AmountLocale } from '@magermoney/ui';
import { lastDayOf, type Money } from '@magermoney/domain';
import type { SinceClose } from '@/modules/snapshots';
import { formatDayAndMonth, type DateLocale } from '@/shared/dates/format';
import { MARKET, ShaftStage, changeMarks, savedTint, type ShaftTint } from '@/shared/shaft';
import { ASSETS, type CapitalComposition, type CapitalPart } from '../application/compose-capital';
import { capitalBody, changeBody, partTint } from './capital-body';

const { composition, since } = defineProps<{
  composition: CapitalComposition;
  since: SinceClose | null;
}>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);

type Cut = 'change' | 'currency';
const chosen = ref<Cut>('change');
const cut = computed<Cut>(() => (since ? chosen.value : 'currency'));
const cuts = computed(() => [
  { value: 'change', label: t('dashboard.capital.byChange') },
  { value: 'currency', label: t('dashboard.capital.byCurrency') },
]);

const change = computed(() => (since ? changeBody(since) : null));
const marks = computed(() => (change.value ? changeMarks(change.value) : null));
const markDay = computed(() =>
  since
    ? formatDayAndMonth(since.takenOn ?? lastDayOf(since.month), locale.value as DateLocale)
    : '',
);
/** Why the capital moved, in the words the close itself uses. A month from the sheet has one reason, not two. */
const reasons = computed(() => {
  if (!since) return [];
  const saved = since.parts?.saved ?? since.change;
  const list: { id: string; label: string; hint: string; amount: Money; tint: ShaftTint }[] = [
    {
      id: 'saved',
      label: t(since.parts ? 'close.result.saved' : 'close.result.savedWithRates'),
      hint: t(saved.isNegative() ? 'dashboard.capital.spentHint' : 'dashboard.capital.savedHint'),
      amount: saved,
      tint: savedTint(saved.amount.toNumber()),
    },
  ];
  if (since.parts)
    list.push({
      id: 'rates',
      label: t('close.result.revaluation'),
      hint: t('dashboard.capital.ratesHint'),
      amount: since.parts.rates,
      tint: MARKET,
    });
  return list;
});

const picked = ref<string | null>(null);
/* A currency can leave while it is being read: its last account archived on another device. */
const reading = computed(() => composition.parts.find((p) => p.id === picked.value) ?? null);
const toggle = (id: string | null) => (picked.value = id === picked.value ? null : id);

/** A disc taken by its picture may have its name past the edge of the row: bring it in. */
const row = useTemplateRef<HTMLElement>('row');
async function takeDisc(id: string | null) {
  if (cut.value !== 'currency') return;
  toggle(id);
  await nextTick();
  row.value?.querySelector('[aria-pressed="true"]')?.scrollIntoView({
    block: 'nearest',
    inline: 'nearest',
  });
}

const body = computed(() =>
  cut.value === 'change' && change.value ? change.value : capitalBody(composition),
);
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
const dot = ({ l, c, h }: ShaftTint) => ({ backgroundColor: `oklch(${l} ${c} ${h})` });
</script>

<template>
  <section
    v-if="composition.parts.length > 0 || since"
    data-testid="dash-composition"
    class="flex flex-col"
    :aria-label="t('dashboard.capital.parts')"
    :data-cut="cut"
  >
    <ShaftStage
      :body="body"
      :active="cut === 'currency' ? (reading?.id ?? null) : null"
      class="-mx-4 h-48 sm:h-60 md:mx-0 lg:h-80"
      :class="cut === 'currency' && 'cursor-pointer'"
      @pick="takeDisc"
    >
      <template #default="{ x }">
        <!--
          The two captions stand back to back, each on the side away from the
          other, so they never meet however short the way between them is.
        -->
        <div v-if="cut === 'change' && marks" class="pointer-events-none absolute inset-0 text-xs">
          <span
            class="absolute top-0 whitespace-nowrap text-muted-foreground"
            :style="{ left: `${x(marks.mark)}px` }"
            :class="marks.end < marks.mark ? 'pl-1.5' : '-translate-x-full pr-1.5'"
            >{{ markDay }}</span
          >
          <span
            class="absolute top-0 whitespace-nowrap font-medium text-foreground"
            :style="{ left: `${x(marks.end)}px` }"
            :class="marks.end < marks.mark ? '-translate-x-full pr-1.5' : 'pl-1.5'"
            >{{ t('dashboard.capital.now') }}</span
          >
        </div>
      </template>
    </ShaftStage>

    <SegmentedControl
      v-if="since && composition.parts.length > 0"
      class="mt-1 mb-2 sm:w-72 sm:self-start"
      :model-value="cut"
      :options="cuts"
      :aria-label="t('dashboard.capital.view')"
      @update:model-value="chosen = $event as Cut"
    />

    <div v-if="cut === 'change'" class="flex min-h-25 flex-col justify-center gap-1">
      <dl class="flex flex-col sm:flex-row sm:gap-x-14">
        <div
          v-for="r in reasons"
          :key="r.id"
          class="flex min-h-12 items-center gap-3"
          :data-testid="`dash-since-${r.id}`"
        >
          <span
            aria-hidden="true"
            class="h-7 w-2 shrink-0 rounded-xs"
            :class="r.id === 'rates' && 'dash-knurled'"
            :style="dot(r.tint)"
          />
          <dt class="min-w-0 flex-1 leading-tight sm:min-w-40">
            <span class="block text-sm font-medium">{{ r.label }}</span>
            <span class="block text-xs text-muted-foreground">{{ r.hint }}</span>
          </dt>
          <dd>
            <AmountLockup
              class="text-lg"
              variant="change"
              :amount="r.amount.round().toString()"
              :code="r.amount.currency.code"
              :scale="r.amount.currency.scale"
              :locale="amountLocale"
            />
          </dd>
        </div>
      </dl>
      <p v-if="since?.incomplete" class="text-xs text-muted-foreground">
        {{ t('dashboard.capital.sincePartial') }}
      </p>
    </div>

    <ul
      v-if="cut === 'currency'"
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
          <span aria-hidden="true" class="size-2.5 rounded-full" :style="dot(partTint(p.id))" />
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
      v-if="cut === 'currency'"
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

<style scoped>
/* The cut edge the rates' piece carries on the shaft, so the key matches without colour. */
.dash-knurled {
  background-image: repeating-linear-gradient(rgb(0 0 0 / 0.35) 0 1px, transparent 1px 4px);
}
</style>
