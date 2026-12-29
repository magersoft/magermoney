import { computed, type ComputedRef } from 'vue';
import { skipToken, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { WriteOutcome } from '@/shared/api/offline-write';
import { useOwnerId } from '@/shared/api/use-api';
import {
  answerMoved,
  dismissUnsaved,
  keepPresent,
  ownerOf,
  retryUnsaved,
  UNSAVED_KEY,
  type MovedAnswer,
  type UnsavedWrite,
} from '@/shared/api/unsaved-writes';

/**
 * The signed-in person's writes that never got saved, as the watch keeps them.
 * Read from the cache and never fetched: there is nothing to fetch them from,
 * and a fetch racing the watch could put back a list from before the last
 * refusal.
 *
 * The list itself comes back from IndexedDB without passing the watch, so it is
 * read by owner too: a sign-out that never ran (a session that lapsed with the
 * tab closed) must not show the next person someone else's amounts, nor let
 * them send those again as their own.
 */
export function useUnsavedWrites(): {
  writes: ComputedRef<UnsavedWrite[]>;
  retry: (id: string) => Promise<WriteOutcome>;
  /** Of an edit whose record was changed elsewhere: that one stays, and the rest of theirs goes out. */
  keepNow: (id: string) => Promise<WriteOutcome>;
  /** Of a write refused over a balance: what the person has chosen. */
  answer: (id: string, choice: MovedAnswer) => Promise<WriteOutcome>;
  dismiss: (id: string) => void;
} {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  const { data } = useQuery<UnsavedWrite[]>({ queryKey: UNSAVED_KEY, queryFn: skipToken });
  return {
    // Signed out, nobody is the owner: every write records one.
    writes: computed(() => (data.value ?? []).filter((w) => ownerOf(w.variables) === ownerId())),
    retry: (id) => retryUnsaved(qc, id),
    keepNow: (id) => keepPresent(qc, id),
    answer: (id, choice) => answerMoved(qc, id, choice),
    dismiss: (id) => dismissUnsaved(qc, id),
  };
}
