<script setup lang="ts">
/**
 * A question answered with records: what is there already, each with the way to
 * change it, and the way to add one. While there is nothing the main button
 * adds; as soon as there is something it goes on, and adding stands above it.
 * The line that says what the answer is for goes with the first answer.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import type { QueryKey } from '@tanstack/vue-query';
import { ChevronRightIcon, PlusIcon } from '@lucide/vue';
import type { Money } from '@magermoney/domain';
import { AmountLockup, Button, RowGroup, Skeleton, type AmountLocale } from '@magermoney/ui';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { pathOf, type Step } from '../domain/steps';
import StepNext from './StepNext.vue';
import StepQuestion from './StepQuestion.vue';

export interface Entry {
  id: string;
  name: string;
  /** What kind it is or where it is kept. */
  about?: string;
  /** Undefined where nobody has written one down. */
  amount?: Money;
}
const { step, entries, queryKey } = defineProps<{
  step: Extract<Step, 'accounts' | 'income' | 'goal' | 'budget'>;
  entries: Entry[];
  /** The list `entries` come from: whether it is there, on its way or not coming. */
  queryKey: QueryKey;
}>();
defineSlots<{
  default?: () => unknown;
  picture?: () => unknown;
  /** What the module draws beside the name, the same as in its own list. */
  mark?: (props: { id: string }) => unknown;
}>();

const { t, locale } = useI18n();
const { state, retry, retrying } = useReadRegion({ keys: () => [queryKey] });
const some = computed(() => entries.length > 0);
const words = (key: string) => t(`firstRun.${step}.${key}`);
</script>

<template>
  <StepQuestion :title="words('title')" :hint="some ? undefined : words('hint')">
    <ReadProblem
      v-if="hasReadProblem(state)"
      :state="state"
      :title="words('failed')"
      :pending="retrying"
      @retry="retry"
    />
    <Skeleton v-else-if="state === 'loading'" class="h-16 w-full" />
    <template v-else>
      <slot name="picture" />
      <RowGroup v-if="some" :aria-label="words('list')" :data-testid="`first-run-${step}-list`">
        <li v-for="entry in entries" :key="entry.id" class="@container">
          <RouterLink
            :to="`${pathOf(step)}/${entry.id}/edit`"
            :data-testid="`entry-${entry.id}`"
            class="flex min-h-14 flex-wrap items-center gap-x-[12px] gap-y-1 rounded-lg px-[8px] py-2 outline-offset-[-2px] transition-colors duration-fast hover:bg-surface-sunken/60 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <slot :id="entry.id" name="mark" />
            <!-- In narrow rows the amount gets the full width under both icons. -->
            <span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 @max-[16rem]:contents">
              <span class="min-w-0 flex-[1_1_8rem] wrap-anywhere @max-[16rem]:flex-1">
                <span class="block text-base leading-6 wrap-anywhere">{{ entry.name }}</span>
                <span v-if="entry.about" class="block text-sm text-muted-foreground">{{
                  entry.about
                }}</span>
              </span>
              <AmountLockup
                v-if="entry.amount"
                wrap
                class="ms-auto text-base @max-[16rem]:order-last @max-[16rem]:basis-full @max-[16rem]:justify-end"
                :variant="step === 'income' ? 'in' : 'balance'"
                :amount="entry.amount.round().toString()"
                :code="entry.amount.currency.code"
                :scale="entry.amount.currency.scale"
                :symbol="entry.amount.currency.kind === 'crypto' ? null : undefined"
                :locale="locale as AmountLocale"
              />
            </span>
            <ChevronRightIcon
              class="size-[16px] shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          </RouterLink>
        </li>
      </RowGroup>
      <slot />
    </template>
    <template #foot>
      <Button
        :as="RouterLink"
        :to="`${pathOf(step)}/new`"
        :variant="some ? 'outline' : 'default'"
        class="h-auto min-h-12 w-full py-2 text-center text-base whitespace-normal"
        data-testid="step-add"
      >
        <PlusIcon v-if="some" aria-hidden="true" />
        {{ words(some ? 'more' : 'add') }}
      </Button>
      <StepNext :step="step" :quiet="!some" :label="some ? t('firstRun.next') : words('skip')" />
    </template>
  </StepQuestion>
</template>
