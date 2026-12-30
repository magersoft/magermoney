<script setup lang="ts">
/**
 * One owned thing and every opinion anyone has had about what it is worth.
 *
 * The latest valuation leads. Its date and inclusion in totals stay beside
 * it, with the older values below for comparison.
 */
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { PlusIcon } from '@lucide/vue';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { formatOwnMoney } from '@/shared/money/format';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import type { AssetDto, ValuationDto } from '@magermoney/contracts';
import {
  type AmountLocale,
  AmountLockup,
  Button,
  HeroAmount,
  RowGroup,
  SkeletonHead,
  SkeletonRows,
  amountsHidden,
  useToast,
} from '@magermoney/ui';
import { deleteErrorKeyFor, staysFor } from '@/shared/api/error-messages';
import { formatDay, type DateLocale } from '@/shared/dates/format';
import {
  DeleteQuestion,
  useDeleteQuestion,
  useDeletionEnd,
  useOneWrite,
  type Say,
} from '@/shared/forms';
import { usePageAction, useRecordTitle, fitsBar } from '@/shared/layout/page-bar';
import { DisplayEquivalent } from '@/modules/rates';
import { useCurrencies } from '@/modules/currencies';
import { valuationsKey, ASSETS_KEY, useAssets } from '../application/use-assets';
import { useArchiveAsset, useDeleteValuation } from '../application/use-asset-mutations';
import { useValuations } from '../application/use-valuations';
import ValuationSheet from './ValuationSheet.vue';

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const { toast } = useToast();
const amountLocale = computed(() => locale.value as AmountLocale);
const uiLocale = computed(() => locale.value as DateLocale);

const id = computed(() => String(route.params.id));
const { assets, dtos } = useAssets();
const { state, retry, retrying } = useReadRegion({
  keys: () => [ASSETS_KEY],
  has: () => asset.value !== undefined,
});
const asset = computed(() => assets.value.find((a) => a.id === id.value));
// Before the first valuation even the purchase price may be absent.
const currencies = useCurrencies();
const dto = computed(() => dtos.value.find((a) => a.id === id.value));
const currency = computed(() => dto.value?.currency ?? '');
/** The worth is an amount in the money of the asset; a valuation does not say which. */
const says: Say = (field, of) =>
  field === 'value' && typeof of.value === 'string'
    ? { value: of.value, code: typeof of.currency === 'string' ? of.currency : currency.value }
    : undefined;
const scale = computed(() => {
  return currencies.value.find((c) => c.code === currency.value)?.scale ?? 2;
});
const journal = useValuations(id);
const {
  state: journalState,
  retry: journalRetry,
  retrying: journalRetrying,
} = useReadRegion({ keys: () => [valuationsKey(id.value)] });
const { remove } = useDeleteValuation(id.value);
const { archive } = useArchiveAsset();
const writes = useOneWrite();
const EDIT = '-ms-3 h-auto min-h-11 max-w-full self-start whitespace-normal';

const valuing = ref(false);
const question = useDeleteQuestion<AssetDto>();
const missing = computed(() => state.value === 'ready' && !asset.value);

useRecordTitle(
  () => asset.value?.name,
  () => t('assets.detailTitle'),
);
usePageAction(() => ({
  label: t('assets.revalue'),
  icon: PlusIcon,
  ariaLabel: t('assets.revalueNamed', { name: asset.value?.name ?? '' }),
  onSelect: () => (valuing.value = true),
  disabled: !asset.value || writes.busy.value,
  testid: 'asset-revalue',
}));

/**
 * The move against what it cost. Both amounts are in the asset's own currency,
 * so no rate is involved and the figure is exact.
 */
const sincePurchase = computed(() => {
  const a = asset.value;
  /* Gained or lost is an amount too. */
  if (amountsHidden() || !a?.value || !a.purchasePrice) return null;
  const diff = a.value.subtract(a.purchasePrice);
  if (diff.isErr()) return null;
  const moved = diff.value;
  return t(moved.isNegative() ? 'assets.lostSince' : 'assets.gainedSince', {
    amount: formatOwnMoney(moved.isNegative() ? moved.multiply('-1') : moved, amountLocale.value),
    price: formatOwnMoney(a.purchasePrice, amountLocale.value),
  });
});

/**
 * Deleting is archiving underneath: the asset and its journal keep their rows,
 * and every list and total leaves them out from then on.
 */
const deletion = useDeletionEnd('asset', () =>
  router.replace({ name: 'savings', query: { tab: 'assets' } }),
);
async function deleteAsset(record: AssetDto) {
  await writes.run('delete', () =>
    deletion(() => archive(record), {
      done: () => toast.success(t('assets.deleted')),
      failed(e) {
        if (question.askAgain(e)) return () => {};
        const key = () => deleteErrorKeyFor(e, 'assets.deleteFailed');
        const said = toast.error(() => t(key()), staysFor(key()));
        return () => toast.dismiss(said);
      },
    }),
  );
}

const dropping = useDeleteQuestion<ValuationDto>();
const dropTitle = computed(() => {
  const day = dropping.about.value?.valuedOn;
  return day ? t('assets.dropTitle', { date: formatDay(day, uiLocale.value) }) : '';
});
/** What the asset is worth without it: the newest day counts, so only its going changes anything. */
const dropBody = computed(() => {
  const [latest, before] = journal.valuations.value;
  if (dropping.about.value?.id !== latest?.id) return t('assets.dropOld');
  return before
    ? t('assets.dropLatest', { date: formatDay(before.valuedOn, uiLocale.value) })
    : t('assets.dropOnly');
});

const history = useTemplateRef<HTMLElement>('history');
/* The row goes by itself, and the screen is the asset's. */
const drop = useDeletionEnd('valuation', () => undefined);
async function dropValuation(record: ValuationDto) {
  await writes.run('drop:' + record.id, () =>
    drop(() => remove(record), {
      /* Its button is gone with the row, and the focus would be with it. */
      done: () => void nextTick(() => history.value?.focus()),
      failed(e) {
        if (dropping.askAgain(e)) return () => {};
        const key = () => deleteErrorKeyFor(e, 'assets.dropFailed');
        const said = toast.error(() => t(key()), staysFor(key()));
        return () => toast.dismiss(said);
      },
    }),
  );
}
</script>

<template>
  <section class="flex flex-col gap-5 pb-8">
    <h1
      class="text-lg font-semibold tracking-[-0.01em] wrap-anywhere hyphens-auto md:text-2xl"
      :class="fitsBar(asset?.name ?? '') && 'sr-only md:not-sr-only'"
    >
      {{ asset?.name ?? t('assets.detailTitle') }}
    </h1>

    <div v-if="hasReadProblem(state)" data-testid="asset-error">
      <ReadProblem
        :state="state"
        :title="t('assets.error.title')"
        :pending="retrying"
        @retry="retry"
      />
    </div>

    <div v-else-if="state === 'loading'" class="flex flex-col gap-5">
      <SkeletonHead :lines="2" />
      <SkeletonRows title />
    </div>

    <p v-else-if="missing" class="text-muted-foreground text-sm" data-testid="asset-missing">
      {{ t('assets.form.missing') }}
    </p>

    <template v-else-if="asset">
      <div class="flex flex-col gap-1">
        <HeroAmount
          v-if="asset.value"
          :amount="asset.value.toString()"
          :code="asset.value.currency.code"
          :scale="asset.value.currency.scale"
          :locale="amountLocale"
          data-testid="asset-price"
        />
        <DisplayEquivalent
          v-if="asset.value"
          data-testid="asset-equivalent"
          :amount="asset.value.toString()"
          :currency="asset.value.currency.code"
          class="text-muted-foreground"
        />
        <p class="text-sm text-muted-foreground">
          {{
            asset.valuedOn
              ? t('assets.valuedOn', { date: formatDay(asset.valuedOn, uiLocale) })
              : t('assets.neverValued')
          }}
          <span v-if="!asset.countsInTotal"> · {{ t('assets.notCounted') }}</span>
        </p>
        <p v-if="sincePurchase" class="text-sm wrap-anywhere" data-testid="asset-since-purchase">
          {{ sincePurchase }}
        </p>
        <Button v-if="!writes.busy.value" as-child variant="ghost" :class="EDIT">
          <RouterLink :to="{ name: 'asset-edit', params: { id } }" data-testid="asset-edit-link">
            {{ t('assets.edit') }}
          </RouterLink>
        </Button>
        <!-- A link cannot be off, and while something is written it has to be seen that it is. -->
        <Button v-else disabled variant="ghost" :class="EDIT" data-testid="asset-edit-link">
          {{ t('assets.edit') }}
        </Button>
      </div>

      <section class="flex flex-col gap-2">
        <h2 ref="history" tabindex="-1" class="text-base font-medium outline-none">
          {{ t('assets.journal') }}
        </h2>

        <ReadProblem
          v-if="hasReadProblem(journalState)"
          :state="journalState"
          :title="t('readState.valuations')"
          :pending="journalRetrying"
          @retry="journalRetry"
        />
        <SkeletonRows v-else-if="journalState === 'loading'" />

        <p
          v-else-if="journal.valuations.value.length === 0"
          class="text-muted-foreground px-1 text-sm"
          data-testid="asset-journal-empty"
        >
          {{ t('assets.journalEmpty') }}
        </p>

        <RowGroup v-else :aria-label="t('assets.journal')">
          <li v-for="v in journal.valuations.value" :key="v.id" class="min-w-0">
            <div class="flex min-h-11 flex-wrap items-center gap-x-3 px-4 py-3">
              <span class="text-muted-foreground flex-[1_1_5rem] text-sm">
                {{ formatDay(v.valuedOn, uiLocale) }}
              </span>
              <div class="ms-auto flex max-w-full flex-wrap items-center justify-end gap-x-2">
                <AmountLockup
                  :amount="v.value"
                  :code="asset.value?.currency.code ?? ''"
                  :scale="asset.value?.currency.scale ?? 2"
                  :locale="amountLocale"
                  class="text-sm"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  class="min-h-11 px-2"
                  :data-testid="`valuation-remove-${v.id}`"
                  :aria-label="
                    t('assets.removeValuation', { date: formatDay(v.valuedOn, uiLocale) })
                  "
                  :disabled="writes.busy.value"
                  :pending="writes.is('drop:' + v.id)"
                  :pending-label="t('pending.deleting')"
                  reserve
                  @click="dropping.ask(v)"
                >
                  {{ t('assets.remove') }}
                </Button>
              </div>
            </div>
          </li>
        </RowGroup>
      </section>

      <div v-if="journalState !== 'loading'" class="pt-2">
        <Button
          variant="destructive"
          class="min-h-11 rounded-xl px-4"
          :disabled="writes.busy.value"
          :pending="writes.is('delete')"
          :pending-label="t('pending.deleting')"
          data-testid="asset-delete"
          @click="question.ask(dto)"
        >
          {{ t('assets.delete') }}
        </Button>
      </div>

      <DeleteQuestion
        :question="question"
        :title="t('assets.deleteTitle', { name: question.about.value?.name ?? asset.name })"
        :body="
          t(asset.countsInTotal && asset.value ? 'assets.deleteBody' : 'assets.deleteUncounted')
        "
        :confirm="t('assets.delete')"
        :cancel="t('assets.cancel')"
        :names="['value', 'valuedOn']"
        :say="says"
        :labels="{ value: 'assets.worth' }"
        destructive
        :busy="writes.is('delete')"
        testid="asset-delete"
        @confirm="deleteAsset"
      />

      <DeleteQuestion
        :question="dropping"
        :title="dropTitle"
        :body="dropBody"
        :confirm="t('assets.drop')"
        :cancel="t('assets.cancel')"
        :names="['value']"
        :say="says"
        :labels="{ value: 'assets.worth' }"
        destructive
        :busy="writes.busy.value"
        testid="valuation-remove"
        @confirm="dropValuation"
      />

      <ValuationSheet
        v-model:open="valuing"
        :asset-id="asset.id"
        :currency="currency"
        :scale="scale"
      />
    </template>
  </section>
</template>
