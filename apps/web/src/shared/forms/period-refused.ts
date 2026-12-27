import { nextTick } from 'vue';
import { notifyManager } from '@tanstack/vue-query';
import { ApiError } from '@/shared/api/client';

const ENDS = ['activeFrom', 'activeTo'] as const;
type End = (typeof ENDS)[number];

/**
 * The two ends of a period are written apart, so the server may know of one the
 * form has not heard of: the record was ended from another device, and the new
 * start is after that. The end nobody touched is then shown as the record has
 * it, and the form's own check says at the field what is wrong.
 *
 * True when it did; otherwise the refusal is still the form's to tell.
 */
export async function periodRefused(
  refusal: unknown,
  draft: {
    form: Record<End, string>;
    touched: (field: End) => boolean;
    release: (field: End) => void;
  },
  check: () => boolean,
): Promise<boolean> {
  if (!(refusal instanceof ApiError) || refusal.code !== 'active_period_invalid') return false;
  /* The list has been read again by now; the screens are told of it a moment later. */
  await new Promise<void>((told) => notifyManager.schedule(() => told()));
  await nextTick();
  for (const end of ENDS) if (!draft.touched(end)) draft.release(end);
  const { activeFrom, activeTo } = draft.form;
  if (!activeTo || activeTo >= activeFrom) return false;
  check();
  return true;
}
