<script setup lang="ts">
/**
 * Closing a month (spec §Close): two steps on one route, the balances and then
 * the result. The step lives in the URL (`?step=result`), so the back button
 * walks the steps; the balances recorded on the first reach the second
 * through the accounts list, and nothing is copied between them.
 *
 * `?retake=<id>` opens the same two steps for the latest closed month while it
 * can still be retaken (`retakeableSnapshot`, the rule the API applies): the
 * comment is the reason and is required, and the action says "Переснять".
 *
 * The way on stands at the foot of each step, not in the bar: a step is read to
 * its end before it is left, and a word in the corner, «Закрыть», read as a way
 * out. The button that closes names the month, and the line over it says what
 * that keeps and until when it can be taken back.
 *
 * No toast says that the month is closed: the month's own screen opens on
 * exactly that, and a toast would lie over it.
 *
 * Closing is online only (ADR 0012). The action is held back with no
 * connection, and the second step says why. A close the server refuses
 * because the month is already closed — on another device, most likely —
 * leaves a notice that stays after the months are fetched again, with the way
 * to Итоги; anything else is said in a toast and the step stays as it was.
 *
 * The month is pinned while the close is on its way: the answer updates the
 * months list before the screen has moved on, and without the pin the screen
 * would flash "nothing to close" on its way out.
 */
import {
  computed,
  nextTick,
  onMounted,
  onScopeDispose,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router';
import { Motion } from 'motion-v';
import type { SnapshotDto } from '@magermoney/contracts';
import {
  compareMonths,
  firstDayOf,
  lastDayOf,
  monthKey,
  monthOf,
  retakeableSnapshot,
  type Snapshot,
  type YearMonth,
} from '@magermoney/domain';
import {
  Button,
  Skeleton,
  SkeletonHead,
  SkeletonRows,
  amountsHidden,
  fadeUp,
  revealFirst,
  useToast,
} from '@magermoney/ui';
import { ACCOUNTS_KEY, useAccounts } from '@/modules/accounts';
import {
  upcomingWords,
  useClosableMonth,
  useCloseMonth,
  useClosePreview,
  useRetake,
  SNAPSHOTS_KEY,
  useSnapshots,
} from '@/modules/snapshots';
import { ApiError } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import { RecordChangedError } from '@/shared/api/edits';
import { SavedBeforeError } from '@/shared/api/idempotency';
import { isTold, tellsLate } from '@/shared/api/late-answers';
import { ChangedElsewhere, useWriteHold } from '@/shared/forms';
import { useOnline } from '@/shared/api/online';
import {
  formatDayAndMonth,
  formatMonthName,
  formatMonthNameStart,
  type DateLocale,
} from '@/shared/dates/format';
import { usePageTitle } from '@/shared/layout/page-bar';
import { prepareEngine } from '@/shared/relief';
import { markJustClosed } from '../application/just-closed';
import CloseBalancesStep from './CloseBalancesStep.vue';
import CloseResultStep from './CloseResultStep.vue';
import RetakenSpends from './RetakenSpends.vue';
import CloseSteps, { type CloseStep } from './CloseSteps.vue';
import { useToday } from '@/shared/dates/today';

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const { toast } = useToast();
const dateLocale = computed(() => locale.value as DateLocale);
const today = useToday();
const online = useOnline();

/** Where a closed month and every other one are read: the Итоги segment. */
const RESULTS: RouteLocationRaw = { name: 'savings', query: { tab: 'results' } };

const step = computed<CloseStep>(() => (route.query.step === 'result' ? 'result' : 'balances'));
const retakeId = computed(() =>
  typeof route.query.retake === 'string' ? route.query.retake : null,
);

const snapshots = useSnapshots();
const { closable, upcoming } = useClosableMonth(snapshots);
const accounts = useAccounts();

/** The Snapshot being retaken, while it still can be. */
const retaking = computed((): Snapshot | null => {
  const id = retakeId.value;
  if (!id) return null;
  const latest = retakeableSnapshot(snapshots.snapshots.value, today.value);
  return latest?.id === id ? latest : null;
});

const pinned = shallowRef<YearMonth | null>(null);
const month = computed(
  () => pinned.value ?? (retakeId.value ? (retaking.value?.month ?? null) : closable.value),
);
const preview = useClosePreview(month);
const {
  state: snapshotsState,
  retry: snapshotsRetry,
  retrying: snapshotsRetrying,
} = useReadRegion({ keys: () => [SNAPSHOTS_KEY] });
const {
  state: accountsState,
  retry: accountsRetry,
  retrying: accountsRetrying,
} = useReadRegion({ keys: () => [ACCOUNTS_KEY] });
const {
  state: previewState,
  retry: previewRetry,
  retrying: previewRetrying,
} = useReadRegion({
  ready: () => preview.preview.value !== null,
  failed: () => preview.isError.value,
});

/** The month a close was refused for because it is already closed. Kept across the refetch that follows. */
const taken = shallowRef<YearMonth | null>(null);

const noAccounts = computed(
  () => !accounts.isLoaded.value || accounts.accounts.value.every((a) => a.archivedAt !== null),
);

type View = 'error' | 'loading' | 'taken' | 'not-retakeable' | 'nothing' | 'first-account' | 'flow';
const view = computed((): View => {
  if (taken.value) return 'taken';
  if (pinned.value) return 'flow';
  if (hasReadProblem(snapshotsState.value)) return 'error';
  if (snapshotsState.value === 'loading') return 'loading';
  if (accounts.isLoaded.value && noAccounts.value) return 'first-account';
  if (retakeId.value) return retaking.value ? 'flow' : 'not-retakeable';
  return closable.value ? 'flow' : 'nothing';
});

const name = (m: YearMonth) => formatMonthName(firstDayOf(m), dateLocale.value);
const nameStart = (m: YearMonth) => formatMonthNameStart(firstDayOf(m), dateLocale.value);
/** Said to who has come by the address, or with a tab left open. */
const opens = computed(() =>
  upcoming.value ? t('close.opens', upcomingWords(upcoming.value, dateLocale.value)) : '',
);

/** "Then": the day the month before was closed, or for an older sheet row without one, its name. */
const previous = computed(() => {
  const m = month.value;
  if (!m) return null;
  return snapshots.snapshots.value.findLast((s) => compareMonths(s.month, m) < 0) ?? null;
});
const beforeLabel = computed(() => {
  const p = previous.value;
  if (!p) return '';
  if (p.takenOn)
    return t('close.result.thenOn', { date: formatDayAndMonth(p.takenOn, dateLocale.value) });
  return t('close.result.thenSheet', { month: nameStart(p.month) });
});

const comment = ref('');
/* A retake opens with the comment the month already has — once, when it is known. */
watch(
  retaking,
  (s) => {
    if (s && comment.value === '') comment.value = s.comment ?? '';
  },
  { immediate: true },
);
const trimmed = computed(() => comment.value.trim());

const closeMonth = useCloseMonth();
const retake = useRetake();
const hold = useWriteHold('month');
/* Left before the answer: it is told where the person is, and does not bring them back. */
let gone = false;
onScopeDispose(() => (gone = true));
const pending = computed(
  () => hold.held.value || closeMonth.isPending.value || retake.isPending.value,
);

const canSubmit = computed(
  () =>
    online.value &&
    preview.preview.value !== null &&
    preview.unpricedPlan.value === null &&
    /* A reason that is off the page is not missed by the button: pressing it asks to show the amounts. */
    (!retakeId.value || trimmed.value !== '' || amountsHidden()),
);

/*
 * Only this refusal means the month is closed. `month_not_closable` says the
 * server will not close it now — its clock or the order of months disagrees —
 * and that goes to a toast, not to "closed on another device".
 */
const ALREADY_CLOSED = 'month_already_closed';

/** Taken again elsewhere since this screen was opened: `ChangedElsewhere` asks what to do about it. */
const changed = shallowRef<RecordChangedError>();
/** The month as it was when the person came to take it again, or as they were last shown it. */
const seen = shallowRef<SnapshotDto>();
watch(
  () => snapshots.dtos.value.find((s) => s.id === retakeId.value),
  (now) => {
    if (seen.value?.id !== now?.id) seen.value = now;
  },
  { immediate: true },
);
function takeOver({ now }: RecordChangedError) {
  seen.value = now as unknown as SnapshotDto;
  void submit();
}
/** The month stays as somebody else has taken it. */
function leaveIt() {
  if (month.value)
    void router.replace({ name: 'month-result', params: { month: monthKey(month.value) } });
}

async function submit() {
  if (!revealFirst()) return;
  const m = month.value;
  if (!m || !canSubmit.value || pending.value) return;
  const letGo = hold.take();
  if (!letGo) return;
  pinned.value = m;
  changed.value = undefined;
  const tell = tellsLate('month');
  try {
    if (retaking.value && seen.value) {
      await retake.retake(seen.value, trimmed.value);
      if (gone) return tell();
      toast.success(t('close.retaken', { month: nameStart(m) }));
    } else {
      const closed = await closeMonth.close({ month: m, comment: trimmed.value || null });
      if (gone) return tell(undefined, closed);
      if (!isTold(closed)) markJustClosed(monthKey(m));
    }
    /* A next screen that did not load is the router's to tell, and not a failed close. */
    await router
      .replace({ name: 'month-result', params: { month: monthKey(m) } })
      .catch(() => undefined);
  } catch (e) {
    letGo();
    if (gone) return tell(e);
    /* Closed by a try whose answer was lost, with the comment it had then. */
    if (e instanceof SavedBeforeError) {
      if (e.same) markJustClosed(monthKey(m));
      else toast(() => t(errorKeyFor(e, 'close.error.title')));
      await router
        .replace({ name: 'month-result', params: { month: monthKey(m) } })
        .catch(() => undefined);
      return;
    }
    pinned.value = null;
    if (e instanceof RecordChangedError) changed.value = e;
    else if (!retakeId.value && e instanceof ApiError && e.code === ALREADY_CLOSED) taken.value = m;
    else hold.told(toast.error(() => t(errorKeyFor(e, 'close.error.title'))));
  }
}

function next() {
  void router.push({ query: { ...route.query, step: 'result' } });
}

usePageTitle(() => {
  const m = month.value;
  /* The bar has room for the month and not much more; the heading says what happens to it. */
  return view.value === 'flow' && m ? nameStart(m) : t('close.screenTitle');
});

/** A close can be taken back until the calendar month it was made in is over. */
const retakeUntil = computed(() =>
  formatDayAndMonth(lastDayOf(monthOf(today.value)), dateLocale.value),
);

/* The month's screen opens with the scene; it is fetched while the comment is written. */
onMounted(() => void prepareEngine());

/*
 * A step is a new place on the same screen: it opens at its top, however far
 * down the last one was left, and focus goes to its heading, so a screen reader
 * names the step and the next Tab lands on its first control. The router keeps
 * the scroll here, as only the query changed. Not on arrival: the screen's own
 * heading takes the focus then.
 */
const stepHeading = useTemplateRef<HTMLElement>('stepHeading');
watch(step, async () => {
  await nextTick();
  window.scrollTo({ top: 0, behavior: 'instant' });
  stepHeading.value?.focus({ preventScroll: true });
});
</script>

<template>
  <section class="flex flex-col gap-5 pb-8">
    <h1 class="sr-only text-2xl font-semibold tracking-[-0.01em] md:not-sr-only">
      {{
        month && view === 'flow'
          ? retakeId
            ? t('close.retakeTitle', { month: name(month) })
            : t('close.title', { month: name(month) })
          : t('close.screenTitle')
      }}
    </h1>

    <div v-if="view === 'error'" data-testid="close-error">
      <ReadProblem
        :state="snapshotsState"
        :title="t('close.error.title')"
        :pending="snapshotsRetrying"
        :action-label="t('close.error.retry')"
        @retry="snapshotsRetry"
      />
    </div>

    <div v-else-if="view === 'loading'" class="flex flex-col gap-3">
      <Skeleton class="mb-7 h-1 w-full rounded-full" aria-hidden="true" />
      <SkeletonRows title :rows="5" />
    </div>

    <div
      v-else-if="view === 'taken' && taken"
      role="status"
      class="mt-6 flex flex-col items-center gap-2 text-center"
      data-testid="close-taken"
    >
      <p class="text-lg font-semibold">
        {{ t('close.taken.title', { month: nameStart(taken) }) }}
      </p>
      <p class="max-w-xs text-sm text-balance text-muted-foreground">
        {{ t('close.taken.body') }}
      </p>
      <Button as-child class="mt-2 min-h-11 rounded-xl px-4">
        <RouterLink :to="RESULTS">
          {{ t('close.toResults') }}
        </RouterLink>
      </Button>
    </div>

    <div
      v-else-if="view === 'first-account'"
      class="mt-6 flex flex-col items-center gap-2 text-center"
    >
      <p class="max-w-xs text-sm text-balance text-muted-foreground">
        {{
          t(
            accounts.accounts.value.length
              ? 'readState.archivedAccountClose'
              : 'readState.firstAccountClose',
          )
        }}
      </p>
      <Button
        as-child
        variant="outline"
        class="mt-2 h-auto min-h-11 max-w-full text-center whitespace-normal rounded-xl px-4"
      >
        <RouterLink :to="{ name: 'account-new' }">
          {{
            t(
              accounts.accounts.value.length
                ? 'accounts.empty.cta'
                : 'readState.firstAccountAction',
            )
          }}
        </RouterLink>
      </Button>
    </div>

    <div
      v-else-if="view === 'nothing' || view === 'not-retakeable'"
      class="mt-6 flex flex-col items-center gap-2 text-center"
      :data-testid="view === 'nothing' ? 'close-nothing' : 'close-not-retakeable'"
    >
      <p class="text-lg font-semibold">
        {{ view === 'nothing' ? t('close.nothing.title') : t('close.notRetakeable.title') }}
      </p>
      <p class="max-w-xs text-sm text-balance text-muted-foreground">
        {{ view === 'nothing' ? opens : t('close.notRetakeable.body') }}
      </p>
      <Button as-child variant="outline" class="mt-2 min-h-11 rounded-xl px-4">
        <RouterLink :to="RESULTS">
          {{ t('close.toResults') }}
        </RouterLink>
      </Button>
    </div>

    <template v-else-if="view === 'flow' && month">
      <CloseSteps :current="step" />

      <Motion :key="step" as="div" class="flex flex-col gap-4" v-bind="fadeUp">
        <h2 ref="stepHeading" tabindex="-1" class="text-base font-medium outline-none">
          {{ step === 'balances' ? t('close.balances.heading') : t('close.result.heading') }}
        </h2>

        <template v-if="step === 'balances'">
          <!-- Accounts that did not come are not "no accounts": that would send the person to add one. -->
          <div v-if="hasReadProblem(accountsState)" data-testid="close-accounts-error">
            <ReadProblem
              :state="accountsState"
              :title="t('close.error.title')"
              :pending="accountsRetrying"
              :action-label="t('close.error.retry')"
              @retry="accountsRetry"
            />
          </div>
          <template v-else-if="accountsState === 'loading'">
            <SkeletonRows :rows="5" />
            <p v-if="!online" role="status" class="text-sm text-muted-foreground">
              {{ t('close.balances.waiting') }}
            </p>
          </template>
          <CloseBalancesStep
            v-else
            :accounts="accounts.accounts.value"
            :since="previous?.takenOn ?? null"
            :retaking="retakeId ? nameStart(month) : null"
          />
        </template>

        <template v-else>
          <div v-if="hasReadProblem(previewState)" data-testid="close-preview-error">
            <ReadProblem
              :state="previewState"
              :title="t('close.error.title')"
              :pending="previewRetrying"
              :action-label="t('close.error.retry')"
              @retry="previewRetry"
            />
          </div>
          <CloseResultStep
            v-else-if="preview.preview.value"
            v-model:comment="comment"
            :preview="preview.preview.value"
            :before="preview.before.value"
            :before-label="beforeLabel"
            :unpriced="preview.unpriced.value"
            :unpriced-plan="preview.unpricedPlan.value"
            :retake="retakeId !== null"
            :online="online"
          />
          <template v-else>
            <SkeletonHead label :lines="2" />
            <SkeletonRows title />
            <p
              v-if="!online"
              role="status"
              class="text-sm text-muted-foreground"
              data-testid="close-offline"
            >
              {{ t('close.result.waiting') }}
            </p>
          </template>
        </template>

        <div class="mt-2 flex flex-col gap-3">
          <Button
            v-if="step === 'balances'"
            size="lg"
            class="h-auto min-h-12 w-full rounded-xl py-3 whitespace-normal wrap-anywhere md:w-72"
            :aria-label="t('close.nextAria')"
            :disabled="noAccounts"
            data-testid="close-next"
            @click="next"
          >
            {{ t('close.next') }}
          </Button>
          <template v-else>
            <p class="text-sm text-ink" data-testid="close-consequence">
              {{
                retakeId
                  ? t('close.consequenceRetake')
                  : t('close.consequence', { until: retakeUntil })
              }}
            </p>
            <RetakenSpends v-if="retaking?.kind === 'closed'" :month="retaking" />
            <Button
              size="lg"
              class="h-auto min-h-12 w-full rounded-xl py-3 whitespace-normal wrap-anywhere md:w-72"
              :disabled="!canSubmit"
              :pending="pending"
              :pending-label="t('pending.closing')"
              data-testid="close-submit"
              @click="submit"
            >
              {{
                retakeId
                  ? t('close.retakeTitle', { month: name(month) })
                  : t('close.title', { month: name(month) })
              }}
            </Button>
          </template>
        </div>
      </Motion>
    </template>
    <ChangedElsewhere :failure="changed" @mine="takeOver" @theirs="leaveIt" />
  </section>
</template>
