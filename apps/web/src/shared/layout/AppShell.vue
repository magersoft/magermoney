<script setup lang="ts">
/**
 * The app shell: a top bar the whole app is hung from, and — on a phone — the
 * floating pill that replaces it as navigation. It renders chrome only: screens
 * fill the default slot, the desktop "+" fills the named one.
 *
 * Four sections: Home · Accounts · Plan · Settings; Goals joins in phase 4. The
 * list itself lives in `nav.ts`, because both navigations read it.
 *
 * Chrome recedes and amounts carry the contrast (docs/design/direction.md), so
 * the top bar is a hairline-separated surface, labels sit at 11–13px, and the
 * accent marks exactly one thing: where you are.
 *
 * Above every screen sits the `notice` slot: what the composition root has
 * to tell whichever screen is open, such as writes the server refused. Several
 * can be due at once; only the first of them is shown, or on a small phone
 * they would take the screen. A notice marks its root with `data-notice`.
 *
 * The room under the bar that every screen leaves is the `mark` slot: one
 * quiet line that comes and goes without moving anything.
 *
 * The bar's title and its right-hand corner belong to whichever screen is
 * open. The shell opens both here, once, above the `RouterView` — a screen
 * claims them with `usePageTitle` / `usePageAction` and gives them back on the
 * way out.
 */
import { computed, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { useEventListener } from '@vueuse/core';
import AppHeader from '@/shared/layout/AppHeader.vue';
import BottomNav from '@/shared/layout/BottomNav.vue';
import { doubleTapGuard } from '@/shared/layout/double-tap';
import { useNoticeEdge } from '@/shared/layout/notice-edge';
import { providePageBar } from '@/shared/layout/page-bar';
import { useViewEdges } from '@/shared/layout/view-edges';

const emit = defineEmits<{ quick: [] }>();

const { t } = useI18n();
const route = useRoute();

/*
 * How wide the screen's column is. A form or a list reads best at 48rem; a
 * screen that carries a scene (`meta.wide`) takes the header's full width. The
 * header itself never changes, so its links stay put from screen to screen.
 */
const page = computed(() => (route.meta.wide ? '72rem' : '48rem'));

const bar = providePageBar();
// A lazy screen has not claimed its title yet. Reserve its bar from the first frame.
const title = computed(
  () =>
    bar.title.value ??
    (route.meta.displayCurrency && typeof route.meta.title === 'string'
      ? t(route.meta.title)
      : null),
);
const heldBy = computed(() => bar.action.value?.heldBy);
useViewEdges();
useNoticeEdge(useTemplateRef<HTMLElement>('notices'));

/*
 * The button that writes a sheet down stands where the "+" is, and with no
 * connection the sheet is gone at once: the second tap of two would open an empty
 * one, as if what was typed had been lost. A sheet is not inside the shell, so the
 * clicks are looked at from the document. On a short phone the purchase
 * close button also lands on top of the profile link.
 */
const guardTap = doubleTapGuard(({ target }) => {
  if (!(target instanceof Element)) return null;
  if (
    target.closest(
      '[data-slot="quick-action-confirm"], [data-slot="spend-nav"] [data-slot="quick-action-close"]',
    )
  )
    return 'sheet';
  return target.closest('[data-quick], [data-slot="profile-link"]') ? 'quick' : null;
}, 'quick');
useEventListener(document, 'click', guardTap, { capture: true });
</script>

<template>
  <div class="min-h-dvh bg-background text-foreground" :style="{ '--page': page }">
    <a
      href="#main"
      class="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-30 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:outline-2 focus:outline-ring"
    >
      {{ t('a11y.skipToContent') }}
    </a>

    <AppHeader :action="bar.action.value" :title="title">
      <template v-if="$slots.currency" #currency="heading">
        <slot
          name="currency"
          v-bind="heading"
          :note="bar.title.value ? bar.currencyNote.value : '…'"
        />
      </template>
      <template #lead>
        <slot name="lead" />
      </template>
    </AppHeader>

    <!--
      The pill is 64px tall, the "+" rises 20px out of it and it floats 12px
      clear of the safe area: 7rem of padding is what keeps the last row of a
      screen readable instead of tucked under the navigation.
    -->
    <main
      id="main"
      tabindex="-1"
      class="mx-auto w-full max-w-(--page) px-4 pb-[calc(env(safe-area-inset-bottom)+7rem)] [--rise:1.5rem] has-[[data-notice]]:[--rise:0rem] md:px-6 md:pb-12"
    >
      <!--
        The padding above the screen is this line's own height, so the screen
        stands where it stood with the line empty or not. It stays under the bar
        while the page goes by, and what is under it can still be pressed. With
        large text on a phone it takes two lines, too much to hold on to: narrower
        than 18rem it goes with the page. All but why the button in the bar is held,
        where the screen has no room to say it at length: that is one short line, it is
        there at once, and it stays.
      -->
      <div
        class="pointer-events-none sticky z-11 -mx-4 min-h-6 has-[[data-mark]]:bg-background md:-mx-6"
        :class="
          heldBy
            ? 'top-[calc(var(--view-top,0px)+var(--top-bar,0px))]'
            : 'top-[calc(var(--view-top,0px)+var(--top-bar,0px)-max(0px,(18rem-100vw)*99))]'
        "
        data-testid="shell-mark"
      >
        <!-- For the eye: the button is described by the whole of it already. -->
        <p
          v-if="heldBy"
          class="min-h-6 bg-background px-2 py-1 text-center text-xs leading-4 text-muted-foreground"
          aria-hidden="true"
          data-testid="held-by"
        >
          {{ heldBy }}
        </p>
        <div :class="heldBy && 'hidden'">
          <slot name="mark" />
        </div>
      </div>
      <!--
        Above the list of accounts, whose pane reaches up here. An account's card
        climbs to the bar by `--rise`, and there is nowhere to climb past a notice.
      -->
      <div
        ref="notices"
        class="relative z-1 [&>[data-notice]~[data-notice]]:hidden"
        data-testid="notices"
      >
        <slot name="notice" />
      </div>
      <slot />
    </main>

    <!-- The phone reaches the quick actions through the pill's "+"; this is the wide window's. -->
    <div
      data-quick
      class="fixed right-[max(1rem,calc(50%-var(--page)/2+1.5rem))] bottom-8 z-20 hidden md:block"
    >
      <slot name="fab" />
    </div>

    <BottomNav @quick="emit('quick')" />
  </div>
</template>
