<script setup lang="ts">
/**
 * The accounts and an account: one screen for both addresses, so opening one
 * does not take the other away.
 *
 * A wide window has them side by side, the list on the left with a scroll of
 * its own. Where nobody has chosen an account the first of the list stands open
 * and the address stays the list's. A narrower window shows the one the address
 * is about. Whichever is on the screen before the window changes its width and
 * after it stays the same component: a month being read, a sheet and what is
 * typed in it are kept, and so is the filter.
 *
 * There is one of everything that belongs to a screen: the heading and the
 * bar's title are the account's once it was chosen and the list's until then,
 * and only one account is drawn, so only one scene is lit.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { useMediaQuery } from '@vueuse/core';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { Skeleton } from '@magermoney/ui';
import { useAccounts } from '../application/use-accounts';
import { useCapitalSummary } from '../application/use-capital-summary';
import { useFilteredAccounts } from '../application/use-filtered-accounts';
import { useListView } from '../application/use-list-view';
import AccountDetailPage from './AccountDetailPage.vue';
import AccountsPage from './AccountsPage.vue';

const route = useRoute();
const { t } = useI18n();
const { filter, archive } = useListView();
const { accounts, isLoaded } = useAccounts();
const { summary, isLoading } = useCapitalSummary();
const { shown } = useFilteredAccounts(summary, filter);

const wide = useMediaQuery('(min-width: 64rem)');
const chosen = computed(() => (route.params.id ? String(route.params.id) : null));
const openId = computed(
  () => chosen.value ?? shown.value[0]?.id ?? summary.value?.groups[0]?.accounts[0]?.id ?? null,
);
/*
 * Nothing to put on the right is no reason to leave a hole there, and an answer
 * that did not come is said once, by whichever of the two the address is about.
 */
const panes = computed(
  () => wide.value && (isLoading.value || (isLoaded.value && openId.value !== null)),
);

/* A sheet open over either of them holds it on the screen until the sheet is closed. */
const listBusy = ref(false);
const accountBusy = ref(false);
const showList = computed(() => panes.value || chosen.value === null || listBusy.value);
const showAccount = computed(
  () => openId.value !== null && (panes.value || chosen.value !== null || accountBusy.value),
);

/* An account in the archive is marked in the list like any other, so the archive opens for it. */
watch(
  () => accounts.value.some((a) => a.id === chosen.value && a.archivedAt !== null),
  (archived) => archived && (archive.value = true),
  { immediate: true },
);

/* The list scrolls by itself, so it brings the open account into its own view. */
const list = useTemplateRef<HTMLElement>('list');
watch(
  [openId, panes, () => summary.value !== undefined],
  async () => {
    await nextTick();
    const row = list.value?.querySelector<HTMLElement>('[aria-current]');
    if (!panes.value || !list.value || !row) return;
    const [view, at] = [list.value.getBoundingClientRect(), row.getBoundingClientRect()];
    /* The provider's name comes with its first account. */
    const above = at.top - 48 - view.top;
    const below = at.bottom + 16 - view.bottom;
    if (above < 0) list.value.scrollTop += above;
    else if (below > 0) list.value.scrollTop += below;
  },
  { immediate: true },
);
</script>

<template>
  <div
    :class="panes && 'grid grid-cols-[min(24rem,40%)_minmax(0,1fr)] items-start gap-8'"
    data-testid="accounts-screen"
  >
    <section
      v-if="showList"
      ref="list"
      :aria-label="t('accounts.title')"
      :class="
        panes
          ? 'sticky top-[calc(env(safe-area-inset-top)+3.5rem)] -mx-3 -mt-6 h-[calc(100dvh-env(safe-area-inset-top)-3.5rem)] overflow-y-auto overscroll-contain px-3 pt-6'
          : 'mx-auto w-full max-w-3xl'
      "
    >
      <AccountsPage
        v-model:filter="filter"
        v-model:archive="archive"
        v-model:busy="listBusy"
        :pane="panes"
        :open-id="panes ? openId : null"
        :leads="chosen === null"
      />
    </section>
    <section v-if="showAccount" class="min-w-0" data-testid="accounts-detail">
      <AccountDetailPage
        :key="openId!"
        v-model:busy="accountBusy"
        :account-id="openId!"
        :leads="chosen !== null"
      />
    </section>
    <Skeleton v-else-if="panes" class="h-60 w-full rounded-2xl" />
  </div>
</template>
