<script setup lang="ts">
import { useLazyComponent } from '@/shared/layout/lazy-component';
/**
 * Which account a balance is written for, one tap away: a list on the sheet and
 * not a menu to open first, because this choice stands between the person and
 * the thing they open the app for (Q-1).
 *
 * The order is `balanceOrder`'s, taken once: an answer that comes in while the
 * list is open must not move a row under a finger.
 *
 * While amounts are hidden a row does not say when it was updated: an account
 * nobody wrote a balance for would be the one row that says something else.
 *
 * A listbox whose arrows only point: choosing closes the list, so it takes
 * Enter, Space or a tap.
 */
import { computed, ref, useId, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { CheckIcon } from '@lucide/vue';
import type { AccountDto } from '@magermoney/contracts';
import {
  AccountKindMark,
  AmountLockup,
  amountsHidden,
  FieldNote,
  type AmountLocale,
} from '@magermoney/ui';
import { useCurrencies } from '@/modules/currencies';
import { balanceAge } from '../application/balance-age';
import { balanceOrder } from '../application/balance-order';
import { useAccountMoney } from '../application/use-account-money';
import { useUpdatedWords } from '../application/use-updated-words';
import { todayIso } from '@/shared/dates/today';

const props = defineProps<{
  accounts: readonly AccountDto[];
  modelValue: string;
  error?: string | undefined;
}>();
const emit = defineEmits<{ 'update:modelValue': [id: string, keyboard?: boolean] }>();

const { t, locale } = useI18n();
const currencies = useCurrencies();
// The balance sheet has to work on the very first tap, before any screen has loaded.
const palette = useLazyComponent(() => import('../domain/bank-colours'));
palette.load();
const colours = computed(() => palette.component.value?.bankColours(props.accounts));
const { needsCode } = useAccountMoney();
const uid = useId();
const list = useTemplateRef<HTMLElement>('list');
defineExpose({ focus: () => list.value?.focus() });

const order = ref<string[]>([]);
watch(
  () => props.accounts,
  (accounts) => {
    const known = new Set(order.value);
    const fresh = balanceOrder(accounts, todayIso()).map((a) => a.id);
    order.value = [...order.value, ...fresh.filter((id) => !known.has(id))];
  },
  { immediate: true },
);

const updated = useUpdatedWords();

const rows = computed(() =>
  order.value.flatMap((id) => {
    const account = props.accounts.find((a) => a.id === id && a.archivedAt === null);
    if (!account) return [];
    const currency = currencies.value.find((c) => c.code === account.currency);
    return {
      id,
      name: account.name,
      kind: account.kind,
      today: !amountsHidden() && balanceAge(account) === 0,
      updated: amountsHidden() ? null : updated(account),
      lockup:
        account.balance === null && !amountsHidden()
          ? null
          : {
              amount: account.balance ?? '0',
              code: account.currency,
              scale: currency?.scale ?? 2,
              symbol: currency?.kind === 'crypto' ? null : undefined,
              locale: locale.value as AmountLocale,
              showCode: needsCode.value(account.currency),
            },
    };
  }),
);

/* The order stays put through a refresh. Only label the uninterrupted run at
 * the end: a row updated elsewhere in the meantime keeps its own date. */
const groups = computed(() => {
  const split = rows.value.findLastIndex((row) => !row.today) + 1;
  return [
    { today: false, items: rows.value.slice(0, split) },
    { today: true, items: rows.value.slice(split) },
  ].filter((group) => group.items.length);
});

/** Where the arrows point. Nobody has pointed yet: at the chosen one, or at the first. */
const pointed = ref<string>();
const active = computed(() => {
  const ids = rows.value.map((row) => row.id);
  return [pointed.value, props.modelValue].find((id) => id && ids.includes(id)) ?? ids[0];
});
const optionId = (id: string) => `${uid}-${id}`;

function onKeydown(event: KeyboardEvent) {
  const ids = rows.value.map((row) => row.id);
  const at = ids.indexOf(active.value ?? '');
  const to = {
    ArrowDown: Math.min(at + 1, ids.length - 1),
    ArrowUp: Math.max(at - 1, 0),
    Home: 0,
    End: ids.length - 1,
  }[event.key];
  if (to !== undefined) {
    event.preventDefault();
    pointed.value = ids[to];
    document.getElementById(optionId(ids[to] ?? ''))?.scrollIntoView({ block: 'nearest' });
  } else if ((event.key === 'Enter' || event.key === ' ') && active.value) {
    event.preventDefault();
    emit('update:modelValue', active.value, true);
  }
}
</script>

<template>
  <div
    data-field-shell
    data-testid="balance-account-list"
    class="text-ink flex flex-col rounded-lg"
  >
    <div
      class="flex flex-col gap-0.5 pb-1"
      :class="!props.error && 'group-data-keyboard/sheet:sr-only'"
    >
      <span :id="`${uid}-label`" class="text-muted-foreground text-xs">{{
        t('accounts.balance.pick')
      }}</span>
      <FieldNote :id="`${uid}-note`" :error="props.error" />
    </div>
    <!-- A press must not take the focus out of the amount: the phone's keys would go down and come up again. -->
    <div
      ref="list"
      role="listbox"
      tabindex="0"
      :aria-labelledby="`${uid}-label`"
      :aria-describedby="props.error ? `${uid}-note` : undefined"
      :aria-activedescendant="active && optionId(active)"
      :aria-invalid="props.error ? 'true' : undefined"
      aria-required="true"
      class="group/list focus-visible:outline-ring -mx-[8px] rounded-lg focus-visible:outline-2 group-data-keyboard/sheet:max-h-36 group-data-keyboard/sheet:overflow-y-auto group-data-tight/sheet:max-h-20"
      @mousedown.prevent
      @keydown="onKeydown"
    >
      <div
        v-for="group in groups"
        :key="String(group.today)"
        :role="group.today ? 'group' : 'presentation'"
        :aria-label="group.today ? t('accounts.balance.updatedGroup') : undefined"
      >
        <div
          v-if="group.today"
          aria-hidden="true"
          class="text-muted-foreground px-[8px] pt-2 text-xs font-medium break-words"
        >
          {{ t('accounts.balance.updatedGroup') }}
        </div>
        <div
          v-for="row in group.items"
          :id="optionId(row.id)"
          :key="row.id"
          role="option"
          :aria-selected="row.id === props.modelValue"
          :data-testid="`balance-pick-${row.id}`"
          class="hover:bg-surface-sunken/60 active:bg-surface-sunken aria-selected:bg-accent duration-fast flex min-h-14 cursor-pointer items-center gap-[12px] rounded-lg px-[8px] py-2 transition-colors motion-reduce:transition-none"
          :class="row.id === active && 'group-focus-visible/list:bg-surface-sunken'"
          @click="emit('update:modelValue', row.id)"
        >
          <AccountKindMark v-if="colours" :fill="colours.account(row.id)" :kind="row.kind" />
          <span
            v-else
            class="grid shrink-0 place-items-center w-[54px] h-[36px] rounded-[12px] bg-muted"
            ><AccountKindMark :kind="row.kind"
          /></span>
          <!-- With large text the balance goes under the name before the name is cut in the middle. -->
          <span class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3">
            <span class="flex w-min max-w-full min-w-0 grow flex-col">
              <span class="text-base leading-6 break-words">{{ row.name }}</span>
              <span v-if="!group.today && row.updated" class="text-muted-foreground text-xs">{{
                row.updated
              }}</span>
            </span>
            <AmountLockup v-if="row.lockup" v-bind="row.lockup" class="ms-auto text-base" />
          </span>
          <!-- The list may be open again only to look: which one the balance goes to is seen from afar. -->
          <span
            v-if="row.id === props.modelValue"
            data-slot="picked-mark"
            aria-hidden="true"
            class="bg-primary text-primary-foreground grid size-[24px] shrink-0 place-items-center rounded-full"
          >
            <CheckIcon class="size-[16px]" stroke-width="3" />
          </span>
        </div>
      </div>
    </div>
  </div>
</template>
