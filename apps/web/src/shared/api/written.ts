import type { MutationMeta, QueryClient } from '@tanstack/vue-query';
import { WRITTEN_AFTER_LIMIT, type Written } from '@magermoney/contracts';
import { hasAnswer, retryOf } from './unsaved-writes';

/** What a create that moves a balance keeps in its variables to say when it was written (ADR 0008). */
export interface WrittenVars {
  /** The keys of the creates this device had no answer to at the press. */
  after?: string[] | undefined;
  /** The person's answer to a question about balances: what they were shown, and when. */
  answer?: { at: number; over: NonNullable<Written['over']> } | undefined;
}

/**
 * What of the queue the person knew of as they pressed: their own creates that have no
 * answer yet. They may reach the server later than they were made, and are no news.
 */
export function madeAfter(qc: QueryClient, scope: { id: string }): Pick<WrittenVars, 'after'> {
  const after = qc
    .getMutationCache()
    .getAll()
    .filter(
      (m) => m.options.scope?.id === scope.id && m.state.status === 'pending' && !hasAnswer(m),
    )
    .map((m) => (m.state.variables as { idempotencyKey?: unknown } | undefined)?.idempotencyKey)
    .filter((key) => typeof key === 'string')
    .slice(-WRITTEN_AFTER_LIMIT);
  return after.length ? { after } : {};
}

/**
 * How long ago a write was made, for the server to tell its order by. Counted anew at
 * every try. The press is what TanStack stamps a write with, and the stamp outlives a
 * restart and a handover to another tab, so one parked by an earlier release has it too;
 * one sent again from the list of unsaved writes is as old as when it was first made.
 */
export function writtenBy(
  qc: QueryClient,
  variables: WrittenVars,
  meta: MutationMeta | undefined,
): { written: Written } | Record<string, never> {
  const { after, answer } = variables;
  const made =
    answer?.at ??
    retryOf(meta)?.madeAt ??
    qc
      .getMutationCache()
      .getAll()
      .find((m) => m.state.variables === variables)?.state.submittedAt;
  if (!made) return {};
  return {
    written: {
      ago: Math.round(Date.now() - made),
      ...(after && { after }),
      ...(answer && { over: answer.over }),
    },
  };
}
