<script setup lang="ts">
import { bankColours } from '../domain/bank-colours';
/**
 * Balances are typed by hand and grow old without a sign, and the total with
 * them. One quiet line under the total says whose they are, in the manner of
 * the line about the day of the rate, and leads to putting them right: the list
 * of them with how long ago each was written, and from any of them a round
 * through the rest, one after another, in the ordinary balance sheet.
 *
 * It is a help and not a reproach: no count of what is owed, no warning colour,
 * no notification. Where there is nothing to put right there is no line. The
 * total is what it is, however old its parts are.
 *
 * What is old is `isOld`, one rule with the month close. It is the age of what
 * the person said about an account; how old the server's answer is, is told
 * under the bar (`ConnectionMark`).
 *
 * The order is taken when the list opens and when a round starts, so an answer
 * that comes in meanwhile moves no row under a finger; an account that another
 * device has brought up to date is left out of the round when its turn comes.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronRightIcon } from '@lucide/vue';
import {
  AccountKindMark,
  AmountLockup,
  amountsHidden,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  type AmountLocale,
} from '@magermoney/ui';
import { useCurrencies } from '@/modules/currencies';
import { focusQuietly } from '@/shared/layout/screen-focus';
import { oldBalances } from '../application/balance-age';
import { useAccountMoney } from '../application/use-account-money';
import { useAccountsQuery } from '../application/use-accounts';
import { useUpdatedWords } from '../application/use-updated-words';
import RecordBalanceSheet from './RecordBalanceSheet.vue';

const emit = defineEmits<{ opened: [] }>();
const { ids = undefined, requested = false } = defineProps<{
  /**
   * The accounts to go through instead of the old ones, where a screen knows
   * itself whose balance it is waiting for. One leaves the round as it leaves this.
   */
  requested?: boolean;
  ids?: readonly string[] | undefined;
}>();
/** A screen that has a place of its own for the way in draws it in the slot, in the line's stead. */
defineSlots<{ default?: (props: { open: () => void }) => unknown }>();

const { t, locale } = useI18n();
const query = useAccountsQuery();
const accounts = computed(() => query.data.value ?? []);
const colours = computed(() => bankColours(accounts.value));
const old = computed(() => {
  /* An answer that says the same is still a later one, and the days go by: read again on each. */
  void query.dataUpdatedAt.value;
  if (!ids) return oldBalances(accounts.value);
  return accounts.value.filter((a) => a.archivedAt === null && ids.includes(a.id));
});

const listed = ref<string[]>([]);
const listOpen = ref(false);
const roundOpen = ref(false);
/** The accounts of this round, in turn, and those whose turn is over. */
const turns = ref<string[]>([]);
const over = new Set<string>();
const current = ref<string>();

watch(
  () => requested && old.value.length > 0,
  (ready) => {
    if (ready) {
      emit('opened');
      open();
    }
  },
  { immediate: true },
);
function open() {
  listed.value = old.value.map((a) => a.id);
  const [only, ...others] = listed.value;
  if (only && others.length === 0) return start(only);
  listOpen.value = true;
}
/** From the chosen one down the list, and then from its top, so that none is missed. */
function start(id: string) {
  const at = listed.value.indexOf(id);
  turns.value = [...listed.value.slice(at), ...listed.value.slice(0, at)];
  over.clear();
  current.value = id;
  listOpen.value = false;
  roundOpen.value = true;
}
function next(finish: () => boolean) {
  if (current.value) over.add(current.value);
  const waiting = turns.value.find((id) => !over.has(id) && old.value.some((a) => a.id === id));
  if (waiting) current.value = waiting;
  else if (!finish()) roundOpen.value = false;
}

const updated = useUpdatedWords();
const currencies = useCurrencies();
const { needsCode } = useAccountMoney();
const rows = computed(() =>
  listed.value.flatMap((id) => {
    const account = accounts.value.find((a) => a.id === id && a.archivedAt === null);
    if (!account) return [];
    const currency = currencies.value.find((c) => c.code === account.currency);
    return {
      id,
      name: account.name,
      kind: account.kind,
      /* Hidden, «not updated yet» would tell the one that holds nothing (`AccountPick`). */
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

const line = useTemplateRef<HTMLElement>('line');
/** The sheet of the first account takes the focus itself; the list must not take it back to the line. */
function leaveList(event: Event) {
  if (roundOpen.value) event.preventDefault();
}
/*
 * What opened the sheet may be gone by now: the row went with the list, and the
 * line goes with the last old balance. The sheet gives the focus back a moment
 * after it has closed; if that led nowhere, it goes to the line, or to the name
 * of the screen.
 */
watch(roundOpen, async (now) => {
  if (now) return;
  await nextTick();
  setTimeout(() => {
    if (roundOpen.value || (document.activeElement ?? document.body) !== document.body) return;
    const screen = document.querySelector('main');
    const name = screen?.querySelector<HTMLElement>('h1') ?? screen;
    if (line.value) line.value.focus();
    else if (name) focusQuietly(name);
  });
});
</script>

<template>
  <slot v-if="$slots.default && old[0]" :open="open" />
  <button
    v-else-if="old[0]"
    ref="line"
    type="button"
    class="text-muted-foreground hover:bg-surface-sunken focus-visible:outline-ring -mx-2 flex max-w-full items-center gap-1.5 self-start rounded-lg px-2 py-1 text-start text-sm outline-offset-2 focus-visible:outline-2 pointer-coarse:min-h-11"
    aria-haspopup="dialog"
    data-testid="old-balances"
    @click="open"
  >
    <span class="min-w-0 break-words">{{
      old.length > 1 ? t('accounts.old.many') : t('accounts.old.one', { name: old[0].name })
    }}</span>
    <ChevronRightIcon aria-hidden="true" class="size-3.5 shrink-0" />
  </button>

  <Sheet v-model:open="listOpen">
    <SheetContent
      side="bottom"
      class="mx-auto max-h-[80dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl px-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
      data-testid="old-balances-list"
      :close-label="t('sheet.close')"
      @close-auto-focus="leaveList"
    >
      <SheetHeader class="pr-10 pb-0 pl-0">
        <SheetTitle>{{ t('accounts.old.title') }}</SheetTitle>
        <SheetDescription>{{ t('accounts.old.lead') }}</SheetDescription>
      </SheetHeader>
      <ul class="-mx-2 flex list-none flex-col p-0">
        <li v-for="row in rows" :key="row.id">
          <button
            type="button"
            class="hover:bg-surface-sunken/60 active:bg-surface-sunken focus-visible:outline-ring duration-fast flex min-h-14 w-full items-center gap-[12px] rounded-lg px-2 py-2 text-start outline-offset-[-2px] transition-colors focus-visible:outline-2 motion-reduce:transition-none"
            :data-testid="`old-balance-${row.id}`"
            @click="start(row.id)"
          >
            <AccountKindMark :fill="colours.account(row.id)" :kind="row.kind" />
            <!-- With large text the balance goes under the name before the name or the age is broken. -->
            <span class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3">
              <span class="flex w-max max-w-full min-w-0 grow flex-col">
                <span class="text-base leading-6 break-words">{{ row.name }}</span>
                <span v-if="row.updated" class="text-muted-foreground text-sm">{{
                  row.updated
                }}</span>
              </span>
              <AmountLockup v-if="row.lockup" v-bind="row.lockup" class="ms-auto text-base" />
            </span>
            <span class="sr-only">{{ t('accounts.balance.title') }}</span>
            <ChevronRightIcon aria-hidden="true" class="text-muted-foreground size-4 shrink-0" />
          </button>
        </li>
      </ul>
    </SheetContent>
  </Sheet>

  <RecordBalanceSheet
    v-if="current !== undefined"
    v-model:open="roundOpen"
    :account-id="current"
    round
    @next="next"
    @undone="over.delete($event)"
  />
</template>
