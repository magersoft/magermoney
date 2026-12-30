<script setup lang="ts">
/**
 * The top bar: the way back on the left, the screen's name in the middle, the
 * screen's one action on the right — and nothing the screen did not ask for.
 *
 * The middle holds two different things at two widths, because at those two
 * widths it answers two different questions. On a phone it says which screen
 * you are on, the way a pushed screen does on iOS; the wordmark is not worth a
 * line there, and the tab links live in the pill at the bottom. A wide window
 * has room for the sections themselves, so it gets the wordmark and the tab
 * links and lets the screen's own heading name the screen.
 *
 * Both corners are a word in the accent colour and nothing else: a bar holding
 * one thing per side does not need a filled shape to say which one it is, and
 * a disc with a glyph in it turns a sentence into furniture. The way back says
 * "Back" rather than drawing a lone chevron — a chevron is a hint, and the one
 * control everybody reaches for should not have to be guessed at.
 *
 * Where the bar is narrow for its text something has to give, and nothing is
 * ever cut or laid over something else. The action gives first: its word goes
 * and the glyph the screen declared stands in its place, under the same name.
 * Then the title takes a line of its own, under the bar: that line goes away
 * with the page, and only the buttons stay. Both steps are measured in `rem`
 * against the bar, so a small phone and a large text ask the same question.
 *
 * What a form is sent with stands here too and stays a word at every width: a
 * glyph for «Save» is a guess, and it is the one thing the screen is open for. So
 * there the title gives way first, and in the largest text the word of the way back.
 *
 * A wide window with large text is narrow in the same sense, and there the menu gives
 * way to the action: the wordmark goes and the links take a line of their own. Over a
 * form they go too: the way back leads to them, and the screen is short enough.
 *
 * The left corner belongs to the way back whenever there is one. Where there
 * is not — a tab's own screen — the `lead` slot fills it, and the composition
 * root puts the person there, because `shared/` may not reach into a module to
 * fetch them.
 *
 * A bar with nothing on it is not a bar. Where there is no way back, no title
 * and no action — the home screen — it is not rendered on a phone rather than
 * drawn empty. The lead does not count towards that: a bar holding nothing but
 * a face is still a bar holding nothing. A wide window still gets it, because
 * the tab links live in it.
 */
import { computed, onBeforeUnmount, onMounted, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { ChevronLeftIcon } from '@lucide/vue';
import { Button, PendingRing } from '@magermoney/ui';
import { doubleTapGuard } from '@/shared/layout/double-tap';
import { backShown, backTarget, isCurrent, NAV } from '@/shared/layout/nav';
import { fitsBar, type PageAction } from '@/shared/layout/page-bar';

const { action, title } = defineProps<{ action: PageAction | null; title: string | null }>();

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

const wayBack = computed(() => backShown(route.path));
/** Nothing to hold at phone width, where the wordmark and the links are hidden. */
const bare = computed(() => wayBack.value === 'never' && !action && !title);

/*
 * How tall the bar is, for what must not end up under it: `scroll-padding` in
 * `styles/index.css`. Measured, because a long title takes the lines it needs
 * and makes it taller.
 */
const bar = useTemplateRef<HTMLElement>('bar');
const root = document.documentElement;
let watched: ResizeObserver | undefined;
onMounted(() => {
  watched = new ResizeObserver(() =>
    root.style.setProperty('--top-bar', `${bar.value?.offsetHeight ?? 0}px`),
  );
  if (bar.value) watched.observe(bar.value);
});
onBeforeUnmount(() => {
  watched?.disconnect();
  root.style.removeProperty('--top-bar');
});

/**
 * `router.back()` needs somewhere to go back to. A screen opened from a link,
 * a notification or a reloaded tab has nothing behind it, and stepping into
 * whatever the browser was showing before this app is not "back" — so those
 * land on the section that owns the screen instead, in the place of the screen
 * they leave: added on top of it, that section's own "back" would lead down
 * again.
 */
function goBack(): void {
  if (router.options.history.state.back) router.back();
  else void router.replace(backTarget(route.path));
}

/*
 * Back, a title and a word are what makes a small phone's bar narrow. Without
 * either of the first two the word stands until the text itself is large: a
 * word says more than a glyph, and "Add" drawn as a plus would sit one line
 * above the navigation's own plus, which does something else.
 */
const narrow = computed(() =>
  action?.iconOnly
    ? { word: 'sr-only', glyph: 'block!', around: 'size-9' }
    : title && wayBack.value !== 'never'
      ? {
          word: '@max-[22rem]/bar:hidden',
          glyph: '@max-[22rem]/bar:block',
          around: '@max-[22rem]/bar:size-9',
        }
      : {
          word: '@max-[18rem]/bar:hidden',
          glyph: '@max-[18rem]/bar:block',
          around: '@max-[18rem]/bar:size-9',
        },
);
// Size by the bar, independently of when the Save button or the font arrives.
// Keep a word together unless the whole line is too narrow for that word.
const titleSize = computed(() => title && !fitsBar(title) && '@max-[24rem]/bar:text-[1rem]');
const words = computed(() => title?.split(' '));

/** Where the title leaves the bar for the line under it. */
const titled = computed(() =>
  action?.form
    ? {
        // Leave room for the fallback font while the button and the typeface arrive.
        row: 'transition-none @max-[24rem]/bar:gap-x-1 max-md:@max-[22rem]/bar:flex max-md:@max-[13rem]/bar:px-[16px]',
        beside: 'max-md:@max-[22rem]/bar:hidden',
        under: '@max-[22rem]/bar:block',
      }
    : {
        row: 'max-md:@max-[18rem]/bar:flex',
        beside: 'max-md:@max-[18rem]/bar:hidden',
        under: '@max-[18rem]/bar:block',
      },
);

/*
 * «Edit» opens a form whose «Save» comes to the same place, and a saved form gives
 * way to «Edit». The second tap of two in that place was meant for neither.
 * The whole bar hears them: while a save is in flight its button hears nothing, and
 * the tap after that would look like the first one. The way back is its own.
 */
const guardTap = doubleTapGuard((event) =>
  (event.target as Element).closest('[data-testid="nav-back"], a') ? null : route.path,
);
onMounted(() => bar.value?.addEventListener('click', guardTap, true));
</script>

<template>
  <header
    ref="bar"
    class="@container/bar sticky top-(--view-top,0px) z-20 border-b border-border bg-background"
    :class="bare ? 'hidden md:block' : ''"
    style="padding-top: env(safe-area-inset-top)"
  >
    <!--
      Three places on a phone, and the outer two are equal while they can be: the
      title then stands in the middle of the bar, not of whatever the corners
      left. Pinned there it used to run under them; here it moves aside instead.
    -->
    <div
      class="mx-auto grid min-h-14 w-full max-w-6xl grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] items-center gap-x-2 px-4 md:flex md:px-6"
      :class="[titled.row, 'md:@max-[44rem]/bar:flex-wrap']"
    >
      <Button
        v-if="wayBack !== 'never'"
        variant="ghost"
        size="sm"
        type="button"
        class="col-start-1 -ms-2 min-h-11 shrink-0 gap-0.5 justify-self-start rounded-full ps-1 pe-3 text-[0.9375rem] font-medium text-accent-foreground hover:bg-accent/10 hover:text-accent-foreground"
        :class="[
          wayBack === 'phone' && 'md:hidden',
          action?.form && 'max-md:@max-[13rem]/bar:pe-1',
        ]"
        data-testid="nav-back"
        @click="goBack"
      >
        <ChevronLeftIcon :size="22" aria-hidden="true" />
        <span :class="action?.form && 'max-md:@max-[13rem]/bar:sr-only'">{{
          t('action.back')
        }}</span>
      </Button>

      <!--
        Two things in one corner would make neither of them the obvious one, so
        this is the way back's place first and the person's only when there is
        no way back.
      -->
      <slot v-else name="lead" />

      <!--
        Whole at every width: half a title behind an ellipsis names nothing.
        Where the bar is narrow the same words stand under it instead.
      -->
      <h2
        v-if="title && $slots.currency"
        :class="[titled.beside, titleSize]"
        class="col-start-2 min-w-0 text-center text-[1.0625rem] leading-[1.2rem] font-semibold tracking-[-0.01em] text-balance wrap-anywhere md:me-auto"
      >
        <slot name="currency" :title="title" testid="page-title" />
      </h2>
      <h2
        v-else-if="title"
        class="col-start-2 min-w-0 py-1.5 text-center text-[1.0625rem] leading-tight font-semibold tracking-[-0.01em] text-balance hyphens-auto wrap-anywhere transition-none md:hidden"
        :class="[titled.beside, titleSize]"
        data-testid="page-title"
      >
        <template v-for="(word, i) in words" :key="i">
          {{ i ? ' ' : '' }}<span class="inline-block max-w-full transition-none">{{ word }}</span>
        </template>
      </h2>

      <!-- The wordmark goes home, but it is not a tab: the Home tab is what says where you are. -->
      <RouterLink v-if="!$slots.currency" v-slot="{ href, navigate }" to="/" custom>
        <a
          :href="href"
          class="me-4 hidden text-base font-semibold outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring md:inline md:@max-[44rem]/bar:hidden"
          @click="navigate"
        >
          {{ t('app.name') }}
        </a>
      </RouterLink>

      <nav
        class="hidden gap-x-4 gap-y-2 md:flex"
        :class="[
          action?.form
            ? 'md:@max-[44rem]/bar:hidden'
            : 'md:@max-[44rem]/bar:order-last md:@max-[44rem]/bar:basis-full md:@max-[44rem]/bar:flex-wrap',
          (action || wayBack === 'always') && 'md:@max-[44rem]/bar:pb-3',
        ]"
        :aria-label="t('a11y.primaryNav')"
      >
        <RouterLink
          v-for="item in NAV"
          :key="item.to"
          v-slot="{ href, navigate }"
          :to="item.to"
          custom
        >
          <a
            :href="href"
            :aria-current="isCurrent(item, route.path) ? 'page' : undefined"
            class="text-sm outline-offset-4 transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-ring"
            :class="
              isCurrent(item, route.path)
                ? 'text-accent-foreground'
                : 'text-muted-foreground hover:text-foreground'
            "
            @click="navigate"
          >
            {{ t(item.label) }}
          </a>
        </RouterLink>
      </nav>

      <!--
        A running action says so where it was pressed: the ring and «Saving…» stand
        over the word, a size smaller, so that the room of the word is enough and the
        bar does not shuffle while the save is in flight. Where the glyph stands for
        the word, it stays and the ring goes around it.
      -->
      <Button
        v-if="action"
        variant="ghost"
        size="sm"
        :type="action.form ? 'submit' : 'button'"
        :form="action.form"
        class="relative col-start-3 -me-2 ms-auto min-h-11 min-w-11 shrink-0 justify-self-end rounded-full px-3 text-[0.9375rem] font-medium text-accent-foreground hover:bg-accent/10 hover:text-accent-foreground disabled:text-muted-foreground disabled:opacity-100"
        :class="action.form && 'font-semibold'"
        :aria-label="action.ariaLabel ?? action.label"
        :disabled="action.disabled"
        :pending="action.pending"
        :pending-label="action.pendingLabel"
        :aria-describedby="action.describedBy"
        :data-testid="action.testid ?? 'page-action'"
        @click="action.onSelect?.()"
      >
        <template #pending>
          <span
            class="flex items-center gap-[0.3em] text-[0.8125rem]"
            data-testid="page-action-pending"
          >
            <PendingRing :class="action.icon && narrow.around" />
            <span :class="action.icon ? narrow.word : ''">{{ action.pendingLabel }}</span>
          </span>
          <component
            :is="action.icon"
            v-if="action.icon"
            class="absolute hidden size-5"
            :class="narrow.glyph"
            aria-hidden="true"
          />
        </template>
        <span class="grid justify-items-center" data-slot="page-action-word">
          <component
            :is="action.icon"
            v-if="action.icon"
            :size="20"
            class="hidden size-5"
            :class="narrow.glyph"
            aria-hidden="true"
            data-testid="page-action-icon"
          />
          <span :class="action.icon ? narrow.word : ''">{{ action.label }}</span>
          <!-- Room for the longer of the two words from the start. -->
          <span
            v-if="action.pendingLabel"
            aria-hidden="true"
            class="invisible h-0 overflow-clip text-[0.8125rem] after:content-[attr(data-words)]"
            :class="action.icon ? narrow.word : ''"
            :data-words="action.pendingLabel"
          />
        </span>
      </Button>
    </div>
  </header>
  <!-- The line keeps its height when a name replaces the longer placeholder.
       The currency uses one rem of the padding, so the profile can arrive later too.
       Its sides are in pixels: with twice the text they would take a quarter of a small phone. -->
  <div v-if="title" class="@container/bar md:hidden">
    <h2
      class="hidden min-h-[2.875rem] px-[12px] text-center text-[1.0625rem] leading-[1.375rem] font-semibold tracking-[-0.01em] text-balance hyphens-auto wrap-anywhere transition-none"
      :class="[titled.under, titleSize, $slots.currency ? 'py-1' : 'py-3']"
      :data-testid="$slots.currency ? undefined : 'page-title-under'"
    >
      <slot v-if="$slots.currency" name="currency" :title="title" testid="page-title-under" />
      <template v-else>
        <template v-for="(word, i) in words" :key="i">
          {{ i ? ' ' : '' }}<span class="inline-block max-w-full transition-none">{{ word }}</span>
        </template>
      </template>
    </h2>
  </div>
</template>
