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
import { computed, ref } from 'vue';
import { PlusIcon } from '@lucide/vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { Motion } from 'motion-v';
import { TabBar, fadeUp } from '@magermoney/ui';
import { GoalsSegment } from '@/modules/goals';
import { AssetsSegment } from '@/modules/assets';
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
const { t } = useI18n();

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

/* Итоги is a screen of its own to whoever came for it from Home, so it has its own name (C-5). */
const name = computed(() => t(tab.value === 'results' ? 'results.title' : 'savings.title'));
usePageTitle(name);

/** The open list has nothing in it. Its panel says so as it arrives. */
const empty = ref(false);

/*
 * One action, and it belongs to whatever is open. On Goals and Assets the bar
 * says "Add" and the open tab says the rest; a screen reader gets the whole
 * phrase because it lands on the button without the tab strip above it. On
 * Итоги the corner is empty: «Закрыть сентябрь» is too long for it, and beside
 * it the name of the screen had no room, so the close is a button on the screen.
 * An empty list has the way to add in the middle, and then the bar has none (P-5).
 */
usePageAction(() => {
  const open = tab.value;
  if (open === 'results' || empty.value) return null;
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
    <header class="pt-1" :class="tab === 'results' && 'max-md:contents'">
      <!-- The bar carries this on a phone; a wide window's bar carries the links. -->
      <h1 class="sr-only text-2xl font-semibold tracking-[-0.01em] md:not-sr-only">
        {{ name }}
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
      The page is as wide as Итоги need on every tab, so the strip stands still
      from one to the next; the lists keep the width a list reads best at.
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
      :class="tab !== 'results' && 'md:max-w-[45rem]'"
      :data-testid="`savings-segment-${tab}`"
      v-bind="fadeUp"
    >
      <GoalsSegment v-if="tab === 'goals'" @empty="empty = $event" />
      <AssetsSegment v-else-if="tab === 'assets'" @empty="empty = $event" />
      <ResultsSegment v-else />
    </Motion>
  </section>
</template>
