<script setup lang="ts">
import { ref } from 'vue';
import { ChevronDownIcon } from '@lucide/vue';
import { AmountLockup, amountsHidden } from '@magermoney/ui';
import type { IncomeYear, IncomeMonth } from '@magermoney/domain';
import { formatDate, formatMonthNameStart, type DateLocale } from '@/shared/dates/format';
import { useHistoryWords } from './history-words';
import { lockup } from './lockup';
defineProps<{ row: IncomeYear; code: string }>();
const { t, locale } = useHistoryWords();
const open = ref(new Set<string>());
function toggle(date: string) {
  if (open.value.has(date)) open.value.delete(date);
  else open.value.add(date);
}
const canOpen = (m: IncomeMonth) => !amountsHidden() && m.entries.length > 0;
</script>
<template>
  <section class="min-w-0">
    <h2 class="mb-2 font-medium">
      {{ t('annual.months', { year: row.year }) }}
    </h2>
    <div class="divide-y divide-line rounded-xl bg-surface px-3 text-sm shadow-card">
      <div v-for="m in row.months" :key="m.date">
        <component
          :is="canOpen(m) ? 'button' : 'div'"
          class="flex min-h-[52px] w-full flex-wrap items-center gap-x-2 py-2 text-start"
          :aria-expanded="canOpen(m) ? open.has(m.date) : undefined"
          @click="canOpen(m) && toggle(m.date)"
        >
          <span class="me-auto">{{ formatMonthNameStart(m.date, locale as DateLocale) }}</span>
          <AmountLockup
            v-if="m.total"
            wrap
            variant="in"
            v-bind="lockup(m.total, locale)"
            class="min-w-0 font-semibold"
          />
          <span v-else class="text-muted-foreground">{{
            m.kind === 'future'
              ? t('annual.future')
              : m.kind === 'unknown'
                ? t('annual.unknown')
                : m.kind === 'sheet'
                  ? t('annual.unavailable', { code })
                  : t('results.income.missing')
          }}</span>
          <ChevronDownIcon
            v-if="canOpen(m)"
            class="size-4 text-muted-foreground"
            :class="open.has(m.date) && 'rotate-180'"
            aria-hidden="true"
          />
        </component>
        <ul v-if="canOpen(m) && open.has(m.date)" class="space-y-2 pb-3 text-muted-foreground">
          <li
            v-for="(entry, i) in m.entries"
            :key="i"
            class="flex flex-wrap items-baseline justify-between gap-x-2"
          >
            <span>{{ formatDate(entry.day, locale as DateLocale) }} · {{ entry.name }}</span>
            <AmountLockup
              v-if="entry.total"
              wrap
              variant="in"
              v-bind="lockup(entry.total, locale)"
              class="min-w-0"
            />
            <span v-else>{{ t('results.income.missing') }}</span>
          </li>
          <li
            v-if="m.replaced !== undefined"
            class="flex flex-wrap items-baseline gap-x-2 border-t border-line pt-2"
          >
            <template v-if="m.replaced">
              {{ t('annual.replaced') }}
              <AmountLockup wrap variant="in" class="min-w-0" v-bind="lockup(m.replaced, locale)" />
            </template>
            <span v-else>{{ t('annual.limited') }}</span>
          </li>
        </ul>
      </div>
    </div>
  </section>
</template>
