<script setup lang="ts">
/**
 * The relief as it begins: what is on the accounts now is its first column, in
 * the room of a year. It is the picture Home opens with, met while it is still
 * one column, so the person learns to read it on money they have just written
 * down. The amount and what the column is stand beside it in words.
 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { HeroAmount, amountsHidden, type AmountLocale } from '@magermoney/ui';
import { capitalTint, useCapitalHistory, useCapitalRelief } from '@/modules/snapshots';
import { ReliefStage } from '@/shared/relief';
import { useFirstRun } from '../application/first-run';

const { t, locale } = useI18n();
const { history } = useCapitalHistory();
const now = computed(() => history.value?.at(-1)?.total ?? null);
const { body, ends, ticks } = useCapitalRelief(
  () => history.value ?? [],
  () => now.value?.currency ?? null,
);
const hasMoney = computed(() => amountsHidden() || body.value.limit > 0 || body.value.depth > 0);
/**
 * What was added since the picture was last on the screen comes up out of the
 * ground, once, and nothing of it is worked out under the mask. A new total may
 * come after the picture: the list is read again once the step is open, and the
 * stage raises a month only as it appears, so each new total has its own stage.
 */
const run = useFirstRun();
const raised = ref(0);
watch(
  () => now.value?.toString(),
  (total) => {
    if (total !== undefined && !amountsHidden()) raised.value += Number(run.isNew(total));
  },
  { immediate: true },
);
/** With months already closed it is not a first column any more. */
const first = computed(() => (history.value?.length ?? 0) === 1);
</script>

<template>
  <figure v-if="now && hasMoney" class="flex flex-col gap-3" data-testid="first-run-picture">
    <figcaption class="flex flex-col gap-1">
      <span class="text-sm text-muted-foreground">{{ t('firstRun.picture.now') }}</span>
      <HeroAmount
        inline
        class="font-semibold [--hero-size:var(--text-2xl)]"
        :amount="now.round().toString()"
        :code="now.currency.code"
        :scale="now.currency.scale"
        :locale="locale as AmountLocale"
      />
    </figcaption>
    <ReliefStage
      :key="raised"
      fixed
      :body="body"
      :tint="capitalTint"
      :ends="ends"
      :ticks="ticks"
      :reading="body.months.length - 1"
      :rise="raised > 0"
      class="-mx-4 h-[150px] md:mx-0 md:h-[200px]"
    />
    <p v-if="first" class="text-sm text-muted-foreground">
      {{ t('firstRun.picture.says') }}
    </p>
  </figure>
</template>
