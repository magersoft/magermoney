<script setup lang="ts">
/**
 * One goal in full: whether it is on time and what it takes, then how much
 * there is, the year it was put aside in under the line it has to reach, and
 * the accounts it is kept on.
 *
 * Linking is done from this side rather than from the account's screen because
 * the question a person is answering is "what pays for this", not "what is this
 * account for". Shared balances are shown in goal order.
 */
import { computed, ref, watch } from 'vue';
import { PencilIcon } from '@lucide/vue';
import { useI18n } from 'vue-i18n';
import type { GoalDto } from '@magermoney/contracts';
import { ratesKey } from '@/modules/rates';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { CURRENCIES_KEY, useCurrencies } from '@/modules/currencies';
import { formatOwnMoney } from '@/shared/money/format';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import {
  type AmountLocale,
  AmountLockup,
  Button,
  RowGroup,
  SkeletonRows,
  amountsHidden,
  revealFirst,
  untilNextSheet,
  useToast,
} from '@magermoney/ui';
import { ACCOUNTS_KEY, useAccounts, useUpdateAccount } from '@/modules/accounts';
import { RecordChangedError } from '@/shared/api/edits';
import { deleteErrorKeyFor, errorKeyFor, staysFor } from '@/shared/api/error-messages';
import { DeleteQuestion, useDeleteQuestion, useDeletionEnd, useOneWrite } from '@/shared/forms';
import { usePageAction, useRecordTitle, fitsBar } from '@/shared/layout/page-bar';
import { useArchiveGoal } from '../application/use-goal-mutations';
import { links } from '../application/funding';
import { ApiError } from '@/shared/api/client';
import { useShares, linkChange } from './use-shares';
import { formatDay } from '@/shared/dates/format';
import { useGoalProgress } from '../application/use-goal-progress';
import { GOALS_KEY, useGoals } from '../application/use-goals';
import GoalSkeleton from './GoalSkeleton.vue';
import GoalSummary from './GoalSummary.vue';
import LinkAccountSheet from './LinkAccountSheet.vue';

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const { toast } = useToast();
const currencies = useCurrencies();
const scaleOf = (code: string) => currencies.value.find((c) => c.code === code)?.scale;
const amountLocale = computed(() => locale.value as AmountLocale);

const id = computed(() => String(route.params.id));
const { goals, dtos } = useGoals();
const { shares } = useShares();
const { state, retry, retrying } = useReadRegion({
  keys: () => [GOALS_KEY],
  has: () => goal.value !== undefined,
});
const goal = computed(() => goals.value.find((g) => g.id === id.value));
const dto = computed(() => dtos.value.find((g) => g.id === id.value));
const { progress, blocked } = useGoalProgress(goal);
const issue = computed(() => goal.value?.issue ?? (blocked.value ? 'split' : undefined));
const {
  state: ratesState,
  retry: retryRates,
  retrying: ratesRetrying,
} = useReadRegion({
  keys: () => [ratesKey(), CURRENCIES_KEY],
});
const accounts = useAccounts();
const {
  state: fundingState,
  retry: retryFunding,
  retrying: fundingRetrying,
} = useReadRegion({
  keys: () => [ACCOUNTS_KEY],
});
/*
 * The goal, its accounts and the rates are asked for together: the first to come alone would only
 * move the page twice. It is waited for once. What stands on the page asks for the accounts again
 * as it comes, and a page that went away for that would never stop asking.
 */
const arrived = ref(false);
watch(
  () =>
    state.value !== 'loading' &&
    (!goal.value ||
      !!issue.value ||
      !!progress.value ||
      [ratesState.value, fundingState.value].some(hasReadProblem) ||
      ![ratesState.value, fundingState.value].includes('loading')),
  (now) => (arrived.value ||= now),
  { immediate: true, flush: 'sync' },
);
const { update } = useUpdateAccount();
const { archive } = useArchiveGoal();
const writes = useOneWrite();

const linked = computed(() => accounts.accounts.value.filter((a) => links(a).includes(id.value)));
const picking = ref(false);
const question = useDeleteQuestion<GoalDto>();
const missing = computed(() => state.value === 'ready' && !goal.value);

useRecordTitle(
  () => goal.value?.name,
  () => t('goals.detailTitle'),
);
usePageAction(() => ({
  label: t('goals.edit'),
  icon: PencilIcon,
  ariaLabel: t('goals.editNamed', { name: goal.value?.name ?? '' }),
  onSelect: () => void router.push({ name: 'goal-edit', params: { id: id.value } }),
  disabled: !goal.value || writes.busy.value,
  testid: 'goal-edit',
}));

async function release(accountId: string) {
  const account = linked.value.find((a) => a.id === accountId);
  if (writes.busy.value || !account || !revealFirst()) return;
  const send = async () => {
    const outcome = await update(accountId, linkChange(account, id.value), account);
    if (outcome === 'parked') untilNextSheet(toast(t('offline.saved')));
  };
  await writes.run('release', send, {
    failed: (e) =>
      toast.error(() =>
        t(
          e instanceof ApiError && e.code === 'unsupported_goal_links'
            ? 'goals.oldLink'
            : errorKeyFor(e, 'goals.releaseFailed'),
        ),
      ),
  });
}

/**
 * Deleting is archiving underneath: the goal keeps its row, lets go of its
 * accounts in the same write, and no screen shows it again. The person is told
 * only what they will notice — how many accounts come free, or that it is not
 * known: a list that never came is not an empty one.
 */
const deleteBody = computed(() => {
  if (!accounts.isLoaded.value) return t('goals.deleteAccountsUnknown');
  return linked.value.length === 0
    ? t('goals.deleteNoAccounts')
    : t('goals.deleteAccounts', { n: linked.value.length }, linked.value.length);
});

const deletion = useDeletionEnd('goal', () => router.replace({ name: 'savings' }));
async function deleteGoal(record: GoalDto) {
  const named = linked.value.map((a) => a.id);
  const known = accounts.isLoaded.value;
  const ended = {
    done: () => toast.success(t('goals.deleted')),
    failed(e: unknown) {
      const kept = e instanceof RecordChangedError && e.fields.length === 0;
      /* An account it has by now, and the list has not come with it: the same words would be wrong again. */
      const unseen = kept && linked.value.every((a) => named.includes(a.id));
      /* It has come since: they were told that an account would keep it, and now are told how many do. */
      if (kept && !unseen && !known) {
        question.ask(e.now as GoalDto);
        return () => {};
      }
      if (!unseen && question.askAgain(e)) return () => {};
      /* The goal is as they saw it, so nobody has changed it: it is the account that kept it. */
      const key = () =>
        unseen ? 'goals.deleteAccountsUnseen' : deleteErrorKeyFor(e, 'goals.deleteFailed');
      const said = toast.error(() => t(key()), staysFor(key()));
      return () => toast.dismiss(said);
    },
  };
  await writes.run('delete', () => deletion(() => archive(record, named), ended));
}
</script>

<template>
  <section class="flex flex-col gap-5 pb-8">
    <h1
      class="text-lg font-semibold tracking-[-0.01em] wrap-anywhere hyphens-auto md:text-2xl"
      :class="(!arrived || fitsBar(goal?.name ?? '')) && 'sr-only md:not-sr-only'"
    >
      {{ goal?.name ?? t('goals.detailTitle') }}
    </h1>

    <div v-if="hasReadProblem(state)" data-testid="goal-error">
      <ReadProblem
        :state="state"
        :title="t('goals.error.title')"
        :pending="retrying"
        @retry="retry"
      />
    </div>

    <GoalSkeleton v-else-if="state === 'loading' || !arrived" page />

    <p v-else-if="missing" class="text-muted-foreground text-sm" data-testid="goal-missing">
      {{ t('goals.form.missing') }}
    </p>

    <template v-else-if="goal">
      <p v-if="issue && issue !== 'hidden'" role="status" data-testid="goal-unavailable">
        <template v-if="issue === 'split' && blocked && !amountsHidden()">
          {{ t('goals.knownTarget', { amount: formatOwnMoney(goal.target, amountLocale) }) }}
          {{ t('goals.checkGoal') }}
          <RouterLink
            v-if="blocked.id !== goal.id"
            class="underline"
            :to="{ name: 'goal', params: { id: blocked.id } }"
          >
            {{ blocked.name }}
          </RouterLink>
          <span v-else>{{ blocked.name }}</span>
        </template>
        <template v-else>
          {{ t('goals.issue.' + issue) }}
        </template>
      </p>
      <GoalSummary
        v-else-if="!issue"
        :goal="goal"
        :progress="progress"
        :linked="linked"
        :progress-unavailable="hasReadProblem(ratesState) || hasReadProblem(fundingState)"
      />
      <p v-else-if="goal.targetDate" class="text-muted-foreground text-sm">
        {{ t('goals.outlook.by', { date: formatDay(goal.targetDate, amountLocale) }) }}
      </p>
      <ReadProblem
        v-if="hasReadProblem(ratesState) && !hasReadProblem(fundingState)"
        :state="ratesState"
        :title="t('goals.progressFailed')"
        :pending="ratesRetrying"
        @retry="retryRates"
      />

      <section class="flex flex-col gap-2">
        <h2 class="text-sm font-medium">
          {{ t('goals.funding') }}
        </h2>

        <ReadProblem
          v-if="hasReadProblem(fundingState)"
          :state="fundingState"
          :title="t('accounts.error.title')"
          :pending="fundingRetrying"
          @retry="retryFunding"
        />
        <SkeletonRows v-else-if="fundingState === 'loading'" :rows="2" />
        <p
          v-else-if="linked.length === 0"
          class="text-muted-foreground text-sm"
          data-testid="goal-no-accounts"
        >
          {{ t('goals.noAccounts') }}
        </p>

        <RowGroup v-else :aria-label="t('goals.funding')">
          <li v-for="a in linked" :key="a.id" class="min-w-0">
            <!-- The amount is under the name in every row: beside the button only a short one would fit. -->
            <div class="flex min-h-11 flex-wrap items-center gap-x-3 px-4 py-3">
              <div class="flex min-w-0 flex-[1_1_8rem] flex-col gap-0.5">
                <span class="text-sm font-medium wrap-anywhere">{{ a.name }}</span>
                <span
                  v-if="a.balance === null && !amountsHidden()"
                  class="text-muted-foreground text-sm"
                  >{{ t('goals.relief.noBalance') }}</span
                >
                <AmountLockup
                  v-else
                  :amount="a.balance ?? '0'"
                  :code="a.currency"
                  :scale="scaleOf(a.currency)"
                  :locale="amountLocale"
                  class="self-start text-sm"
                />
                <span
                  v-for="line in shares(a)"
                  :key="line.id"
                  class="text-sm wrap-anywhere tabular-nums"
                  data-testid="goal-share"
                  >{{ line.name }} · {{ line.text }}</span
                >
                <span class="text-muted-foreground text-xs">
                  {{ a.bank }}
                  <span v-if="a.archivedAt" :data-testid="`goal-archived-${a.id}`"
                    >· {{ t('goals.inArchive') }}</span
                  >
                </span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                class="-me-2 ms-auto min-h-11 px-2"
                :disabled="writes.busy.value"
                :data-testid="`goal-release-${a.id}`"
                :aria-label="t('goals.releaseNamed', { name: a.name })"
                @click="release(a.id)"
              >
                {{ t('goals.release') }}
              </Button>
            </div>
          </li>
        </RowGroup>

        <div>
          <Button
            variant="outline"
            class="min-h-11 rounded-xl px-4"
            :disabled="writes.busy.value"
            data-testid="goal-link-open"
            @click="picking = true"
          >
            {{ t('goals.link') }}
          </Button>
        </div>
      </section>

      <div class="pt-2">
        <Button
          variant="destructive"
          class="min-h-11 rounded-xl px-4"
          :disabled="writes.busy.value"
          :pending="writes.is('delete')"
          :pending-label="t('pending.deleting')"
          data-testid="goal-delete"
          @click="question.ask(dto)"
        >
          {{ t('goals.delete') }}
        </Button>
      </div>

      <DeleteQuestion
        :question="question"
        :title="t('goals.deleteTitle', { name: question.about.value?.name ?? goal.name })"
        :body="deleteBody"
        :confirm="t('goals.delete')"
        :cancel="t('goals.cancel')"
        :names="dto?.targetRule ? ['targetDate'] : ['targetAmount', 'targetDate']"
        destructive
        :busy="writes.is('delete')"
        testid="goal-delete"
        @confirm="deleteGoal"
      />

      <LinkAccountSheet v-model:open="picking" :goal-id="goal.id" />
    </template>
  </section>
</template>
