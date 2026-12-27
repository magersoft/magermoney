<script setup lang="ts">
/**
 * Why a currency did not leave the list, under its row. When records hold it,
 * every place is named with its count and is a way there: «records somewhere»
 * would leave the person looking through the whole app.
 */
import { ChevronRightIcon } from '@lucide/vue';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { CurrencyUsage } from '@magermoney/contracts';
import { mayHaveEnded, placesOf } from '../domain/currency-places';

const { reason, usage } = defineProps<{
  reason: string;
  /** The records that hold it, when that is what the refusal is about. */
  usage?: CurrencyUsage;
}>();

const { t } = useI18n();
const places = computed(() => (usage ? placesOf(usage) : []));
</script>

<template>
  <div role="alert" class="px-3 pb-3 text-sm">
    <p class="text-negative">
      {{ reason }}
    </p>
    <ul v-if="places.length > 0" class="divide-border/60 mt-1 divide-y">
      <li v-for="place in places" :key="place.kind">
        <RouterLink
          :to="place.to"
          class="text-accent-foreground focus-visible:outline-ring flex min-h-11 items-center justify-between gap-3 rounded-lg font-medium outline-offset-[-2px] focus-visible:outline-2"
          :data-testid="`currency-used-${place.kind}`"
        >
          <span class="min-w-0 wrap-anywhere">{{
            t(`currencies.usedIn.${place.kind}`, { n: place.count })
          }}</span>
          <ChevronRightIcon class="size-4 shrink-0" aria-hidden="true" />
        </RouterLink>
      </li>
    </ul>
    <p v-if="mayHaveEnded(places)" class="text-muted-foreground mt-1 text-xs">
      {{ t('currencies.usedIn.ended') }}
    </p>
  </div>
</template>
