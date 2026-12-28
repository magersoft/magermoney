<script setup lang="ts">
/**
 * Settings as a ledger page: a stack of hairline-separated rows, label on the
 * left, control on the right, no cards inside cards. Every change is saved the
 * moment it is made — there is no Save button, because there is nothing here
 * worth a second step — and shown immediately, with a toast if the PATCH fails.
 *
 * The person comes first and apart from the parameters: their disc, their name
 * and the address they signed in with, above the rows that tune the app. The
 * disc is the way into choosing it — it wears a pencil so that it says so.
 */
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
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
import { ApiError } from '@/shared/api/client';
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
/* The switch is the device's setting. This tab may show amounts for a while, and the line under it says so. */
const { hidden: amountsHidden, saved: hideSaved, tabOnly, hide: hideAmounts } = useAmountsSwitch();
const { status: lockStatus } = useLockStatus(usePrivacy());
const { state, retry, retrying } = useReadRegion({ keys: () => [PROFILE_KEY] });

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
    if ((await update(input)) === 'parked')
      untilNextSheet(toast(t('offline.saved'), { id: PARKED_TOAST }));
  } catch (e) {
    toast.error(e instanceof ApiError ? e.message : t('settings.saveFailed'));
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
      <div class="flex flex-col gap-4 md:mt-8">
        <Skeleton class="h-11 w-full" />
        <Skeleton class="h-11 w-full" />
        <Skeleton class="h-32 w-full" />
      </div>
    </template>

    <template v-else>
      <section
        aria-labelledby="profile-heading"
        class="flex flex-col gap-3 md:mt-8"
        data-testid="settings-profile"
      >
        <h2 id="profile-heading" class="text-xs font-medium text-muted-foreground">
          {{ t('settings.profile.title') }}
        </h2>
        <div class="flex items-center gap-4">
          <button
            type="button"
            class="relative shrink-0 rounded-full outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
            :aria-label="t('settings.profile.editAvatar')"
            data-testid="settings-avatar"
            @click="avatarOpen = true"
          >
            <ProfileAvatar class="shadow-card size-20 text-3xl" />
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

          <div class="flex min-w-0 flex-1 flex-col gap-1">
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
              class="truncate px-3 text-sm text-muted-foreground"
              data-testid="settings-email"
            >
              {{ email }}
            </p>
          </div>
        </div>
      </section>

      <AvatarSheet v-model:open="avatarOpen" @change="save" />

      <div class="mt-8 flex flex-col gap-6 md:gap-5">
        <div
          class="flex flex-col gap-2 border-t border-border pt-6 md:flex-row md:items-center md:justify-between md:pt-5"
        >
          <span id="language-label" class="text-sm font-medium">
            {{ t('settings.language.label') }}
          </span>
          <Select
            :model-value="locale"
            @update:model-value="(v: unknown) => saveLocale(String(v) as Locale)"
          >
            <SelectTrigger class="h-11 w-full md:w-64" aria-labelledby="language-label">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="l in LOCALES" :key="l" :value="l">
                {{ t(`settings.language.${l}`) }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div
          class="flex flex-col gap-2 border-t border-border pt-6 md:flex-row md:items-center md:justify-between md:pt-5"
        >
          <span id="theme-label" class="text-sm font-medium">
            {{ t('settings.theme.label') }}
          </span>
          <Select
            :model-value="theme"
            @update:model-value="(v: unknown) => setTheme(String(v) as Theme)"
          >
            <SelectTrigger class="h-11 w-full md:w-64" aria-labelledby="theme-label">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="th in THEMES" :key="th" :value="th">
                {{ t(`theme.${th}`) }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <!--
          The switch used to live in the top bar, on every screen. It belongs
          to the two places that answer "in what currency am I reading this" —
          Home, where the numbers are, and here, next to the list it picks
          from. A control repeated on every screen is one nobody reads.
        -->
        <div class="flex flex-col gap-2 border-t border-border pt-6 md:pt-5">
          <div class="flex flex-col gap-1">
            <span class="text-sm font-medium">
              {{ t('settings.display.label') }}
            </span>
            <span class="text-sm leading-relaxed text-muted-foreground">
              {{ t('settings.display.hint') }}
            </span>
          </div>
          <CurrencySwitch class="self-start" data-testid="settings-display-currency" />
        </div>

        <div class="border-t border-border pt-6 md:pt-5">
          <RouterLink
            to="/settings/currencies"
            data-testid="settings-currencies"
            class="flex min-h-11 items-center justify-between gap-4 rounded-lg outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span>
              <span class="block text-sm font-medium">{{ t('currencies.title') }}</span>
              <span class="mt-1 block text-sm leading-relaxed text-muted-foreground">{{
                t('currencies.settingsHint')
              }}</span>
            </span>
            <span class="text-muted-foreground" aria-hidden="true">→</span>
          </RouterLink>
        </div>

        <div class="border-t border-border pt-6 md:pt-5">
          <RouterLink
            to="/settings/rates"
            data-testid="settings-rates"
            class="flex min-h-11 items-center justify-between gap-4 rounded-lg outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span>
              <span class="block text-sm font-medium">{{ t('settings.rates.label') }}</span>
              <span class="mt-1 block text-sm leading-relaxed text-muted-foreground">{{
                t('settings.rates.hint')
              }}</span>
            </span>
            <span class="text-muted-foreground" aria-hidden="true">→</span>
          </RouterLink>
        </div>

        <div class="border-t border-border pt-6 md:pt-5">
          <RouterLink
            to="/start"
            data-testid="settings-first-run"
            class="flex min-h-11 items-center justify-between gap-4 rounded-lg outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span>
              <span class="block text-sm font-medium">{{ t('settings.firstRun.label') }}</span>
              <span class="mt-1 block text-sm leading-relaxed text-muted-foreground">{{
                t('settings.firstRun.hint')
              }}</span>
            </span>
            <span class="text-muted-foreground" aria-hidden="true">→</span>
          </RouterLink>
        </div>

        <!--
          What keeps the money private stands together, last before the way out:
          this row and the screen lock below it. The choice is the same one as
          the eye on Home. The switch is small; its row takes the
          tap.
        -->
        <div class="border-t border-border pt-6 md:pt-5">
          <div
            class="flex min-h-11 cursor-pointer items-center justify-between gap-4"
            @click="hideAmounts(!hideSaved)"
          >
            <span>
              <span id="hide-amounts-label" class="block text-sm font-medium">{{
                t('privacy.setting')
              }}</span>
              <span
                id="hide-amounts-hint"
                class="mt-1 block text-sm leading-relaxed text-muted-foreground"
                >{{ t('privacy.settingHint') }}
                <span
                  v-if="tabOnly || (hideSaved && !amountsHidden)"
                  class="mt-1 block text-ink"
                  data-testid="settings-amounts-now"
                  >{{ t(tabOnly ? 'privacy.tabOnly' : 'privacy.shownHere') }}</span
                ></span
              >
            </span>
            <Switch
              :model-value="hideSaved"
              aria-labelledby="hide-amounts-label"
              aria-describedby="hide-amounts-hint"
              data-testid="settings-hide-amounts"
              @click.stop
              @update:model-value="hideAmounts"
            />
          </div>
        </div>

        <div class="border-t border-border pt-6 md:pt-5">
          <RouterLink
            to="/settings/lock"
            data-testid="settings-lock"
            class="flex min-h-11 items-center justify-between gap-4 rounded-lg outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span>
              <span class="block text-sm font-medium">{{ t('lockSettings.row') }}</span>
              <span v-if="lockStatus" class="mt-1 block text-sm text-muted-foreground">{{
                t(`lockSettings.status.${lockStatus}`)
              }}</span>
            </span>
            <span class="text-muted-foreground" aria-hidden="true">→</span>
          </RouterLink>
        </div>

        <div class="border-t border-border pt-6 md:pt-5">
          <Button
            variant="outline"
            type="button"
            class="h-11"
            :disabled="signingOut"
            data-testid="settings-sign-out"
            @click="askToSignOut"
          >
            {{ t('settings.signOut') }}
          </Button>
        </div>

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
      </div>
    </template>
  </section>
</template>
