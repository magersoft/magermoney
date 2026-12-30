<script setup lang="ts">
/** On a phone all six groups follow one another. A wide window keeps
 * the list beside the open group. Settings are saved as they change. */
import { ChevronRightIcon } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { PROFILE_KEY } from '../application/mutation-defaults';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { useRouter } from 'vue-router';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Input,
  RowGroup,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  SkeletonRows,
  Switch,
  untilNextSheet,
  useToast,
} from '@magermoney/ui';
import { useSession } from '@/modules/auth';
import { CurrencySwitch } from '@/modules/rates';
import { usePageTitle } from '@/shared/layout/page-bar';
import { usePrivacy } from '@/shared/privacy';
import { useAmountsSwitch } from '@/shared/privacy/use-amounts-switch';
import { useLockStatus } from '@/shared/privacy/use-lock-status';
import { THEMES, useTheme, type Theme } from '@/shared/theme';
import { errorKeyFor } from '@/shared/api/error-messages';
import { useWriteWait } from '@/shared/api/use-write-wait';
import { LOCALES, type Locale } from '../domain/profile';
import { useProfile } from '../application/use-profile';
import { useSignOut } from '../application/use-sign-out';
import AvatarSheet from './AvatarSheet.vue';
import ProfileAvatar from './ProfileAvatar.vue';

const { t, locale } = useI18n();
const { toast } = useToast();
const router = useRouter();
const session = useSession();
const { theme, set: setTheme } = useTheme();
const { profile, update } = useProfile();
const wait = useWriteWait();
/* The switch is the device's setting. This tab may show amounts for a while, and the line under it says so. */
const { hidden: amountsHidden, saved: hideSaved, tabOnly, hide: hideAmounts } = useAmountsSwitch();
const { status: lockStatus } = useLockStatus(usePrivacy());
const { state, retry, retrying } = useReadRegion({ keys: () => [PROFILE_KEY] });

const groups = computed(
  () =>
    [
      { id: 'profile', label: t('settings.profile.title') },
      { id: 'money', label: t('settings.groups.money') },
      { id: 'appearance', label: t('settings.groups.appearance') },
      { id: 'security', label: t('settings.groups.security') },
      { id: 'data', label: t('settings.groups.data') },
      { id: 'exit', label: t('settings.groups.exit') },
    ] as const,
);
// The entry belongs to this visit. Returning reveals the link before
// useScreenFocus tries to focus it, even when the Settings page was unmounted.
const selected = ref(
  groups.value.find((group) => group.id === window.history.state?.settingsGroup)?.id ?? 'profile',
);
watch(selected, (settingsGroup) => {
  window.history.replaceState({ ...window.history.state, settingsGroup }, '');
});

function leaving(event: MouseEvent) {
  // Safari need not give a clicked link focus. Remember it on a wide screen too.
  if (event.target instanceof Element && window.matchMedia('(min-width: 64rem)').matches)
    event.target.closest('a')?.focus({ preventScroll: true });
}
const ROW =
  'flex min-h-11 flex-wrap items-center justify-between gap-x-[12px] rounded-lg px-[12px] py-1 text-sm font-medium wrap-anywhere';
const LINK = ROW + ' hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-ring';

const displayName = ref('');
const saving = ref(false);
const avatarOpen = ref(false);
/* Only shown: the address belongs to the Supabase session and is not changed here. */
const email = computed(() => session.user.value?.email ?? '');

/*
 * The profile's language is applied by the account's root (`useProfileLanguage`),
 * on every screen; this screen only changes it, through the switch below.
 */
watch(
  profile,
  (p) => {
    if (p && document.activeElement?.id !== 'display-name') displayName.value = p.displayName ?? '';
  },
  { immediate: true },
);

usePageTitle(() => t('settings.title'));

/*
 * One toast for a run of changes kept on the device: the arrow keys in the
 * avatar sheet save on every step, and each step would otherwise stack the
 * same sentence again.
 */
const PARKED_TOAST = 'settings-parked';

async function save(input: Parameters<typeof update>[0]): Promise<void> {
  saving.value = true;
  try {
    // Kept on the device until there is a connection: the screen shows it already.
    if ((await update(input).finally(wait.begin())) === 'parked')
      untilNextSheet(toast(() => t('offline.saved'), { id: PARKED_TOAST }));
  } catch (e) {
    toast.error(() => t(errorKeyFor(e, 'settings.saveFailed')));
  } finally {
    saving.value = false;
  }
}

function saveName(): void {
  const next = displayName.value.trim();
  if (next === (profile.value?.displayName ?? '')) return;
  void save({ displayName: next });
}

function saveLocale(next: Locale): void {
  locale.value = next;
  if (next !== profile.value?.locale) void save({ locale: next });
}

/*
 * Signing out clears the device. Writes that never reached the server go with
 * it, so when there are any the person is asked first, with the way back as
 * the default; when there are none, nothing stands in the way.
 */
const signing = useSignOut();
const unsent = ref(0);
const confirmSignOut = ref(false);
const signingOut = ref(false);

function askToSignOut(): void {
  unsent.value = signing.unsent();
  if (unsent.value > 0) confirmSignOut.value = true;
  else void signOut();
}

async function signOut(): Promise<void> {
  signingOut.value = true;
  try {
    if (await signing.signOut()) await router.push({ name: 'sign-in' });
  } finally {
    signingOut.value = false;
  }
}
</script>

<template>
  <section class="pb-8">
    <!-- The bar carries this on a phone; a wide window's bar carries the links. -->
    <h1 class="sr-only text-2xl font-semibold tracking-[-0.01em] md:not-sr-only">
      {{ t('settings.title') }}
    </h1>

    <ReadProblem
      v-if="hasReadProblem(state)"
      :state="state"
      :title="t('readState.settings')"
      :pending="retrying"
      @retry="retry"
    />
    <template v-else-if="state === 'loading'">
      <div
        class="grid gap-6 md:mt-8 lg:grid-cols-[16rem_minmax(0,40rem)] lg:gap-10"
        aria-hidden="true"
      >
        <div class="hidden lg:flex lg:flex-col lg:gap-1">
          <Skeleton v-for="group in groups" :key="group.id" class="h-11 w-full rounded-lg" />
        </div>
        <div class="flex min-w-0 flex-col gap-6 md:gap-8">
          <SkeletonRows title lead="disc" :rows="1" />
          <SkeletonRows title class="lg:hidden" />
          <SkeletonRows title :rows="2" class="lg:hidden" />
        </div>
      </div>
    </template>

    <template v-else>
      <div class="grid gap-6 md:mt-8 lg:grid-cols-[16rem_minmax(0,40rem)] lg:gap-10">
        <nav class="hidden lg:flex lg:flex-col lg:gap-1" :aria-label="t('settings.title')">
          <button
            v-for="group in groups"
            :key="group.id"
            type="button"
            :aria-controls="'settings-' + group.id"
            :aria-current="selected === group.id ? 'true' : undefined"
            class="min-h-11 rounded-lg px-3 text-start text-base hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-ring aria-current:bg-surface aria-current:font-medium aria-current:shadow-card"
            @click="selected = group.id"
          >
            {{ group.label }}
          </button>
        </nav>
        <div class="flex min-w-0 flex-col gap-6 md:gap-8" @click.capture="leaving">
          <section
            v-for="group in groups"
            :id="'settings-' + group.id"
            :key="group.id"
            :aria-labelledby="group.id + '-heading'"
            :data-testid="'settings-' + group.id"
            class="flex min-w-0 flex-col gap-2"
            :class="selected !== group.id && 'lg:hidden'"
          >
            <h2 :id="group.id + '-heading'" class="text-base font-medium">
              {{ group.label }}
            </h2>
            <RowGroup :aria-label="group.label">
              <li
                v-if="group.id === 'profile'"
                class="flex flex-wrap items-center gap-[12px] p-[12px]"
              >
                <button
                  type="button"
                  class="relative shrink-0 rounded-full outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
                  :aria-label="t('settings.profile.editAvatar')"
                  data-testid="settings-avatar"
                  @click="avatarOpen = true"
                >
                  <ProfileAvatar class="shadow-card size-[56px] text-xl" />
                  <span
                    aria-hidden="true"
                    class="absolute -end-0.5 -bottom-0.5 grid size-7 place-items-center rounded-full border border-border bg-surface-raised text-ink shadow-card"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      class="size-3.5"
                    >
                      <path d="M4 20h4L19 9a2.83 2.83 0 0 0-4-4L4 16v4Z" />
                    </svg>
                  </span>
                </button>

                <div class="flex min-w-0 flex-[1_1_10rem] flex-col gap-1">
                  <label for="display-name" class="sr-only">
                    {{ t('settings.displayName.label') }}
                  </label>
                  <Input
                    id="display-name"
                    v-model="displayName"
                    type="text"
                    autocomplete="name"
                    maxlength="80"
                    class="h-11 text-base font-medium"
                    :placeholder="t('settings.displayName.placeholder')"
                    @change="saveName"
                    @blur="saveName"
                  />
                  <p
                    v-if="email"
                    class="wrap-anywhere px-3 text-sm text-muted-foreground"
                    data-testid="settings-email"
                  >
                    {{ email }}
                  </p>
                </div>
              </li>
              <template v-else-if="group.id === 'money'">
                <li>
                  <RouterLink
                    to="/settings/currencies"
                    data-testid="settings-currencies"
                    :class="LINK"
                  >
                    {{ t('currencies.title') }}
                    <span class="ms-auto flex items-center gap-1 text-muted-foreground">
                      <span class="font-mono text-xs">{{
                        profile?.reportingCurrencies.join(' · ')
                      }}</span>
                      <ChevronRightIcon aria-hidden="true" :size="16" />
                    </span>
                  </RouterLink>
                </li>
                <li>
                  <RouterLink to="/settings/rates" data-testid="settings-rates" :class="LINK">
                    {{ t('settings.rates.label') }}
                    <ChevronRightIcon class="text-muted-foreground" aria-hidden="true" :size="16" />
                  </RouterLink>
                </li>
                <li v-if="(profile?.reportingCurrencies.length ?? 0) > 1" :class="ROW">
                  {{ t('settings.display.label') }}
                  <CurrencySwitch class="ms-auto" data-testid="settings-display-currency" />
                </li>
              </template>
              <template v-else-if="group.id === 'appearance'">
                <li :class="ROW">
                  <span id="theme-label" class="text-sm font-medium">
                    {{ t('settings.theme.label') }}
                  </span>
                  <Select
                    :model-value="theme"
                    @update:model-value="(v: unknown) => setTheme(String(v) as Theme)"
                  >
                    <SelectTrigger
                      class="ms-auto h-auto min-h-11 max-w-full border-transparent text-end whitespace-normal text-muted-foreground *:data-[slot=select-value]:block"
                      aria-labelledby="theme-label"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem v-for="th in THEMES" :key="th" :value="th">
                        {{ t(`theme.${th}`) }}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </li>
                <li :class="ROW">
                  <span id="language-label" class="text-sm font-medium">
                    {{ t('settings.language.label') }}
                  </span>
                  <Select
                    :model-value="locale"
                    @update:model-value="(v: unknown) => saveLocale(String(v) as Locale)"
                  >
                    <SelectTrigger
                      class="ms-auto h-auto min-h-11 max-w-full border-transparent text-end whitespace-normal text-muted-foreground *:data-[slot=select-value]:block"
                      aria-labelledby="language-label"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem v-for="l in LOCALES" :key="l" :value="l" :lang="l">
                        {{ t(`settings.language.${l}`) }}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </li>
              </template>
              <template v-else-if="group.id === 'security'">
                <li :class="ROW" class="cursor-pointer" @click="hideAmounts(!hideSaved)">
                  <span id="hide-amounts-label">{{ t('privacy.setting') }}</span>
                  <Switch
                    :model-value="hideSaved"
                    aria-labelledby="hide-amounts-label"
                    aria-describedby="hide-amounts-hint"
                    data-testid="settings-hide-amounts"
                    @click.stop
                    @update:model-value="hideAmounts"
                  />
                </li>
                <li>
                  <RouterLink to="/settings/lock" data-testid="settings-lock" :class="LINK">
                    {{ t('lockSettings.row') }}
                    <span class="ms-auto flex items-center gap-1 text-muted-foreground">
                      <span v-if="lockStatus">{{ t(`lockSettings.status.${lockStatus}`) }}</span>
                      <ChevronRightIcon aria-hidden="true" :size="16" />
                    </span>
                  </RouterLink>
                </li>
                <li>
                  <RouterLink
                    to="/settings/notifications"
                    data-testid="settings-notifications"
                    :class="LINK"
                  >
                    {{ t('settings.notifications') }}
                    <ChevronRightIcon class="text-muted-foreground" aria-hidden="true" :size="16" />
                  </RouterLink>
                </li>
              </template>
              <li v-else-if="group.id === 'data'">
                <RouterLink to="/start" data-testid="settings-first-run" :class="LINK">
                  {{ t('settings.firstRun.label') }}
                  <ChevronRightIcon class="text-muted-foreground" aria-hidden="true" :size="16" />
                </RouterLink>
              </li>
              <li v-else>
                <Button
                  variant="ghost"
                  type="button"
                  class="min-h-11 w-full justify-start"
                  :pending="signingOut"
                  :pending-label="t('pending.signingOut')"
                  data-testid="settings-sign-out"
                  @click="askToSignOut"
                >
                  {{ t('settings.signOut') }}
                </Button>
              </li>
            </RowGroup>
            <p
              v-if="group.id === 'security'"
              id="hide-amounts-hint"
              class="text-sm text-muted-foreground"
            >
              {{ t('privacy.settingHint') }}
              <span
                v-if="tabOnly || (hideSaved && !amountsHidden)"
                class="mt-1 block text-ink"
                data-testid="settings-amounts-now"
              >
                {{ t(tabOnly ? 'privacy.tabOnly' : 'privacy.shownHere') }}
              </span>
            </p>
            <p v-else-if="group.id === 'data'" class="text-sm text-muted-foreground">
              {{ t('settings.firstRun.hint') }}
            </p>
            <p
              v-else-if="group.id === 'money' && (profile?.reportingCurrencies.length ?? 0) > 1"
              class="text-sm text-muted-foreground"
            >
              {{ t('settings.display.hint') }}
            </p>
          </section>
        </div>
      </div>
      <AvatarSheet v-model:open="avatarOpen" @change="save" />
      <AlertDialog v-model:open="confirmSignOut">
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {{ t('settings.signOutConfirm.title', { n: unsent }, unsent) }}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {{ t('settings.signOutConfirm.body', unsent) }}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="settings-sign-out-cancel">
              {{ t('settings.signOutConfirm.stay') }}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              :disabled="signingOut"
              data-testid="settings-sign-out-confirm"
              @click="signOut"
            >
              {{ t('settings.signOutConfirm.confirm') }}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </template>
  </section>
</template>
