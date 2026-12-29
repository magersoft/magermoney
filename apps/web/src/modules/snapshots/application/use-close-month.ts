import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { CloseMonthInput } from '@magermoney/contracts';
import { monthKey, type YearMonth } from '@magermoney/domain';
import { useIntent } from '@/shared/api/idempotency';
import { useApi } from '@/shared/api/use-api';
import { todayIso } from '@/shared/dates/today';
import { snapshotsApi } from '../infrastructure/snapshots-api';
import { afterAnswer } from './write-back';

/**
 * Closing a month. The server takes the Snapshot itself, from what it holds at
 * that moment (ADR 0019), so the close is online only (ADR 0012): it is not
 * registered for the offline queue, and with no connection it fails at once
 * instead of being kept on the device to freeze, days later, figures the
 * person never saw. The intent's `Idempotency-Key` travels in the mutation's
 * variables (ADR 0007): a second tap after a lost answer gets the first
 * Snapshot back rather than a 409.
 */
export function useCloseMonth() {
  const api = snapshotsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: CloseMonthInput; idempotencyKey: string }) =>
      api.close(input, idempotencyKey),
    onSettled: afterAnswer(qc),
  });
  /* The same close pressed again after midnight is the same one, and goes out as it did before. */
  const intent = useIntent<CloseMonthInput>('close-month', ({ month, comment }) => ({
    month,
    comment,
  }));
  return {
    /** A month is closed on a day of the person's own: near midnight the server's is another one. */
    close: ({ month, comment }: { month: YearMonth; comment: string | null }) =>
      intent.send(
        { month: monthKey(month), comment, closedOn: todayIso() },
        (idempotencyKey, input) => m.mutateAsync({ input, idempotencyKey }),
      ),
    isPending: m.isPending,
    error: m.error,
    reset: m.reset,
  };
}
