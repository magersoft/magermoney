<script setup lang="ts">
/**
 * The first step: every active Account with what it holds and how long ago
 * that was written down, the oldest first — the ones most likely to be out of
 * date are the ones to look at before the month is frozen.
 *
 * A row is one control and opens the same record-balance sheet the account's
 * own screen uses. That write is parked offline (ADR 0012), so this step works
 * without a connection; the new amount reaches the row, and the result on the
 * next step, through the accounts list it patches. Nothing is copied here.
 *
 * An Account last updated before the previous close, or a month ago, has not
 * been looked at for this month at all: it opens with a warning sign, and what
 * was checked this week with a tick, so the old one is found before a word is
 * read. Under the list, next to the way on, the old ones are counted: that is
 * the last place they can be put right before they are frozen.
 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { CheckIcon, ChevronRightIcon, TriangleAlertIcon } from '@lucide/vue';
import { useCurrencies } from '@/modules/currencies';
import type { AccountDto } from '@magermoney/contracts';
import type { IsoDate } from '@magermoney/domain';
import { AmountLockup, RowGroup, type AmountLocale } from '@magermoney/ui';
import { balanceAge, declaredAt, OLD_AFTER, RecordBalanceSheet } from '@/modules/accounts';

const props = defineProps<{
  accounts: readonly AccountDto[];
  /** The day of the previous close: an Account not updated since is flagged. Null before the first close. */
  since: IsoDate | null;
  /** The month's name when it is being retaken: the bar names only the month, so the step says what happens to it. */
  retaking?: string | null;
}>();

const { t, locale } = useI18n();
const currencies = useCurrencies();
const scaleOf = (code: string) => currencies.value.find((c) => c.code === code)?.scale;
const amountLocale = computed(() => locale.value as AmountLocale);

/*
 * The day a balance was written down, to be set against the day of the last
 * close. That one is a UTC day, and the API sends instants in UTC
 * (`z.iso.datetime()` takes no offset), so the first ten characters are it.
 */
const dayOf = (a: AccountDto): IsoDate | null => declaredAt(a)?.slice(0, 10) ?? null;

/** Written down this recently, it counts as checked for this close. */
const CHECKED = 7;
type Freshness = 'old' | 'checked' | 'between';

const age = (days: number | null) => days ?? Number.MAX_SAFE_INTEGER;

const rows = computed(() =>
  props.accounts
    .filter((a) => a.archivedAt === null)
    .map((a) => {
      const day = dayOf(a);
      const days = balanceAge(a);
      const beforeClose = props.since !== null && (day === null || day < props.since);
      const freshness: Freshness =
        beforeClose || days === null || days >= OLD_AFTER
          ? 'old'
          : days <= CHECKED
            ? 'checked'
            : 'between';
      return { account: a, days, beforeClose, freshness };
    })
    // Never updated counts as the oldest of all.
    .sort((x, y) => age(y.days) - age(x.days)),
);

const old = computed(() => rows.value.filter((r) => r.freshness === 'old').length);

function updated(days: number | null): string {
  if (days === null) return t('close.balances.never');
  if (days === 0) return t('close.balances.today');
  return t('close.balances.ago', { n: days }, days);
}

const recording = ref<string | null>(null);
const sheetOpen = ref(false);
function record(id: string) {
  recording.value = id;
  sheetOpen.value = true;
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <p class="text-sm text-muted-foreground" data-testid="close-balances-lead">
      {{
        retaking ? t('close.balances.retakeLead', { month: retaking }) : t('close.balances.lead')
      }}
    </p>

    <p v-if="rows.length === 0" class="text-sm text-ink" data-testid="close-no-accounts">
      {{ t('close.balances.empty') }}
    </p>

    <RowGroup v-else :aria-label="t('close.balances.heading')">
      <li v-for="row in rows" :key="row.account.id" class="@container min-w-0">
        <button
          type="button"
          class="flex min-h-14 w-full items-center gap-x-[12px] @max-[14rem]:flex-wrap rounded-lg px-[12px] py-2 text-start outline-offset-[-2px] transition-colors duration-fast ease-out-quart hover:bg-surface-sunken/60 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring motion-reduce:transition-none"
          :data-testid="`close-account-${row.account.id}`"
          :data-freshness="row.freshness"
          @click="record(row.account.id)"
        >
          <!-- The line under the name says the same in words. -->
          <span aria-hidden="true" class="grid size-[20px] shrink-0 place-items-center">
            <TriangleAlertIcon v-if="row.freshness === 'old'" class="size-[20px] text-warning" />
            <CheckIcon
              v-else-if="row.freshness === 'checked'"
              class="size-[20px] text-muted-foreground"
            />
          </span>
          <!-- With text twice as large the balance goes under the name; the icons and
               the gaps are in px, so all the width that is left is the text's. -->
          <span
            class="flex min-w-0 flex-1 flex-wrap items-center gap-x-[12px] @max-[14rem]:contents"
          >
            <span class="flex min-w-0 grow basis-[7rem] flex-col wrap-anywhere hyphens-auto">
              <span class="text-sm font-medium text-ink">{{ row.account.name }}</span>
              <span
                class="text-xs"
                :class="
                  row.freshness === 'old' ? 'font-medium text-warning' : 'text-muted-foreground'
                "
              >
                {{ updated(row.days)
                }}<template v-if="row.beforeClose">, {{ t('close.balances.stale') }}</template>
              </span>
            </span>
            <AmountLockup
              wrap
              :amount="row.account.balance ?? '0'"
              :code="row.account.currency"
              :scale="scaleOf(row.account.currency)"
              :locale="amountLocale"
              class="ms-auto max-w-full text-sm text-ink @max-[14rem]:order-last @max-[14rem]:basis-full @max-[14rem]:justify-end"
            />
          </span>
          <span class="sr-only">{{ t('close.balances.record') }}</span>
          <ChevronRightIcon :size="16" class="shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </li>
    </RowGroup>

    <p v-if="old > 0" class="text-sm text-ink" data-testid="close-old-count">
      {{ t('close.balances.oldCount', { n: old }, old) }}
    </p>

    <RecordBalanceSheet
      v-if="recording !== null"
      v-model:open="sheetOpen"
      :account-id="recording"
    />
  </div>
</template>
