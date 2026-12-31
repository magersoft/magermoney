<script setup lang="ts">
/**
 * The app as one signed-in account sees it: the shell, the screen, the person
 * in the corner, the "+" and the notice about writes the server refused.
 *
 * `App.vue` builds one per account and keys it on whose it is, so when someone
 * else's session turns up under an open screen, all of this goes and is built
 * again for them (ADR 0017). Anything held here or below — a query's last
 * answer, a half-typed sheet, `quickOpen` — belongs to the account it was built
 * for and never reaches the next one.
 */
import { computed, ref, watch } from 'vue';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from '@magermoney/ui';
import { deviceWarning, retryDeviceWrites, retryingDevice } from '@/shared/api/device-save';
import { useI18n } from 'vue-i18n';
import ConnectionMark from './ConnectionMark.vue';
import PinResetDone from './PinResetDone.vue';
import UpdateNotice from './UpdateNotice.vue';
import { useRoute } from 'vue-router';
import AppShell from '@/shared/layout/AppShell.vue';
import RevealPrompt from '@/shared/privacy/RevealPrompt.vue';
import { DisplayCurrencyMenu, useDisplayCurrency } from '@/modules/rates';
import { ProfileAvatar, useProfileLanguage } from '@/modules/profile';
import { provideFirstRun } from '@/modules/onboarding';
import { UnsavedNotice } from '@/modules/unsaved';
import QuickActions from '@/app/QuickActions.vue';
import { followShellReads, ScreenReads } from '@/app/screen-reads';
import { useWriteWords } from '@/app/write-words';

const route = useRoute();
const { t } = useI18n();

/* First, so that no reader of the shell is taken for one of the screen's. */
followShellReads();

/*
 * The display currency is one object for the whole app, and it reads the profile
 * through a query owned by whoever asks for it first. Asking here makes that
 * the account's own root, which outlives every screen — a screen that unmounts
 * would otherwise take the profile's subscription with it, and the switch would
 * quietly lose its list of currencies. It goes with this root, so the next
 * account's root reads the next account's profile.
 */
const { options } = useDisplayCurrency();
const switchable = computed(() => route.meta.displayCurrency && options.value.length > 1);

/*
 * The interface speaks the profile's language on every screen, from the first
 * frame of a cold start, and an account that takes over the device brings its
 * own: this root is built again for it.
 */
useProfileLanguage();

/*
 * The first run is this account's: whether it is offered is asked for this
 * person, and the step they are on goes with their app.
 */
provideFirstRun();

/* That a write has no answer yet, and how it ended once its form has stopped waiting. */
useWriteWords();

/**
 * The person sits in the bar's left corner on the screens with no way back —
 * the reference's home header, moved to where that corner is otherwise empty.
 * Phone only: a wide window fills that corner with the wordmark and shows the
 * settings tab in the bar anyway, so the shortcut would be a third way to the
 * same screen. And not on the settings screen itself, at any width: a face
 * that leads to the screen you are already reading is a button that does
 * nothing.
 */
const showAvatar = computed(() => route.name !== 'settings');
/**
 * The quick actions are mounted once, here, and opened from two places: the
 * "+" in the phone's navigation pill and the floating button on a wide window.
 * One instance means one set of sheets — and the half-typed inflow in them
 * survives a walk between screens.
 */
const quickOpen = ref(false);
// A notice behind a modal sheet cannot receive the retry press.
const warn = ref(false);
watch(deviceWarning, (value) => (warn.value = value), { immediate: true });
</script>

<template>
  <!-- First, so the answer to «may amounts be shown» is there before anything is drawn. -->
  <RevealPrompt />
  <AlertDialog v-if="deviceWarning" v-model:open="warn">
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{{ t('offline.onlyHere') }}</AlertDialogTitle>
        <AlertDialogDescription>{{ t('offline.keepOpen') }}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>{{ t('action.back') }}</AlertDialogCancel>
        <Button
          :pending="retryingDevice"
          :pending-label="t('readState.retrying')"
          @click="retryDeviceWrites"
        >
          {{ t('readState.retry') }}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
  <AppShell @quick="quickOpen = true">
    <template v-if="switchable" #currency="heading">
      <DisplayCurrencyMenu v-bind="heading" :key="route.path" />
    </template>
    <template #lead>
      <RouterLink
        v-if="showAvatar"
        to="/settings"
        :aria-label="t('nav.settings')"
        data-slot="profile-link"
        data-testid="nav-avatar"
        class="-ms-1 grid size-11 shrink-0 place-items-center rounded-full outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring md:hidden"
      >
        <ProfileAvatar class="size-9 text-sm" />
      </RouterLink>
    </template>
    <template #fab>
      <QuickActions v-model:open="quickOpen" />
    </template>
    <template #mark>
      <ConnectionMark />
    </template>
    <!--
      In the order they matter, because one is shown at a time. First the writes
      made offline that the server refused: the sheet that made them closed long
      ago. A new version can wait, and the next start brings it anyway. It may be
      just what a refused write needs, so the list of them offers it too.
    -->
    <template #notice>
      <div
        v-if="deviceWarning && !warn"
        data-notice
        class="bg-surface shadow-card mb-4 flex flex-wrap items-center justify-between gap-x-2 rounded-xl py-1 ps-4 pe-2 text-sm"
      >
        <span role="alert" class="py-2">{{ t('offline.keepOpen') }}</span>
        <Button
          variant="link"
          class="min-h-11"
          :pending="retryingDevice"
          :pending-label="t('readState.retrying')"
          @click="retryDeviceWrites"
        >
          {{ t('readState.retry') }}
        </Button>
      </div>
      <UnsavedNotice>
        <template #update>
          <UpdateNotice in-list />
        </template>
      </UnsavedNotice>
      <PinResetDone />
      <UpdateNotice />
    </template>
    <ScreenReads>
      <RouterView />
    </ScreenReads>
  </AppShell>
</template>
