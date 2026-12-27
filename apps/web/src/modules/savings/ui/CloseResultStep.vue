<script setup lang="ts">
/**
 * The second step: the month as it will be frozen, and the comment it will be
 * frozen with. Everything above the comment is a live preview — a balance
 * recorded on the first step is already in it — and nothing is stored until
 * the button under it is pressed.
 *
 * Two things hold the action back, and each says so where the person reads:
 * no connection (the close is online only, ADR 0012), and a plan the server
 * cannot price today (it would refuse the close with it). The offline line is
 * a status, not an alert: nothing went wrong, the step simply waits.
 *
 * While amounts are hidden the comment is off the page, as it may name one, and
 * a button to show it stands in its place, whether there is a comment or not;
 * the draft waits in the screen that owns it.
 *
 * In a retake the comment is the reason for it and is required; the field
 * opens with the comment the month already has.
 */
import { computed, useId, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { SNAPSHOT_COMMENT_MAX } from '@magermoney/contracts';
import type { Money, MonthResult } from '@magermoney/domain';
import { HiddenField, useHiddenField } from '@magermoney/ui';
import type { Unpriced } from '@/modules/snapshots';
import MonthBreakdown from './MonthBreakdown.vue';

defineProps<{
  preview: MonthResult;
  before: Money | null;
  beforeLabel: string;
  unpriced: Unpriced;
  unpricedPlan: string | null;
  retake: boolean;
  online: boolean;
}>();
const comment = defineModel<string>('comment', { required: true });

const { t } = useI18n();
const fieldId = useId();
const hintId = useId();
/** The counter appears only near the limit: a number from the first letter is noise. */
const left = computed(() => SNAPSHOT_COMMENT_MAX - comment.value.length);
const nearLimit = computed(() => left.value <= 50);
const { hidden, focus } = useHiddenField(useTemplateRef<HTMLElement>('field'));
</script>

<template>
  <div class="flex flex-col gap-5">
    <MonthBreakdown
      :result="preview"
      :before="before"
      :before-label="beforeLabel"
      :after-label="t('close.result.now')"
      :unpriced-accounts="unpriced.accounts"
      :unpriced-inflows="unpriced.inflows"
      :plan-unpriced="unpricedPlan !== null"
    />

    <p
      v-if="unpricedPlan"
      class="rounded-xl bg-surface px-4 py-3 text-sm text-warning shadow-card"
      data-testid="close-plan-unpriced"
    >
      {{ t('close.result.planUnpriced', { code: unpricedPlan }) }}
    </p>

    <div class="flex flex-col gap-2">
      <div class="flex items-baseline justify-between gap-3">
        <label :for="fieldId" class="text-sm font-medium text-ink">
          {{ retake ? t('close.result.retakeComment') : t('close.result.comment') }}
          <span v-if="!retake" class="font-normal text-muted-foreground">
            · {{ t('close.result.optional') }}
          </span>
        </label>
        <span
          v-if="nearLimit && !hidden"
          class="text-xs text-muted-foreground tabular-nums"
          aria-live="polite"
        >
          {{ left }}
        </span>
      </div>
      <div
        class="rounded-xl bg-surface px-4 py-3 shadow-card outline-offset-2 focus-within:outline-2 focus-within:outline-solid focus-within:outline-ring"
      >
        <HiddenField
          v-if="hidden"
          :id="fieldId"
          ref="field"
          class="min-h-15 w-full text-sm outline-none"
          :on-revealed="focus"
        />
        <textarea
          v-else
          :id="fieldId"
          ref="field"
          v-model="comment"
          rows="3"
          :maxlength="SNAPSHOT_COMMENT_MAX"
          :required="retake"
          :aria-describedby="hintId"
          class="block w-full resize-none bg-transparent text-sm text-ink outline-none placeholder:text-muted-foreground"
          data-testid="close-comment"
        />
      </div>
      <p :id="hintId" class="text-xs text-muted-foreground">
        {{ retake ? t('close.result.retakeHint') : t('close.result.commentHint') }}
      </p>
    </div>

    <p
      v-if="!online"
      role="status"
      class="rounded-xl bg-surface-sunken px-4 py-3 text-sm text-ink"
      data-testid="close-offline"
    >
      {{ retake ? t('close.result.offlineRetake') : t('close.result.offline') }}
    </p>
  </div>
</template>
