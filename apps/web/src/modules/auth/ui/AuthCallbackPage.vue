<script setup lang="ts">
/**
 * Where the magic link and the OAuth redirect land. It exchanges the code for a
 * session and leaves immediately; the only thing worth rendering is the failure,
 * because an expired link is the one outcome the person has to act on.
 */
import { inject, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { useQueryClient } from '@tanstack/vue-query';
import { Button } from '@magermoney/ui';
import { CACHE_OWNER_KEY } from '@/shared/api/cache-owner';
import { safeRedirect } from '../domain/redirect';
import { exchangeCallback } from '../application/exchange-callback';
import { PIN_RESET_KEY } from '../application/pin-reset';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

const failed = ref(false);
const pinReset = inject(PIN_RESET_KEY, null);
const cache = useQueryClient();

onMounted(async () => {
  const url = new URL(location.href);
  const resetId = url.searchParams.get('reset');
  // Asked first: the new session claims the cache as it arrives.
  const previous = cache.getQueryData<string>(CACHE_OWNER_KEY);
  const result = await exchangeCallback(url);
  if (result.isErr()) {
    if (resetId) void pinReset?.cancel(resetId);
    failed.value = true;
    return;
  }
  // Not awaited: the lock stays shut until the device has answered, and the
  // gate shows how that went (`state`), so a stalled disk cannot hold this page.
  void pinReset?.settle(resetId, result.value);
  // The address is a screen of whoever the lapse took from it. Someone else starts at home (ADR 0017).
  const theirs = !previous || !result.value || previous === result.value.owner;
  await router.replace((theirs && safeRedirect(route.query.redirect)) || '/');
});
</script>

<template>
  <div class="mx-auto flex w-full max-w-sm flex-col justify-center py-16">
    <template v-if="failed">
      <h1 class="text-2xl font-semibold tracking-[-0.01em]">
        {{ t('auth.callback.failedTitle') }}
      </h1>
      <p class="mt-2 text-sm leading-relaxed text-muted-foreground">
        {{ t('auth.callback.failedBody') }}
      </p>
      <Button type="button" class="mt-6 h-11 w-full" @click="router.replace({ name: 'sign-in' })">
        {{ t('auth.callback.retry') }}
      </Button>
    </template>
    <p v-else class="text-sm text-muted-foreground" role="status">
      {{ t('auth.callback.working') }}
    </p>
  </div>
</template>
