<script setup lang="ts">
/**
 * One owned thing and every opinion anyone has had about what it is worth.
 *
 * The journal is the point of this screen: a single current value hides that
 * the car was worth 30 000 last September and 28 000 the January before, and
 * that difference is the only thing that makes the number trustworthy. The
 * latest row is the value everywhere else in the app; the rest is why.
 */
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { PlusIcon } from '@lucide/vue';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { formatOwnMoney } from '@/shared/money/format';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AmountLockup,
  Button,
  RowGroup,
  Skeleton,
  amountsHidden,
  revealFirst,
  useToast,
  type AmountLocale,
} from '@magermoney/ui';
import { deleteErrorKeyFor } from '@/shared/api/error-messages';
import { formatDay, type DateLocale } from '@/shared/dates/format';
import { useDeletionEnd } from '@/shared/forms';
import { usePageAction, useRecordTitle, fitsBar } from '@/shared/layout/page-bar';
import { useCurrencies } from '@/modules/currencies';
import { valuationsKey, ASSETS_KEY, useAssets } from '../application/use-assets';
import { useArchiveAsset, useDeleteValuation } from '../application/use-asset-mutations';
import { useValuations } from '../application/use-valuations';
import AssetRow from './AssetRow.vue';
import ValuationSheet from './ValuationSheet.vue';

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const { toast } = useToast();
const amountLocale = computed(() => locale.value as AmountLocale);
const uiLocale = computed(() => locale.value as DateLocale);

const id = computed(() => String(route.params.id));
const { assets, dtos } = useAssets();
const { state, retry, retrying } = useReadRegion({ keys: () => [ASSETS_KEY] });
const asset = computed(() => assets.value.find((a) => a.id === id.value));
// Before the first valuation even the purchase price may be absent.
const currencies = useCurrencies();
const currency = computed(() => dtos.value.find((a) => a.id === id.value)?.currency ?? '');
const scale = computed(() => {
  return currencies.value.find((c) => c.code === currency.value)?.scale ?? 2;
});
const journal = useValuations(id);
const {
  state: journalState,
  retry: journalRetry,
  retrying: journalRetrying,
} = useReadRegion({ keys: () => [valuationsKey(id.value)] });
const { remove, isPending: dropping } = useDeleteValuation(id.value);
const { archive, isPending: deleting } = useArchiveAsset();

const valuing = ref(false);
const confirmDelete = ref(false);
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
  disabled: !asset.value,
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
async function deleteAsset() {
  if (!revealFirst() || !asset.value) return;
  const { id } = asset.value;
  await deletion(() => archive(id), {
    done: () => toast.success(t('assets.deleted')),
    failed(e) {
      const said = toast.error(() => t(deleteErrorKeyFor(e, 'assets.deleteFailed')));
      return () => toast.dismiss(said);
    },
  });
}

/** The valuation the person is asked about; kept while the question closes, so its words do not change on the way. */
const doomed = ref<{ id: string; valuedOn: string }>();
const confirmDrop = ref(false);
function askToDrop(valuation: { id: string; valuedOn: string }) {
  doomed.value = valuation;
  confirmDrop.value = revealFirst();
}
/** What the asset is worth without it: the newest day counts, so only its going changes anything. */
const dropBody = computed(() => {
  const [latest, before] = journal.valuations.value;
  if (doomed.value?.id !== latest?.id) return t('assets.dropOld');
  return before
    ? t('assets.dropLatest', { date: formatDay(before.valuedOn, uiLocale.value) })
    : t('assets.dropOnly');
});

const history = useTemplateRef<HTMLElement>('history');
/* The row goes by itself, and the screen is the asset's. */
const drop = useDeletionEnd('valuation', () => undefined);
async function dropValuation() {
  if (!revealFirst() || !doomed.value) return;
  const { id } = doomed.value;
  await drop(() => remove(id), {
    /* Its button is gone with the row, and the focus would be with it. */
    done: () => void nextTick(() => history.value?.focus()),
    failed(e) {
      const said = toast.error(() => t(deleteErrorKeyFor(e, 'assets.dropFailed')));
      return () => toast.dismiss(said);
    },
  });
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

    <Skeleton v-else-if="state === 'loading'" class="h-32 w-full rounded-xl" />

    <p v-else-if="missing" class="text-muted-foreground text-sm" data-testid="asset-missing">
      {{ t('assets.form.missing') }}
    </p>

    <template v-else-if="asset">
      <div class="bg-surface shadow-card rounded-xl">
        <AssetRow :asset="asset" />
      </div>

      <!--
        What it has done since it was bought. Only shown when both numbers
        exist: a change against a price nobody recorded is not a change.
      -->
      <p
        v-if="sincePurchase"
        class="text-muted-foreground px-1 text-sm"
        data-testid="asset-since-purchase"
      >
        {{ sincePurchase }}
      </p>

      <div class="flex flex-wrap gap-3">
        <Button
          class="min-h-11 rounded-xl px-4"
          data-testid="asset-revalue-open"
          @click="valuing = true"
        >
          {{ t('assets.revalue') }}
        </Button>
        <Button as-child variant="ghost" class="min-h-11 rounded-xl px-4">
          <RouterLink :to="{ name: 'asset-edit', params: { id } }" data-testid="asset-edit-link">
            {{ t('assets.edit') }}
          </RouterLink>
        </Button>
      </div>

      <section class="flex flex-col gap-2">
        <h2 ref="history" tabindex="-1" class="px-1 text-sm font-medium outline-none">
          {{ t('assets.journal') }}
        </h2>

        <ReadProblem
          v-if="hasReadProblem(journalState)"
          :state="journalState"
          :title="t('readState.valuations')"
          :pending="journalRetrying"
          @retry="journalRetry"
        />
        <Skeleton v-else-if="journalState === 'loading'" class="h-24 w-full rounded-xl" />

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
                  @click="askToDrop(v)"
                >
                  {{ t('assets.remove') }}
                </Button>
              </div>
            </div>
          </li>
        </RowGroup>
      </section>

      <div class="pt-2">
        <Button
          variant="destructive"
          class="min-h-11 rounded-xl px-4 aria-disabled:opacity-50"
          :aria-disabled="deleting || undefined"
          data-testid="asset-delete"
          @click="confirmDelete = !deleting && revealFirst()"
        >
          {{ t('assets.delete') }}
        </Button>
      </div>

      <AlertDialog v-model:open="confirmDelete">
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{{ t('assets.deleteTitle', { name: asset.name }) }}</AlertDialogTitle>
            <AlertDialogDescription>
              {{
                t(
                  asset.countsInTotal && asset.value
                    ? 'assets.deleteBody'
                    : 'assets.deleteUncounted',
                )
              }}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="asset-delete-cancel">
              {{ t('assets.cancel') }}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              :disabled="deleting"
              data-testid="asset-delete-confirm"
              @click="deleteAsset"
            >
              {{ t('assets.delete') }}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog v-model:open="confirmDrop">
        <AlertDialogContent v-if="doomed">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {{ t('assets.dropTitle', { date: formatDay(doomed.valuedOn, uiLocale) }) }}
            </AlertDialogTitle>
            <AlertDialogDescription>{{ dropBody }}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="valuation-remove-cancel">
              {{ t('assets.cancel') }}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              :disabled="dropping"
              data-testid="valuation-remove-confirm"
              @click="dropValuation"
            >
              {{ t('assets.drop') }}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ValuationSheet
        v-model:open="valuing"
        :asset-id="asset.id"
        :currency="currency"
        :scale="scale"
      />
    </template>
  </section>
</template>
