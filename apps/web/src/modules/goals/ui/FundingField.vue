<script setup lang="ts">
/**
 * Which accounts a new goal starts with, as one field of its form. The field
 * says what is chosen; the choosing is in a sheet, because a person with twenty
 * accounts would otherwise scroll through all of them to get to the button.
 *
 * Nothing is linked from here: the choice goes out with the goal, in the same
 * request, so there is never a goal without the accounts it was made with.
 *
 * An account can fund several goals. Its existing goals are named here.
 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronRightIcon } from '@lucide/vue';
import {
  type AmountLocale,
  AmountLockup,
  Button,
  FormField,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SkeletonRows,
  amountsHidden,
} from '@magermoney/ui';
import type { AccountDto } from '@magermoney/contracts';
import { ACCOUNTS_KEY, useAccounts } from '@/modules/accounts';
import { useCurrencies } from '@/modules/currencies';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { links } from '../application/funding';
import { useGoals } from '../application/use-goals';

/* Two roots, the field and its sheet: what the form puts on this belongs to the field. */
defineOptions({ inheritAttrs: false });
const { gone = [], error = undefined } = defineProps<{
  /** Chosen, and deleted since: named until the person takes them off. */
  gone?: readonly AccountDto[];
  error?: string | undefined;
}>();
/** The ids, in the order they were chosen. */
const model = defineModel<string[]>({ required: true });

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const currencies = useCurrencies();
const scaleOf = (code: string) => currencies.value.find((c) => c.code === code)?.scale;
const { accounts } = useAccounts();
const { goals } = useGoals();
const { state, retry, retrying } = useReadRegion({ keys: () => [ACCOUNTS_KEY] });
const open = ref(false);

const known = computed(() => [...accounts.value, ...gone]);
const names = computed(() =>
  model.value.flatMap((id) => known.value.find((a) => a.id === id)?.name ?? []).join(', '),
);
const said = computed(() => names.value || t('goals.form.accountsNone'));

const isChosen = (a: AccountDto) => model.value.includes(a.id);
const isGone = (a: AccountDto) => gone.includes(a);
/** Not to be chosen. What was chosen while it was free can always be taken back. */
const isLocked = (a: AccountDto) => a.archivedAt !== null && !isChosen(a);
const rows = computed(() => {
  const all = known.value.filter((a) => a.archivedAt === null || isChosen(a));
  return [...all.filter((a) => !links(a).length), ...all.filter((a) => links(a).length)];
});
const noneFree = computed(
  () => rows.value.length > 0 && rows.value.every((a) => links(a).length > 0),
);
/** What the account is not free for, where there is something to say. */
function why(a: AccountDto): string | null {
  if (isGone(a)) return t('goals.form.accountDeleted');
  if (links(a).length)
    return t('goals.takenBy', {
      name: goals.value
        .filter((g) => links(a).includes(g.id))
        .map((g) => g.name)
        .join(', '),
    });
  return a.archivedAt === null ? null : t('goals.inArchive');
}

function toggle(a: AccountDto) {
  model.value = isChosen(a) ? model.value.filter((id) => id !== a.id) : [...model.value, a.id];
}
</script>

<template>
  <FormField
    v-bind="$attrs"
    :label="t('goals.form.accounts')"
    :optional="t('form.optional')"
    :hint="t('goals.form.accountsHint')"
    :error="error"
    class="relative"
  >
    <template #default="{ control }">
      <!-- The whole field is the button. -->
      <button
        v-bind="control"
        type="button"
        aria-haspopup="dialog"
        :aria-label="`${t('goals.form.accounts')}, ${t('form.optional')}: ${said}`"
        class="flex w-full min-w-0 items-center gap-2 text-left text-base outline-none after:absolute after:inset-0"
        @click="open = true"
      >
        <span
          class="min-w-0 flex-1 wrap-anywhere"
          :class="names ? 'font-medium' : 'text-muted-foreground'"
          >{{ said }}</span
        >
        <ChevronRightIcon aria-hidden="true" class="text-muted-foreground size-4 shrink-0" />
      </button>
    </template>
  </FormField>

  <Sheet v-model:open="open">
    <!--
      All of it scrolls and only the button stays: with large text a heading that
      stayed too would leave room for one account. A row brought into view by the
      keyboard stops short of the button.
    -->
    <SheetContent
      side="bottom"
      class="mx-auto max-h-[92dvh] w-full max-w-lg scroll-pb-24 gap-0 overflow-y-auto rounded-t-2xl"
      data-testid="goal-accounts-sheet"
      :close-label="t('sheet.close')"
    >
      <SheetHeader>
        <SheetTitle>{{ t('goals.form.accountsTitle') }}</SheetTitle>
        <SheetDescription>{{ t('goals.linkHint') }}</SheetDescription>
      </SheetHeader>

      <div class="px-1 pb-2">
        <div v-if="hasReadProblem(state)" class="px-3">
          <ReadProblem
            :state="state"
            :title="t('accounts.error.title')"
            :pending="retrying"
            @retry="retry"
          />
        </div>
        <SkeletonRows v-else-if="state === 'loading'" plain class="px-3" />
        <p
          v-else-if="rows.length === 0 || noneFree"
          class="text-muted-foreground px-3 pb-2 text-sm"
          data-testid="goal-accounts-none"
        >
          {{ t(noneFree ? 'goals.noFreeAccounts' : 'goals.noAccountsAtAll') }}
        </p>

        <ul v-if="rows.length > 0" class="flex list-none flex-col p-0">
          <li v-for="a in rows" :key="a.id">
            <label
              class="has-focus-visible:outline-ring flex min-h-14 items-center gap-3 rounded-lg px-3 py-2 outline-offset-[-2px] has-focus-visible:outline-2"
              :class="isLocked(a) ? 'cursor-not-allowed' : 'hover:bg-muted/60 cursor-pointer'"
            >
              <input
                type="checkbox"
                class="accent-primary size-5 shrink-0 outline-none disabled:opacity-50"
                :checked="isChosen(a)"
                :disabled="isLocked(a)"
                :data-testid="`goal-account-${a.id}`"
                @change="toggle(a)"
              />
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="text-sm font-medium wrap-anywhere">{{ a.name }}</span>
                <span class="text-muted-foreground flex flex-wrap items-baseline gap-x-2 text-xs">
                  <span class="wrap-anywhere">{{ a.bank }}</span>
                  <template v-if="isGone(a)" />
                  <span v-else-if="a.balance === null && !amountsHidden()">{{
                    t('goals.relief.noBalance')
                  }}</span>
                  <AmountLockup
                    v-else
                    :amount="a.balance ?? '0'"
                    :code="a.currency"
                    :scale="scaleOf(a.currency)"
                    :locale="amountLocale"
                  />
                </span>
                <span v-if="why(a)" class="text-muted-foreground text-xs wrap-anywhere">{{
                  why(a)
                }}</span>
              </span>
            </label>
          </li>
        </ul>
      </div>

      <div
        class="bg-popover border-line sticky bottom-0 border-t px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <Button
          class="min-h-11 w-full rounded-xl"
          data-testid="goal-accounts-done"
          @click="open = false"
        >
          {{ t('goals.form.accountsDone') }}
        </Button>
      </div>
    </SheetContent>
  </Sheet>
</template>
