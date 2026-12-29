<script setup lang="ts">
/**
 * What is in the record now, over what the person has for it: one under the
 * other, so that two amounts are compared digit by digit, and a long name has
 * the whole line on a small phone. Over a deletion the second one is what the record
 * was when the person deleted it.
 */
import { computed } from 'vue';
import type { DateLocale } from '@/shared/dates/format';
import { useCountryWords } from '@/shared/countries/words';
import AmountText from '@/shared/money/AmountText.vue';
import { changedRows, type Changed, type Say } from './changed-fields';

const props = defineProps<{ changed: Changed; say?: Say | undefined; deletion?: boolean }>();
/* The country of an account is one of the things that change. */
const { t, locale } = useCountryWords();
const rows = computed(() =>
  changedRows(props.changed, {
    t,
    locale: locale.value as DateLocale,
    say: props.say,
    deletion: props.deletion,
  }),
);
const SIDES = ['now', 'mine'] as const;
</script>

<template>
  <div class="text-ink flex flex-col gap-3 text-left text-sm" data-testid="changed-rows">
    <div v-for="row in rows" :key="row.label">
      <p class="font-medium">
        {{ row.label }}
      </p>
      <dl class="mt-0.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
        <template v-for="side in SIDES" :key="side">
          <dt class="text-muted-foreground">
            {{ t(`form.changed.${side === 'mine' && props.deletion ? 'was' : side}`) }}
          </dt>
          <dd class="tabular min-w-0 text-right break-words" :data-testid="`changed-${side}`">
            <AmountText
              v-if="row[side].code"
              :text="row[side].text"
              :code="row[side].code"
              :flow="row[side].flow"
            />
            <template v-else>
              {{ row[side].text }}
            </template>
          </dd>
        </template>
      </dl>
    </div>
  </div>
</template>
