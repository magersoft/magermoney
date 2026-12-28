<script setup lang="ts">
/**
 * What the "+" opens. It used to be a menu of three buttons, which put a tap in
 * front of every operation; it is now the sheet itself (reference slide 13),
 * with the kind of operation as a segment inside it, and a balance as the kind
 * it opens on.
 *
 * The sheet writes one operation and nothing else. What is written rarely has
 * its own home: a new income source in Plan → Income, and in the inflow form's
 * source picker.
 *
 * It holds the sheet, never the trigger that is part of the navigation: the
 * pill's "+" writes to `open`, so the sheet is reachable from every screen the
 * navigation is on. The floating button below is the wide window's own trigger,
 * where there is no pill, and it keeps to the two screens about money on hand.
 */
import { computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { Button } from '@magermoney/ui';
import { retryingImport, useLazyComponent } from '@/shared/layout/lazy-component';
import SheetFallback from '@/shared/layout/SheetFallback.vue';

const { t } = useI18n();
const route = useRoute();
/** The sheet's open state belongs to whoever put the trigger on screen. */
const menu = defineModel<boolean>('open', { default: false });
/**
 * The desktop "+" belongs to the screens about money on hand: the dashboard and
 * the accounts. An account is chosen in its list, on the same screen, so the
 * button stays; the forms of an account are screens of their own.
 */
const FAB_PATHS = /^\/(accounts(\/(?!new$)[^/]+)?)?$/;
const showFab = computed(() => FAB_PATHS.test(route.path));

// Warm the form only for an open account. The first tap joins that request or
// retries a failed one. Never mount a fallback while the sheet is closed.
const plan = retryingImport(() => import('@/modules/plan'), 'OperationSheet');
const {
  component: OperationSheet,
  load,
  slow,
  state,
} = useLazyComponent(() => plan().then((m) => m.OperationSheet));
load();
watch(menu, (open) => {
  if (open) load();
});
</script>

<template>
  <Button
    v-if="showFab"
    size="icon-lg"
    class="size-14 rounded-full shadow-lg"
    :aria-label="t('quick.open')"
    data-testid="fab"
    @click="menu = true"
  >
    +
  </Button>

  <OperationSheet v-if="OperationSheet" v-model:open="menu" />
  <SheetFallback
    v-else-if="menu && (state === 'failed' || slow)"
    v-model:open="menu"
    :title="t('quick.types.balance')"
    :state="state === 'failed' ? 'failed' : 'loading'"
  />
</template>
