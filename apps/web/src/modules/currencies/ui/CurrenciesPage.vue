<script setup lang="ts">
/**
 * Which currencies this person uses, and which of them amounts are shown in.
 *
 * The catalogue holds a couple of hundred; this screen is the short list they
 * picked out of it, and the one place to add to it or take something off. Every
 * other screen (the account form, the budget wizard, the rates list) offers
 * exactly what is here.
 *
 * The currencies amounts are shown in sit at the top, in the order the switch
 * shows them, because that list is read as a picture of the control it drives.
 * Everything else follows underneath. A row is one choice; the rest of what can
 * be done to it is in its menu (`CurrencyRow`).
 */
import { computed, nextTick, ref, watch } from 'vue';
import { CURRENCIES_KEY, CATALOGUE_KEY } from '../application/query-keys';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { MAX_REPORTING_CURRENCIES, type CurrencyUsage } from '@magermoney/contracts';
import { CurrencySelect, RowGroup, Skeleton, useToast } from '@magermoney/ui';
import { PROFILE_KEY, useProfile } from '@/modules/profile';
import { usePageTitle } from '@/shared/layout/page-bar';
import { ApiError } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import {
  addToSwitch,
  makeMain,
  moveInSwitch,
  moveToStart,
  removeFromSwitch,
  type SwitchList,
} from '../domain/switch-list';
import {
  useConnectedCurrencies,
  useCurrencyList,
  useCurrencyCatalogue,
} from '../application/use-currencies';
import { useCurrencyOptions } from '../application/use-currency-options';
import CurrencyRow from './CurrencyRow.vue';

const { t } = useI18n();
const { toast } = useToast();

const { currencies: connected } = useCurrencyList();
const { connect, disconnect, isPending } = useConnectedCurrencies();
const { profile, update, refresh } = useProfile();

/*
 * The catalogue is a couple of hundred rows and no other screen wants it — but
 * this one exists to add a currency out of it, so it is fetched on arrival
 * rather than gated behind opening the picker.
 */
const { currencies: catalogue } = useCurrencyCatalogue();
const { state, retry, retrying } = useReadRegion({
  keys: () => [CURRENCIES_KEY, CATALOGUE_KEY, PROFILE_KEY],
});
const catalogueOptions = useCurrencyOptions(catalogue);
const options = useCurrencyOptions(connected);

const connectedCodes = computed(() => connected.value.map((c) => c.code));

const switchList = computed<SwitchList>(() => ({
  reportingCurrencies: profile.value?.reportingCurrencies ?? [],
  defaultCurrency: profile.value?.defaultCurrency ?? '',
}));
const inSwitch = computed(() => switchList.value.reportingCurrencies);
const full = computed(() => inSwitch.value.length >= MAX_REPORTING_CURRENCIES);

/* Joined once here rather than looked up per row inside the template. */
const rows = computed(() =>
  options.value.map((o, i) => ({ ...o, quoted: connected.value[i]?.rateSource !== null })),
);
const byCode = computed(() => new Map(rows.value.map((r) => [r.code, r])));

/** The switch's own currencies, in the order it shows them. */
const switchRows = computed(() => inSwitch.value.flatMap((c) => byCode.value.get(c) ?? []));
const otherRows = computed(() => rows.value.filter((r) => !inSwitch.value.includes(r.code)));

usePageTitle(() => t('currencies.title'));
/*
 * The picker is an action, not a field: choosing a currency connects it and the
 * control returns to its placeholder. `pending` is never a real currency, so
 * binding it two-way is safe.
 */
const pending = ref('');
/* The picker is single here, so its value is always one code. */
async function onPick(code: string | string[]) {
  pending.value = '';
  if (typeof code !== 'string' || !code) return;
  try {
    await connect(code);
  } catch (e) {
    toast(() => t(errorKeyFor(e, 'currencies.addFailed')));
  }
}

/** Why each currency that was asked to leave is still here, for its own row: an i18n key, and what holds it. */
const refusals = ref<Record<string, { key: string; usage?: CurrencyUsage }>>({});
const refusalOf = (code: string) => {
  const refused = refusals.value[code];
  return refused ? { refusal: t(refused.key), usage: refused.usage } : {};
};
/** What a move or a removal came to, for someone who does not see the list change. */
const said = ref('');
const root = ref<HTMLElement | null>(null);

/*
 * A row that changes lists, moves or leaves takes the focus with it, and the
 * next key press would start from the top of the page. Focus goes back only
 * when that is what happened: somebody who has moved on since is left alone.
 */
function refocus(testid: string) {
  const at = document.activeElement;
  if (at && at !== document.body) return;
  root.value
    ?.querySelector<HTMLElement>(`[data-testid="${testid}"]`)
    ?.focus({ preventScroll: true });
}
/* The rows move before the server answers, and once more if it refuses. */
const held = ref<string>();
watch(
  switchRows,
  () => {
    if (held.value) refocus(held.value);
  },
  { flush: 'post' },
);

/** What is being taken off the list now. */
let leaving: Promise<unknown> | undefined;
const removing = ref(false);
/** Changes of the switch the server has not answered yet. */
const saving = new Set<Promise<unknown>>();

/** The words for a main currency that is no longer the one it was, or nothing. */
const newMain = (before: string): string[] => {
  const now = switchList.value.defaultCurrency;
  return now === before
    ? []
    : [t('currencies.nowMain', { name: byCode.value.get(now)?.name ?? now })];
};

async function remove(code: string) {
  delete refusals.value[code];
  const order = [...switchRows.value, ...otherRows.value];
  const at = order.findIndex((r) => r.code === code);
  const neighbour = order[at + 1] ?? order[at - 1];
  const main = switchList.value.defaultCurrency;
  removing.value = true;
  try {
    /* An order on its way may still name this currency: it goes first. */
    leaving = Promise.allSettled([...saving])
      .then(() => disconnect(code))
      // The server has taken it out of the switch as well, and may have named another one main.
      .then(refresh);
    await leaving;
  } catch (e) {
    refusals.value[code] = {
      key: errorKeyFor(e, 'currencies.removeFailed'),
      usage: e instanceof ApiError ? e.usage : undefined,
    };
    return;
  } finally {
    leaving = undefined;
    removing.value = false;
  }
  await nextTick();
  said.value = [t('currencies.removed', { name: order[at]?.name ?? code }), ...newMain(main)].join(
    '. ',
  );
  if (neighbour) refocus(`currency-more-${neighbour.code}`);
}

/* One toast for a run of moves kept on the device, not one per arrow press. The same for a run refused together. */
const PARKED_TOAST = 'switch-parked';
const FAILED_TOAST = 'switch-failed';

/**
 * Every change to the switch goes through here, so the disabled states above
 * and the request below cannot disagree: a move the rules refuse returns null,
 * and nothing is sent. A change made while a currency is leaving waits for it:
 * the server would refuse a list that still names it. `keep` is what the focus
 * stays on. Says whether anything was changed.
 */
async function applySwitch(
  change: (now: SwitchList) => SwitchList | null,
  keep: string,
): Promise<boolean> {
  await leaving?.catch(() => undefined);
  const next = change(switchList.value);
  if (!next) return false;
  held.value = keep;
  const sending = update(next);
  saving.add(sending);
  try {
    // Kept on the device until there is a connection: the list shows it already.
    if ((await sending) === 'parked') toast(t('offline.saved'), { id: PARKED_TOAST });
  } catch (e) {
    toast(() => t(errorKeyFor(e, 'currencies.switchFailed')), { id: FAILED_TOAST });
  } finally {
    saving.delete(sending);
  }
  await nextTick();
  refocus(keep);
  if (saving.size === 0) held.value = undefined;
  return true;
}

/*
 * A row that is ticked leaves for the other list, and the next one comes under
 * the finger. The second tap of a double tap is not a choice of that one. Only
 * a pointer has this trouble (`detail` counts its clicks): the keyboard goes
 * with its row.
 */
const DOUBLE_TAP_MS = 350;
let lastTap = { code: '', at: Number.NEGATIVE_INFINITY };
function guardTap(event: MouseEvent) {
  const code = (event.target as Element)
    .closest('[data-testid^="currency-choice-"]')
    ?.getAttribute('data-testid');
  if (!code || event.detail === 0) return;
  const at = performance.now();
  if (code !== lastTap.code && at - lastTap.at < DOUBLE_TAP_MS) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  lastTap = { code, at };
}

async function toggle(code: string) {
  const main = switchList.value.defaultCurrency;
  await applySwitch(
    (now) =>
      now.reportingCurrencies.includes(code) ? removeFromSwitch(now, code) : addToSwitch(now, code),
    `switch-toggle-${code}`,
  );
  const words = newMain(main);
  if (words.length > 0) said.value = words.join('. ');
}

async function makeItMain(code: string) {
  const main = switchList.value.defaultCurrency;
  await applySwitch((now) => makeMain(now, code), `currency-more-${code}`);
  said.value = newMain(main).join('. ');
}

async function move(code: string, to: 'first' | -1 | 1) {
  const moved = await applySwitch(
    (now) => (to === 'first' ? moveToStart(now, code) : moveInSwitch(now, code, to)),
    `currency-more-${code}`,
  );
  if (!moved) return;
  /* Read back rather than remembered: a refused move says the place it went back to. */
  said.value = t('currencies.moved', {
    name: byCode.value.get(code)?.name ?? code,
    n: inSwitch.value.indexOf(code) + 1,
    total: inSwitch.value.length,
  });
}
</script>

<template>
  <section ref="root" class="pb-8" @click.capture="guardTap">
    <!-- The bar carries this on a phone; a wide window's bar carries the links. -->
    <h1 class="sr-only text-2xl font-semibold tracking-[-0.01em] md:not-sr-only">
      {{ t('currencies.title') }}
    </h1>
    <p class="text-muted-foreground mt-1 text-xs">
      {{ t('currencies.hint') }}
    </p>

    <ReadProblem
      v-if="hasReadProblem(state)"
      :state="state"
      :title="t('readState.currencies')"
      :pending="retrying"
      @retry="retry"
    />
    <Skeleton v-else-if="state === 'loading'" class="mt-4 h-12 w-full" />

    <div v-if="state === 'ready'" class="mt-4">
      <!-- No `:key` to force a remount: `onPick` clears `pending` itself, and
           remounting would rebuild a list of two hundred rows on every add. -->
      <CurrencySelect
        v-model="pending"
        :options="catalogueOptions"
        :disabled-codes="connectedCodes"
        :disabled-label="t('currencies.alreadyAdded')"
        :label="t('currencies.add')"
        :placeholder="t('currencySelect.placeholder')"
        :search-placeholder="t('currencySelect.search')"
        :empty-label="t('currencySelect.empty')"
        :fiat-label="t('currencySelect.fiat')"
        :crypto-label="t('currencySelect.crypto')"
        :disabled="isPending"
        data-testid="currencies-picker"
        @update:model-value="onPick"
      />
    </div>

    <p
      v-if="state === 'ready' && connected.length === 0"
      class="mt-4 text-sm text-muted-foreground"
    >
      {{ t('readState.currenciesEmpty') }}
    </p>

    <template v-if="state === 'ready' && connected.length > 0">
      <section class="mt-6" aria-labelledby="switch-heading">
        <div class="flex items-baseline justify-between gap-3">
          <h2 id="switch-heading" class="text-sm font-medium">
            {{ t('currencies.switchSection') }}
          </h2>
          <!-- The counter is the answer to "why can I not tick this one". -->
          <span
            class="text-muted-foreground shrink-0 font-mono text-xs tabular-nums"
            data-testid="switch-count"
            >{{
              t('currencies.switchCount', { n: inSwitch.length, max: MAX_REPORTING_CURRENCIES })
            }}</span
          >
        </div>
        <p class="text-muted-foreground mt-1 text-sm leading-relaxed">
          {{ t('currencies.switchHint') }}
        </p>

        <RowGroup
          class="mt-3"
          :aria-label="t('currencies.switchSection')"
          data-testid="switch-list"
        >
          <CurrencyRow
            v-for="(c, i) in switchRows"
            :key="c.code"
            :data-testid="`switch-row-${c.code}`"
            :currency="c"
            :quoted="c.quoted"
            shown
            :locked="switchRows.length < 2"
            :main="c.code === switchList.defaultCurrency"
            :first="i === 0"
            :last="i === switchRows.length - 1"
            :only="connected.length < 2"
            :busy="isPending || removing"
            v-bind="refusalOf(c.code)"
            @toggle="toggle(c.code)"
            @move="move(c.code, $event)"
            @make-main="makeItMain(c.code)"
            @remove="remove(c.code)"
          />
        </RowGroup>
        <!-- Said once, next to the list it applies to, rather than on every row. -->
        <p
          v-if="switchRows.length < 2"
          class="text-muted-foreground mt-2 text-xs"
          data-testid="switch-last-note"
        >
          {{ t('currencies.lastInSwitch') }}
        </p>
      </section>

      <section v-if="otherRows.length > 0" class="mt-8" aria-labelledby="others-heading">
        <h2 id="others-heading" class="text-sm font-medium">
          {{ t('currencies.others') }}
        </h2>
        <p class="text-muted-foreground mt-1 text-sm leading-relaxed">
          {{ full ? t('currencies.switchFull') : t('currencies.othersHint') }}
        </p>
        <RowGroup class="mt-3" :aria-label="t('currencies.others')" data-testid="currencies-list">
          <CurrencyRow
            v-for="c in otherRows"
            :key="c.code"
            :data-testid="`currency-row-${c.code}`"
            :currency="c"
            :quoted="c.quoted"
            :shown="false"
            :locked="full"
            :only="connected.length < 2"
            :busy="isPending || removing"
            v-bind="refusalOf(c.code)"
            @toggle="toggle(c.code)"
            @remove="remove(c.code)"
          />
        </RowGroup>
      </section>
    </template>
    <p class="sr-only" role="status" data-testid="currencies-said">
      {{ said }}
    </p>
  </section>
</template>
