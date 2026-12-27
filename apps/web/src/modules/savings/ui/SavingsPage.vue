<script setup lang="ts">
/**
 * What the money is for, what it has already become, and how much of it was
 * put aside: everything that is not a monthly flow. Goals are money still on
 * its way somewhere; Assets are money that has already arrived and turned into
 * a thing; Итоги are the closed months and the year they add up to.
 *
 * Built on the Plan screen's shape on purpose — tabs inside the screen, one
 * panel under them, the open tab in the URL — because a fifth section that
 * looked like a different app would read as one.
 *
 * It owns no data. The segments come through their modules' barrels (Итоги is
 * this module's own, composing the snapshots), and each decides its own
 * loading, its own empty screen and its own failure.
 */
import { computed } from 'vue';
import { CalendarCheckIcon, PlusIcon } from '@lucide/vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { Motion } from 'motion-v';
import { firstDayOf } from '@magermoney/domain';
import { TabBar, fadeUp } from '@magermoney/ui';
import { GoalsSegment } from '@/modules/goals';
import { AssetsSegment } from '@/modules/assets';
import { useClosableMonth } from '@/modules/snapshots';
import { formatMonthName, type DateLocale } from '@/shared/dates/format';
import { usePageAction, usePageTitle } from '@/shared/layout/page-bar';
import ResultsSegment from './ResultsSegment.vue';

const TABS = ['goals', 'assets', 'results'] as const;
type Tab = (typeof TABS)[number];
const ADD_ROUTE: Record<Exclude<Tab, 'results'>, string> = {
  goals: 'goal-new',
  assets: 'asset-new',
};
const PANEL_ID = 'savings-panel';

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const { closable } = useClosableMonth();

const isTab = (v: string): v is Tab => (TABS as readonly string[]).includes(v);
const tab = computed<Tab>(() => {
  const q = String(route.query.tab ?? '');
  return isTab(q) ? q : 'goals';
});
/** `TabBar` emits a plain string; anything that is not a tab is ignored. */
function openTab(value: string) {
  if (isTab(value)) void router.replace({ name: 'savings', query: { tab: value } });
}
const tabs = computed(() => TABS.map((value) => ({ value, label: t(`savings.tabs.${value}`) })));

/*
 * «Закрыть сентябрь» is wider than the corner a centred title leaves free on a
 * 320 px phone, and a bare «Закрыть» would read as closing the screen. While
 * Итоги offers a close, the title gives its width to the action: the tab strip
 * and the bottom bar already say where this is.
 */
usePageTitle(() => (tab.value === 'results' && closable.value ? null : t('savings.title')));

/*
 * One action, and it belongs to whatever is open. On Goals and Assets the bar
 * says "Add" and the open tab says the rest; a screen reader gets the whole
 * phrase because it lands on the button without the tab strip above it. On
 * Итоги it is the close of the month that can be closed, and nothing while no
 * month can (spec §6).
 */
usePageAction(() => {
  const open = tab.value;
  if (open === 'results') {
    const month = closable.value;
    if (!month) return null;
    return {
      label: t('close.title', {
        month: formatMonthName(firstDayOf(month), locale.value as DateLocale),
      }),
      icon: CalendarCheckIcon,
      onSelect: () => void router.push({ name: 'close-month' }),
      testid: 'results-close',
    };
  }
  return {
    label: t('action.add'),
    icon: PlusIcon,
    ariaLabel: t(`savings.add.${open}`),
    onSelect: () => void router.push({ name: ADD_ROUTE[open] }),
    testid: 'savings-add',
  };
});
</script>

<template>
  <section class="flex flex-col gap-4 pb-8">
    <header class="pt-1">
      <!-- The bar carries this on a phone; a wide window's bar carries the links. -->
      <h1 class="sr-only text-2xl font-semibold tracking-[-0.01em] md:not-sr-only">
        {{ t('savings.title') }}
      </h1>
    </header>

    <TabBar
      :model-value="tab"
      :tabs="tabs"
      :panel-id="PANEL_ID"
      :aria-label="t('savings.sections')"
      data-testid="savings-tabs"
      @update:model-value="openTab"
    />

    <!--
      One panel, named by whichever tab is open. The key remounts it, so the
      change reads as a change of screen rather than as rows quietly swapping.
    -->
    <Motion
      :id="PANEL_ID"
      :key="tab"
      as="div"
      role="tabpanel"
      tabindex="0"
      :aria-labelledby="`tab-${tab}`"
      class="rounded-xl outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
      :data-testid="`savings-segment-${tab}`"
      v-bind="fadeUp"
    >
      <GoalsSegment v-if="tab === 'goals'" />
      <AssetsSegment v-else-if="tab === 'assets'" />
      <ResultsSegment v-else />
    </Motion>
  </section>
</template>
