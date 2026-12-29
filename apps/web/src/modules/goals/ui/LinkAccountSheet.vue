<script setup lang="ts">
/**
 * Choosing which accounts fund a goal.
 *
 * Show the proposed split on the button before it changes the account.
 */
import { computed, ref } from 'vue';
import type { AccountDto } from '@magermoney/contracts';
import { useI18n } from 'vue-i18n';
import {
  Button,
  PendingLine,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  revealFirst,
  untilNextSheet,
  useToast,
} from '@magermoney/ui';
import { ACCOUNTS_KEY, useAccounts, useUpdateAccount } from '@/modules/accounts';
import { errorKeyFor } from '@/shared/api/error-messages';
import { useWriteWait } from '@/shared/api/use-write-wait';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { links } from '../application/funding';
import { ApiError } from '@/shared/api/client';
import { useShares, linkChange } from './use-shares';
import { useGoals } from '../application/use-goals';

const props = defineProps<{ open: boolean; goalId: string }>();
const emit = defineEmits<{ 'update:open': [boolean] }>();

const { t } = useI18n();
const { toast } = useToast();
const accounts = useAccounts();
const { goals } = useGoals();
const { shares, previewLinks } = useShares();
const { update, isPending } = useUpdateAccount();
const wait = useWriteWait(() => props.open);
/** «No accounts yet» is said only by a list that was read: a failure is a failure, and can be tried again. */
const { state, retry, retrying, refreshFailed } = useReadRegion({ keys: () => [ACCOUNTS_KEY] });
const problem = computed(() => {
  if (hasReadProblem(state.value)) return state.value;
  return rows.value.length === 0 && refreshFailed.value ? 'failed' : undefined;
});

const nameOfGoal = (id: string) => goals.value.find((g) => g.id === id)?.name ?? '';

/** Everything not archived: free accounts, this goal's, and the ones another goal holds. */
const rows = computed(() =>
  accounts.accounts.value
    .filter((a) => a.archivedAt === null)
    .map((a) => ({
      account: a,
      here: links(a).includes(props.goalId),
      takenBy:
        links(a)
          .filter((id) => id !== props.goalId)
          .map(nameOfGoal)
          .join(', ') || null,
      parts: links(a).includes(props.goalId) ? shares(a) : previewLinks([a], props.goalId),
    })),
);

/** How many could be linked right now: this goal's own, plus the untaken. */
const freeCount = computed(() => rows.value.filter((r) => r.takenBy === null).length);

/** The account that was pressed, and what for: the list may turn it over before the answer is here. */
const pressed = ref<string>();
const linking = ref(true);
async function toggle(account: AccountDto) {
  if (!revealFirst()) return;
  pressed.value = account.id;
  linking.value = !links(account).includes(props.goalId);
  const answered = wait.begin();
  try {
    const outcome = await update(account.id, linkChange(account, props.goalId), account);
    if (outcome === 'parked') untilNextSheet(toast(t('offline.saved')));
  } catch (e) {
    toast.error(() =>
      t(
        e instanceof ApiError && e.code === 'unsupported_goal_links'
          ? 'goals.oldLink'
          : errorKeyFor(e, 'goals.linkFailed'),
      ),
    );
  } finally {
    answered();
  }
}
</script>

<template>
  <Sheet :open="open" @update:open="(v) => emit('update:open', v)">
    <SheetContent
      side="bottom"
      class="mx-auto w-full max-h-[80dvh] max-w-lg overflow-y-auto rounded-t-2xl px-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
      data-testid="link-account-sheet"
      :close-label="t('sheet.close')"
    >
      <SheetHeader class="pr-10 pl-0">
        <SheetTitle>{{ t('goals.link') }}</SheetTitle>
        <SheetDescription>{{ t('goals.linkHint') }}</SheetDescription>
      </SheetHeader>

      <ul class="flex list-none flex-col gap-1 p-0 pt-2">
        <li v-for="row in rows" :key="row.account.id">
          <Button
            variant="ghost"
            class="h-auto min-h-11 w-full flex-wrap justify-between gap-x-3 rounded-xl px-3 py-2 text-left whitespace-normal"
            :disabled="isPending"
            :pending="isPending && pressed === row.account.id"
            inside
            :data-testid="`link-account-${row.account.id}`"
            :aria-pressed="row.here"
            @click="toggle(row.account)"
          >
            <span class="flex min-w-0 flex-col">
              <span class="text-sm font-medium wrap-anywhere">{{ row.account.name }}</span>
              <span
                v-for="part in row.parts"
                :key="part.id"
                class="text-muted-foreground text-sm wrap-anywhere tabular-nums"
                data-testid="goal-link-preview"
              >
                <strong class="text-foreground font-semibold">{{ part.name }}:</strong>
                {{ part.text }}
              </span>
              <span v-if="row.takenBy && !row.parts.length" class="text-muted-foreground text-xs">
                {{ t('goals.takenBy', { name: row.takenBy }) }}
              </span>
            </span>
            <span class="text-muted-foreground grid shrink-0 justify-items-end text-xs">
              <PendingLine
                :pending="isPending && pressed === row.account.id"
                :label="t(linking ? 'pending.linking' : 'pending.removing')"
                class="peer text-xs [grid-area:1/1]"
              />
              <span class="[grid-area:1/1] peer-data-[slot=pending-line]:invisible">
                {{ row.here ? t('goals.linked') : t('goals.linkOne') }}
              </span>
            </span>
          </Button>
        </li>
      </ul>

      <ReadProblem
        v-if="problem"
        :state="problem"
        :title="t('accounts.balance.accountsProblem')"
        :pending="retrying"
        @retry="retry"
      />
      <Skeleton v-else-if="state === 'loading'" class="h-14 w-full rounded-lg" />
      <p
        v-else-if="rows.length === 0"
        class="text-muted-foreground p-3 text-sm"
        data-testid="link-no-accounts"
      >
        {{ t('goals.noAccountsAtAll') }}
      </p>

      <!--
        Every account is taken. Saying "no accounts" here would be a lie about
        the money; the reason is what the person needs to act on.
      -->
      <p
        v-else-if="freeCount === 0"
        class="text-muted-foreground p-3 text-sm"
        data-testid="link-none-free"
      >
        {{ t('goals.noFreeAccounts') }}
      </p>
    </SheetContent>
  </Sheet>
</template>
