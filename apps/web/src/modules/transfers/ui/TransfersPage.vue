<script setup lang="ts">
/** Every transfer, newest first; tap one to change or remove it while it still can be. */
import { computed, ref } from 'vue';
import { accountNames } from './account-names';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import DayRail from '@/shared/dates/DayRail.vue';
import { byDay } from '@/shared/dates/by-day';
import { sharedSymbols } from '@/shared/money/shared-symbols';
import { DisplayEquivalent, useDisplayCurrency } from '@/modules/rates';
import { useCurrencies } from '@/modules/currencies';
import { useRoute } from 'vue-router';
import type { TransferDto } from '@magermoney/contracts';
import { AmountLockup, SkeletonRows, TransactionRow, amountsHidden } from '@magermoney/ui';
import { useAccounts, useNamedAccounts } from '@/modules/accounts';
import { formatDay, formatTime, type DateLocale } from '@/shared/dates/format';
import { usePageTitle } from '@/shared/layout/page-bar';
import { transfersKey, useTransfers } from '../application/use-transfers';
import TransferSheet from './TransferSheet.vue';
import { localDay } from '@/shared/dates/today';

const route = useRoute();
const { t, locale } = useI18n();
const accountId = computed(() =>
  typeof route.query.accountId === 'string' ? route.query.accountId : undefined,
);
const { transfers } = useTransfers(accountId);
const { state, retry, retrying } = useReadRegion({ keys: () => [transfersKey(accountId.value)] });
const { accounts } = useAccounts();
const names = computed(() => accountNames(accounts.value));
const {
  unknown,
  problem: accountProblem,
  retry: retryAccounts,
  retrying: retryingAccounts,
} = useNamedAccounts(
  () => transfers.value.flatMap((tr) => [tr.fromAccountId, tr.toAccountId]),
  () => true,
);
const nameOf = (id: string) => names.value.get(id) ?? '…';
const codeOf = (id: string) => accounts.value.find((a) => a.id === id)?.currency ?? '';
const currencies = useCurrencies();
const { current } = useDisplayCurrency();
const uiLocale = computed(() => locale.value as DateLocale);
const days = computed(() => byDay(transfers.value, (tr) => localDay(tr.occurredAt)));
const showCode = computed(() =>
  sharedSymbols([...accounts.value.map((a) => a.currency), current.value], uiLocale.value),
);
function side(id: string, amount: string) {
  const code = codeOf(id);
  return {
    amount,
    code,
    scale: currencies.value.find((c) => c.code === code)?.scale ?? 2,
    showCode: !!code && showCode.value(code),
    locale: uiLocale.value,
    variant: 'transfer' as const,
  };
}
const open = ref(false);
const editing = ref<TransferDto | undefined>();

usePageTitle(() => t('transfers.title'));
function edit(tr: TransferDto) {
  editing.value = tr;
  open.value = true;
}
</script>

<template>
  <section class="pb-8">
    <!-- The bar carries this on a phone; a wide window's bar carries the links. -->
    <h1 class="sr-only text-2xl font-semibold tracking-[-0.01em] md:not-sr-only">
      {{ t('transfers.title') }}
    </h1>
    <ReadProblem
      v-if="hasReadProblem(state)"
      :state="state"
      :title="t('readState.transfers')"
      :pending="retrying"
      @retry="retry"
    />
    <SkeletonRows v-else-if="state === 'loading'" lead="day" class="mt-4" />
    <p v-else-if="transfers.length === 0" class="mt-4 text-sm text-muted-foreground">
      {{ t('transfers.empty') }}
    </p>
    <ReadProblem
      v-else-if="accountProblem && (unknown || retryingAccounts)"
      :state="accountProblem === 'missing' ? 'failed' : accountProblem"
      :title="t('accounts.balance.accountsProblem')"
      :pending="retryingAccounts"
      @retry="retryAccounts"
    />
    <ul v-else class="mt-4 flex flex-col gap-1 rounded-xl bg-surface p-2 shadow-card">
      <DayRail v-for="[day, rows] in days" :key="day" :day="day" show-year>
        <li v-for="tr in rows" :key="tr.id">
          <TransactionRow
            as="button"
            wrap-title
            type="button"
            :title="
              t('transfers.row', { from: nameOf(tr.fromAccountId), to: nameOf(tr.toAccountId) })
            "
            :category="(!amountsHidden() && tr.note) || ''"
            :time="formatTime(tr.occurredAt, uiLocale)"
            v-bind="side(tr.fromAccountId, '-' + tr.amountSent)"
            :data-testid="`transfer-${tr.id}`"
            @click="edit(tr)"
          >
            <template #date>
              {{ formatDay(day, uiLocale) }}
            </template>
            <template v-if="!codeOf(tr.fromAccountId)" #amount>
              <span>…</span>
            </template>
            <template #secondary>
              <AmountLockup
                v-if="codeOf(tr.toAccountId)"
                wrap
                v-bind="side(tr.toAccountId, tr.amountReceived)"
                class="text-sm"
              />
              <span v-else>…</span>
              <DisplayEquivalent
                sent
                class="text-muted-foreground"
                data-testid="transfer-equivalent"
                :amount="tr.amountSent"
                :currency="codeOf(tr.fromAccountId)"
              />
            </template>
          </TransactionRow>
        </li>
      </DayRail>
    </ul>
    <TransferSheet v-model:open="open" :transfer="editing" />
  </section>
</template>
