<script setup lang="ts">
/**
 * Writes made with no connection that the server refused once it came back.
 * Their sheets closed long ago saying the write was kept on the device, so this
 * is the one place that says otherwise: a card above whatever screen is open,
 * for as long as any is left, and the list behind it. No toast as well — a
 * refusal that fades out by itself is a write lost a second time.
 *
 * A refused create is put right in its own form, opened with what it held; the
 * list closes first, so two sheets never stack. Once the form's write is sent
 * or parked, the refused one is let go. An account's form is a screen of its
 * own: it is opened by its address, and lets go of the write itself.
 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { ChevronRightIcon, CloudAlertIcon } from '@lucide/vue';
import { retryingImport, useLazyComponent } from '@/shared/layout/lazy-component';
import SheetFallback from '@/shared/layout/SheetFallback.vue';
import type { UnsavedFix, UnsavedRow } from '../application/describe-unsaved';
import { useUnsavedWrites } from '../application/use-unsaved-writes';

const { t } = useI18n();
const router = useRouter();
const { writes, dismiss } = useUnsavedWrites();
const count = computed(() => writes.value.length);

const listOpen = ref(false);
const {
  component: sheets,
  load,
  slow,
  state,
} = useLazyComponent(retryingImport(() => import('./sheets'), 'UnsavedSheet'));
watch(
  count,
  (n) => {
    if (n) load();
  },
  { immediate: true },
);
/** Mounted once it was first opened: the list asks for accounts and sources, the notice does not. */
const listMounted = ref(false);
function openList() {
  load();
  listMounted.value = true;
  listOpen.value = true;
}

const fixing = ref<{ id: string; fix: Exclude<UnsavedFix, { form: 'account' }> }>();
const formOpen = ref(false);
function putRight(row: UnsavedRow) {
  if (!row.fix) return;
  listOpen.value = false;
  if (row.fix.form === 'account') {
    void router.push({ path: `/accounts/${row.fix.accountId}/edit`, query: { unsaved: row.id } });
    return;
  }
  fixing.value = { id: row.id, fix: row.fix };
  formOpen.value = true;
}
const refused = computed(() => fixing.value && { id: fixing.value.id, key: fixing.value.fix.key });
/** The one the answer is about. It may come late, with another one open in its place. */
function fixed(id: string | undefined) {
  if (id !== undefined) dismiss(id);
}
</script>

<template>
  <div role="status" :data-notice="count > 0 ? '' : undefined" data-testid="unsaved-status">
    <button
      v-if="count > 0"
      type="button"
      aria-haspopup="dialog"
      :aria-expanded="listOpen"
      data-testid="unsaved-notice"
      class="bg-surface shadow-card focus-visible:outline-ring mb-4 flex min-h-14 w-full items-center gap-3 rounded-xl px-4 py-3 text-left outline-offset-2 focus-visible:outline-2"
      @click="openList"
    >
      <span class="bg-warning/15 text-warning grid size-9 shrink-0 place-items-center rounded-full">
        <CloudAlertIcon class="size-5" aria-hidden="true" />
      </span>
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-semibold">{{
          t('unsaved.notice', { n: count }, count)
        }}</span>
        <span class="text-muted-foreground block text-xs">{{ t('unsaved.noticeHint') }}</span>
      </span>
      <ChevronRightIcon class="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
    </button>
  </div>

  <SheetFallback
    v-if="listOpen && !sheets && (state === 'failed' || slow)"
    v-model:open="listOpen"
    :title="t('unsaved.title')"
    list
    :state="state === 'failed' || state === 'late' ? state : 'loading'"
  />
  <template v-if="sheets && listMounted">
    <sheets.UnsavedSheet v-model:open="listOpen" @fix="putRight">
      <template #update>
        <slot name="update" />
      </template>
    </sheets.UnsavedSheet>

    <sheets.RecordBalanceSheet
      v-if="fixing?.fix.form === 'balance'"
      v-model:open="formOpen"
      :account-id="fixing.fix.accountId"
      :draft="fixing.fix.draft"
      :refused="refused"
      @saved="fixed"
    />
    <sheets.SpendSheet
      v-else-if="fixing?.fix.form === 'spend'"
      v-model:open="formOpen"
      :draft="fixing.fix.draft"
      :refused="refused"
      @saved="fixed"
    />
    <sheets.TransferSheet
      v-else-if="fixing?.fix.form === 'transfer'"
      v-model:open="formOpen"
      :draft="fixing.fix.draft"
      :refused="refused"
      @saved="fixed"
    />
    <sheets.InflowSheet
      v-else-if="fixing?.fix.form === 'inflow'"
      v-model:open="formOpen"
      :draft="fixing.fix.draft"
      :refused="refused"
      @saved="fixed"
    />
    <sheets.InflowSheet
      v-else-if="fixing?.fix.form === 'inflow-edit'"
      v-model:open="formOpen"
      :inflow="fixing.fix.inflow"
      :over="fixing.fix.over"
      :refused="refused"
      @saved="fixed"
    />
  </template>
</template>
