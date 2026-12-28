<script setup lang="ts">
/**
 * The Assets segment: money that has already become a thing.
 *
 * The total is the one converted figure on the screen, so it carries the
 * footnote saying at which day's rates — and it counts only the assets marked
 * for the capital, which is the same number the Home screen adds to the
 * accounts.
 */
import { computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { RouterLink } from 'vue-router';
import { Motion } from 'motion-v';
import { assetsTotal } from '@magermoney/domain';
import {
  AmountLockup,
  Button,
  RowGroup,
  Skeleton,
  listStagger,
  type AmountLocale,
} from '@magermoney/ui';
import { useCurrencyRegistry } from '@/modules/currencies';
import { RateNote, conversionRates, useDisplayCurrency, useRates } from '@/modules/rates';
import { ASSETS_KEY, useAssets } from '../application/use-assets';
import AssetRow from './AssetRow.vue';

/** Nothing here yet: the way to add stands in the middle, and the bar's own has to go (P-5). */
const emit = defineEmits<{ empty: [empty: boolean] }>();

const { t, locale } = useI18n();
const { assets } = useAssets();
const { state, retry, retrying, refreshFailed } = useReadRegion({ keys: () => [ASSETS_KEY] });
const rates = useRates();
const registry = useCurrencyRegistry();
const { current } = useDisplayCurrency();

const amountLocale = computed(() => locale.value as AmountLocale);

const listed = computed(() => assets.value.filter((a) => !a.archived));
const oldest = computed(
  () =>
    conversionRates(
      rates.rows.value,
      listed.value.flatMap((a) => (a.countsInTotal && a.value ? [a.value.currency.code] : [])),
      current.value,
    )[0],
);
const isEmpty = computed(() => state.value === 'ready' && listed.value.length === 0);
watch(isEmpty, (empty) => emit('empty', empty), { immediate: true });

const total = computed(() => {
  const table = rates.table.value;
  const display = registry.value.get(current.value);
  if (!table || display.isErr()) return undefined;
  return assetsTotal(listed.value, table, display.value);
});
</script>

<template>
  <section class="flex flex-col gap-4" data-testid="assets-segment">
    <h2 class="sr-only">
      {{ t('assets.title') }}
    </h2>

    <div v-if="hasReadProblem(state)" data-testid="assets-error">
      <ReadProblem
        :state="state"
        :title="t('assets.error.title')"
        :pending="retrying"
        @retry="retry"
      />
    </div>

    <div v-else-if="state === 'loading'" class="flex flex-col gap-3">
      <Skeleton class="h-24 w-full rounded-xl" />
      <Skeleton class="h-24 w-full rounded-xl" />
    </div>

    <div
      v-else-if="isEmpty"
      class="bg-surface shadow-card mt-4 flex flex-col items-start gap-2 rounded-xl p-5"
      data-testid="assets-empty"
    >
      <p class="text-base font-semibold">
        {{ t('assets.empty.title') }}
      </p>
      <p class="text-muted-foreground max-w-prose text-sm">
        {{ t('assets.empty.body') }}
      </p>
      <Button as-child class="mt-2 min-h-11 rounded-xl px-4">
        <RouterLink :to="{ name: 'asset-new' }" data-testid="assets-add">
          {{ t('assets.add') }}
        </RouterLink>
      </Button>
    </div>

    <template v-else>
      <RowGroup :aria-label="t('assets.title')">
        <Motion
          v-for="(a, i) in listed"
          :key="a.id"
          as="li"
          v-bind="listStagger(i)"
          class="min-w-0"
        >
          <RouterLink
            :to="{ name: 'asset', params: { id: a.id } }"
            class="block outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <AssetRow :asset="a" />
          </RouterLink>
        </Motion>
      </RowGroup>

      <div v-if="total" class="flex flex-col gap-1">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-2">
          <span class="text-sm font-medium">{{ t('assets.total') }}</span>
          <AmountLockup
            data-testid="assets-total"
            wrap
            :amount="total.total.toString()"
            :code="total.total.currency.code"
            :scale="total.total.currency.scale"
            :locale="amountLocale"
            class="ms-auto text-base"
          />
        </div>
        <RateNote
          v-if="oldest"
          :date="oldest.date"
          :codes="[oldest.base]"
          data-testid="assets-rate-note"
        />
        <p v-if="refreshFailed" role="status" class="text-muted-foreground px-2 text-xs">
          {{ t('readState.refreshFailed') }}
        </p>
        <p
          v-if="total.unconvertible.length > 0"
          class="text-muted-foreground px-2 text-xs"
          data-testid="assets-unconvertible"
        >
          {{
            t('assets.unconvertible', { names: total.unconvertible.map((a) => a.name).join(', ') })
          }}
        </p>
      </div>
    </template>
  </section>
</template>
