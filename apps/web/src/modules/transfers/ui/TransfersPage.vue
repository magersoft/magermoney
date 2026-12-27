<script setup lang="ts">
/** Every transfer, newest first; tap one to change or remove it while it still can be. */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import AmountText from '@/shared/money/AmountText.vue';
import { formatMoney, type MoneyLocale } from '@/shared/money/format';
import { useCurrencies } from '@/modules/currencies';
import { useRoute } from 'vue-router';
import type { TransferDto } from '@magermoney/contracts';
import { Skeleton, amountsHidden } from '@magermoney/ui';
import { useAccounts } from '@/modules/accounts';
import { formatDateTime } from '@/shared/dates/format';
import { usePageTitle } from '@/shared/layout/page-bar';
import { transfersKey, useTransfers } from '../application/use-transfers';
import TransferSheet from './TransferSheet.vue';

const route = useRoute();
const { t, locale } = useI18n();
const accountId = computed(() =>
  typeof route.query.accountId === 'string' ? route.query.accountId : undefined,
);
const { transfers } = useTransfers(accountId);
const { state, retry, retrying } = useReadRegion({ keys: () => [transfersKey(accountId.value)] });
const { accounts } = useAccounts();
const nameOf = (id: string) => accounts.value.find((a) => a.id === id)?.name ?? '?';
const codeOf = (id: string) => accounts.value.find((a) => a.id === id)?.currency ?? '';
const currencies = useCurrencies();
function amountFor(id: string, value: string) {
  const code = codeOf(id);
  if (!code) return '—';
  const currency = currencies.value.find((c) => c.code === code);
  return formatMoney(value, code, locale.value as MoneyLocale, { ...currency, signed: true });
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
    <Skeleton v-else-if="state === 'loading'" class="mt-4 h-12 w-full" />
    <p v-else-if="transfers.length === 0" class="mt-4 text-sm text-muted-foreground">
      {{ t('transfers.empty') }}
    </p>
    <ul v-else class="mt-4 divide-y divide-border/60">
      <li v-for="tr in transfers" :key="tr.id">
        <button
          type="button"
          class="flex min-h-9 w-full items-center gap-3 py-3 text-left pointer-coarse:min-h-11"
          :data-testid="`transfer-${tr.id}`"
          @click="edit(tr)"
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm">{{
              t('transfers.row', { from: nameOf(tr.fromAccountId), to: nameOf(tr.toAccountId) })
            }}</span>
            <span class="block text-xs text-muted-foreground"
              >{{ formatDateTime(tr.occurredAt, locale as 'ru' | 'en')
              }}<template v-if="tr.note && !amountsHidden()"> · {{ tr.note }}</template></span
            >
          </span>
          <span class="text-right">
            <AmountText
              class="block font-mono text-[15px] tabular-nums"
              :text="amountFor(tr.fromAccountId, '-' + tr.amountSent)"
              :code="codeOf(tr.fromAccountId)"
            />
            <AmountText
              class="block font-mono text-xs tabular-nums text-muted-foreground"
              :text="amountFor(tr.toAccountId, tr.amountReceived)"
              :code="codeOf(tr.toAccountId)"
            />
          </span>
        </button>
      </li>
    </ul>
    <TransferSheet v-model:open="open" :transfer="editing" />
  </section>
</template>
