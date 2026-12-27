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
import { computed, nextTick, ref } from 'vue';
import { CURRENCIES_KEY, CATALOGUE_KEY } from '../application/query-keys';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { MAX_REPORTING_CURRENCIES } from '@magermoney/contracts';
import { CurrencySelect, RowGroup, Skeleton, useToast } from '@magermoney/ui';
import { PROFILE_KEY, useProfile } from '@/modules/profile';
import { usePageTitle } from '@/shared/layout/page-bar';
import { errorKeyFor } from '@/shared/api/error-messages';
import {
  addToSwitch,
  makeMain,
  moveInSwitch,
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
const { profile, update } = useProfile();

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

/** Why each currency that was asked to leave is still here, as i18n keys, for its own row. */
const refusals = ref<Record<string, string>>({});
const refusalOf = (code: string) => {
  const key = refusals.value[code];
  return key ? t(key) : undefined;
};
/** What a move or a removal came to, for someone who does not see the list change. */
const said = ref('');
const root = ref<HTMLElement | null>(null);

/*
 * A row that changes lists or leaves takes the focus with it, and the next key
 * press would start from the top of the page. Focus goes back only when that is
 * what happened: somebody who has moved on since is left alone.
 */
function refocus(testid: string) {
  const at = document.activeElement;
  if (at && at !== document.body) return;
  root.value
    ?.querySelector<HTMLElement>(`[data-testid="${testid}"]`)
    ?.focus({ preventScroll: true });
}

async function remove(code: string) {
  delete refusals.value[code];
  const order = [...switchRows.value, ...otherRows.value];
  const at = order.findIndex((r) => r.code === code);
  const neighbour = order[at + 1] ?? order[at - 1];
  try {
    await disconnect(code);
  } catch (e) {
    refusals.value[code] = errorKeyFor(e, 'currencies.removeFailed');
    return;
  }
  said.value = t('currencies.removed', { name: order[at]?.name ?? code });
  await nextTick();
  if (neighbour) refocus(`currency-more-${neighbour.code}`);
}

/* One toast for a run of moves kept on the device, not one per arrow press. */
const PARKED_TOAST = 'switch-parked';

/**
 * Every change to the switch goes through here, so the disabled states above
 * and the request below cannot disagree: a move the rules refuse returns null,
 * and nothing is sent.
 */
async function applySwitch(next: SwitchList | null) {
  if (!next) return;
  try {
    // Kept on the device until there is a connection: the list shows it already.
    if ((await update(next)) === 'parked') toast(t('offline.saved'), { id: PARKED_TOAST });
  } catch (e) {
    toast(() => t(errorKeyFor(e, 'currencies.switchFailed')));
  }
}

async function toggle(code: string) {
  const held = document.activeElement?.getAttribute('data-testid') === `switch-toggle-${code}`;
  await applySwitch(
    inSwitch.value.includes(code)
      ? removeFromSwitch(switchList.value, code)
      : addToSwitch(switchList.value, code),
  );
  await nextTick();
  if (held) refocus(`switch-toggle-${code}`);
}

async function move(code: string, by: -1 | 1) {
  const next = moveInSwitch(switchList.value, code, by);
  if (!next) return;
  await applySwitch(next);
  await nextTick();
  refocus(`currency-more-${code}`);
  /* Read back rather than taken from `next`: a refused move says the place it went back to. */
  said.value = t('currencies.moved', {
    name: byCode.value.get(code)?.name ?? code,
    n: inSwitch.value.indexOf(code) + 1,
    total: inSwitch.value.length,
  });
}
</script>

<template>
  <section ref="root" class="pb-8">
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
            :busy="isPending"
            :refusal="refusalOf(c.code)"
            @toggle="toggle(c.code)"
            @move="move(c.code, $event)"
            @make-main="applySwitch(makeMain(switchList, c.code))"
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
            :busy="isPending"
            :refusal="refusalOf(c.code)"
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
