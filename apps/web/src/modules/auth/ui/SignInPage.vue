<script setup lang="ts">
/**
 * The one page a signed-out person can reach. Two ways in, one of which needs
 * no password at all; the screen keeps its own submit state because nothing is
 * cached here and nothing is worth a query.
 *
 * Visually it is the ledger's title page: paper, one rule, the wordmark set in
 * the amount lockup's own type, and the accent spent on exactly one control.
 */
import { computed, inject, onMounted, ref, useTemplateRef, watch } from 'vue';
import { useEventListener } from '@vueuse/core';
import { useI18n } from 'vue-i18n';
import { TELL_AFTER } from '@/shared/api/read-time';
import { useSlow } from '@/shared/api/use-slow';
import { useRoute, useRouter } from 'vue-router';
import { Button, Input } from '@magermoney/ui';
import { PIN_RESET_KEY } from '../application/pin-reset';
import { useOnlyHere } from '../application/use-only-here';
import { useParkedWrites } from '../application/use-parked-writes';
import { useSession } from '../application/use-session';
import { safeRedirect } from '../domain/redirect';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const session = useSession();

/*
 * After a lapse the person did not choose to be here, so the page says why,
 * and that signing in brings them back. The writes waiting on the device are
 * said whenever there are any, lapse or cold start: they are the reason to
 * sign in to the same account rather than another, which would drop them.
 */
const lapsed = session.lapsed;
const parked = useParkedWrites();
const onlyHere = useOnlyHere(parked);

/*
 * A lapse replaces the screen without the person asking, and the control that
 * had focus went with it. Focus on the heading, so a screen reader says where
 * they are now instead of nothing.
 */
const heading = useTemplateRef<HTMLHeadingElement>('heading');
onMounted(() => {
  if (lapsed.value) heading.value?.focus({ preventScroll: true });
});

/** Where the guard wanted to go. It rides along so the round trip ends there. */
const redirect = computed(() => safeRedirect(route.query.redirect));
/** Set while this sign-in is for a forgotten PIN (`createPinReset`). Rides along the same way. */
const resetId = computed(() =>
  typeof route.query.reset === 'string' ? route.query.reset : undefined,
);

const email = ref('');
const pending = ref(false);
/** Until the page is left for Google. One that is come back to with Back is as it was left, and has to be free again. */
const opening = ref(false);
useEventListener(window, 'pageshow', () => (opening.value = false));
/** One of the two is on its way, and is not there yet. Each has its own time, from its own press. */
const slowLink = useSlow(() => pending.value);
const slowGoogle = useSlow(() => opening.value);
const slow = computed(() => slowLink.value || slowGoogle.value);
/*
 * They go one at a time: a link asked for on the way to Google would sign in twice. But one
 * that never answers may not shut the other out as well, for there is no third way in.
 */
const silentLink = useSlow(() => pending.value, TELL_AFTER);
const silentGoogle = useSlow(() => opening.value, TELL_AFTER);
watch(silentGoogle, (now) => {
  if (now) opening.value = false;
});
const sent = ref(false);
function linkFailure(reason: Error) {
  const code = 'code' in reason ? reason.code : undefined;
  const status = 'status' in reason ? reason.status : undefined;
  if (status === 429 || code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit')
    return 'limited';
  if (status === 0) return 'offline';
  if (code === 'email_address_invalid') return 'email';
  return 'failed';
}

const error = ref<ReturnType<typeof linkFailure> | 'google' | null>(null);
const errorMessage = computed(() => {
  switch (error.value) {
    case 'google':
      return t('auth.signIn.googleFailed');
    case 'email':
      return t('auth.signIn.invalidEmail');
    case 'limited':
      return t('auth.signIn.linkLimited');
    case 'offline':
      return t('auth.signIn.linkOffline');
    case 'failed':
      return t('auth.signIn.linkFailed');
    default:
      return '';
  }
});

/** The person came for a forgotten PIN and may think better of it. */
const pinReset = inject(PIN_RESET_KEY, null);
const kept = ref(false);
async function keepPin(): Promise<void> {
  const cancelling = pinReset?.cancel(resetId.value);
  // The address first: without a number no sign-in removes a lock, whatever the
  // device answers. A letter already sent has the number, so its page goes too.
  const query = { ...route.query };
  delete query.reset;
  sent.value = false;
  await router.replace({ query });
  heading.value?.focus({ preventScroll: true });
  kept.value = !!(await cancelling)?.isOk();
}

const canSend = computed(
  () => /.+@.+\..+/.test(email.value.trim()) && !pending.value && !opening.value,
);
const canOpen = computed(() => !opening.value && (!pending.value || silentLink.value));

async function sendLink(): Promise<void> {
  if (!canSend.value) return;
  pending.value = true;
  error.value = null;
  const address = email.value.trim();
  const result = await session.signInWithMagicLink(address, redirect.value, resetId.value);
  pending.value = false;
  result.match(
    () => {
      sent.value = true;
    },
    (reason) => {
      const failure = linkFailure(reason);
      if (failure !== 'email' || email.value.trim() === address) error.value = failure;
    },
  );
}

async function google(): Promise<void> {
  if (!canOpen.value) return;
  error.value = null;
  opening.value = true;
  const keepsTab = onlyHere.value;
  try {
    await session.signInWithGoogle(redirect.value, keepsTab, resetId.value);
    /* It has a window of its own by now, and nothing will tell this one how it went. */
    if (keepsTab) opening.value = false;
  } catch {
    opening.value = false;
    error.value = 'google';
  }
}
</script>

<template>
  <div class="mx-auto flex w-full max-w-sm flex-col justify-center py-10 md:py-16">
    <p class="font-mono text-xs uppercase tracking-[0.08em] text-muted-foreground">
      {{ t('app.name') }}
    </p>
    <h1
      ref="heading"
      tabindex="-1"
      class="mt-3 text-[32px] font-semibold leading-[1.1] tracking-[-0.01em] outline-none"
    >
      {{
        resetId
          ? t('auth.signIn.resetTitle')
          : lapsed
            ? t('auth.signIn.lapsedTitle')
            : t('auth.signIn.title')
      }}
    </h1>
    <p class="mt-2 text-sm leading-relaxed text-muted-foreground">
      {{
        resetId
          ? t('auth.signIn.reset')
          : lapsed
            ? t('auth.signIn.lapsedSubtitle')
            : t('auth.signIn.subtitle')
      }}
    </p>
    <p v-if="kept" role="status" class="mt-4 text-sm leading-relaxed" data-testid="pin-kept">
      {{ t('auth.signIn.pinKept') }}
    </p>
    <!--
      A note in the margin, not an alert: nothing went wrong with these writes,
      even when this tab is the only place that has them.
      No colour of its own, so the one accent stays on the way in.
    -->
    <p
      v-if="parked > 0"
      role="status"
      data-testid="parked"
      class="mt-6 border-s-2 border-border ps-3 text-sm leading-relaxed"
    >
      <span class="font-medium tabular-nums">{{
        t(onlyHere ? 'auth.signIn.onlyHere' : 'auth.signIn.parked', { n: parked }, parked)
      }}</span>
      <!-- The space is real text, so a screen reader does not run the two sentences together. -->
      <span class="text-muted-foreground">{{
        ` ${onlyHere ? t('auth.signIn.onlyHereHint') : t('auth.signIn.parkedHint', parked)}`
      }}</span>
    </p>

    <template v-if="sent">
      <div class="mt-8 border-t border-border pt-6">
        <h2 class="text-base font-medium">
          {{ t('auth.signIn.sentTitle') }}
        </h2>
        <p class="mt-2 text-sm leading-relaxed text-muted-foreground">
          {{ t('auth.signIn.sentBody', { email }) }}
        </p>
        <!-- An installed app and the browser keep their sign-ins apart. -->
        <p class="mt-2 text-sm leading-relaxed text-muted-foreground">
          {{ t('auth.signIn.sentSameBrowser') }}
        </p>
        <Button
          variant="link"
          type="button"
          class="mt-4 h-auto min-h-11 px-0 text-start whitespace-normal"
          @click="sent = false"
        >
          {{ t('auth.signIn.useAnother') }}
        </Button>
      </div>
    </template>

    <template v-else>
      <Button
        variant="outline"
        type="button"
        class="mt-8 h-11 w-full gap-2"
        :disabled="!canOpen"
        :pending="opening"
        :pending-label="t('pending.opening')"
        data-testid="sign-in-google"
        @click="google"
      >
        <svg viewBox="0 0 18 18" class="size-4" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z"
          />
          <path
            fill="#34A853"
            d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z"
          />
          <path
            fill="#FBBC05"
            d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.96H.96a9 9 0 0 0 0 8.08l3.01-2.32Z"
          />
          <path
            fill="#EA4335"
            d="M9 3.58c1.32 0 2.5.46 3.44 1.35l2.58-2.58C13.46.9 11.43 0 9 0A9 9 0 0 0 .96 4.96l3.01 2.32C4.68 5.16 6.66 3.58 9 3.58Z"
          />
        </svg>
        {{ t('auth.signIn.google') }}
      </Button>

      <div class="my-6 flex items-center gap-3">
        <span class="h-px flex-1 bg-border" />
        <span class="font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
          {{ t('auth.signIn.or') }}
        </span>
        <span class="h-px flex-1 bg-border" />
      </div>

      <form class="flex flex-col gap-2" novalidate @submit.prevent="sendLink">
        <label for="email" class="text-sm font-medium">
          {{ t('auth.signIn.emailLabel') }}
        </label>
        <Input
          id="email"
          v-model="email"
          type="email"
          name="email"
          autocomplete="email"
          inputmode="email"
          class="h-11"
          :placeholder="t('auth.signIn.emailPlaceholder')"
          :aria-invalid="error === 'email' ? true : undefined"
          :aria-describedby="error === 'email' ? 'email-error' : undefined"
          @input="error === 'email' && (error = null)"
        />
        <p
          v-if="error"
          :id="error === 'email' ? 'email-error' : undefined"
          role="alert"
          class="text-sm text-destructive"
        >
          {{ errorMessage }}
        </p>
        <Button
          type="submit"
          class="mt-2 h-11 w-full"
          :disabled="!canSend"
          :pending="pending"
          :pending-label="t('pending.sending')"
          data-testid="sign-in-send"
        >
          {{ t('auth.signIn.send') }}
        </Button>
        <p
          role="status"
          class="text-center text-sm text-muted-foreground empty:-mt-2"
          data-testid="sign-in-slow"
        >
          {{ slow ? t('pending.slow') : '' }}
        </p>
      </form>
    </template>

    <Button
      v-if="resetId"
      variant="ghost"
      type="button"
      class="mt-4 h-auto min-h-11 w-full whitespace-normal"
      data-testid="keep-pin"
      @click="keepPin"
    >
      {{ t('auth.signIn.keepPin') }}
    </Button>
  </div>
</template>
