<script setup lang="ts">
/** Where the money is. What is written down here is drawn at once: the first column of the relief. */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  bankColours,
  ACCOUNT_KIND_KEYS,
  ACCOUNTS_KEY,
  toAccount,
  useAccounts,
} from '@/modules/accounts';
import { AccountKindMark } from '@magermoney/ui';
import { useCurrencyRegistry } from '@/modules/currencies';
import EntriesStep, { type Entry } from './EntriesStep.vue';
import FirstColumn from './FirstColumn.vue';

const { t } = useI18n();
const { accounts } = useAccounts();
const registry = useCurrencyRegistry();
const entries = computed<Entry[]>(() =>
  accounts.value
    .filter((a) => a.archivedAt === null)
    .map((a) => ({
      id: a.id,
      name: a.name,
      about: [t(ACCOUNT_KIND_KEYS[a.kind]), a.bank].filter(Boolean).join(' · '),
      amount: a.balance === null ? undefined : toAccount(a, registry.value).balance,
    })),
);
const colours = computed(() => bankColours(accounts.value));
const kindOf = (id: string) => accounts.value.find((a) => a.id === id)!.kind;
</script>

<template>
  <EntriesStep step="accounts" :entries="entries" :query-key="ACCOUNTS_KEY">
    <template #picture>
      <FirstColumn v-if="entries.length > 0" />
    </template>
    <template #mark="{ id }">
      <AccountKindMark :fill="colours.account(id)" :kind="kindOf(id)" />
    </template>
  </EntriesStep>
</template>
