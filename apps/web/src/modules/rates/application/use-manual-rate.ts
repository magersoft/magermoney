import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { ManualRateInput, RateDto } from '@magermoney/contracts';
import { goneIsDone } from '@/shared/api/offline-write';
import {
  deletionOver,
  editOfNone,
  editOver,
  sendDeletion,
  sendEdit,
  type EditStamp,
} from '@/shared/api/edits';
import { refreshed } from '@/shared/api/refreshed';
import { useApi } from '@/shared/api/use-api';
import { ratesApi } from '../infrastructure/rates-api';
import { RATES_KEY } from './use-rates';

const recordOf = ({ base, date }: { base: string; date: string }) => `rates/${base}/${date}`;

/** Every rate table on screen refetches after an override changes; there is no partial patch worth the risk. */
export function useManualRate() {
  const api = ratesApi(useApi());
  const qc = useQueryClient();
  const invalidate = () => refreshed(qc, RATES_KEY);
  const set = useMutation({
    /* The day and the currency are the record's address; only the value is a change. */
    mutationFn: ({ base, date, value, edit }: ManualRateInput & { edit: EditStamp | undefined }) =>
      sendEdit(edit, { value }, (mine, version) =>
        api.setManual({ base, date, value: mine.value }, version),
      ),
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: ({ base, date, over }: Pick<RateDto, 'base' | 'date'> & { over?: EditStamp }) =>
      goneIsDone(() => sendDeletion(over, (version) => api.removeManual(base, date, version))),
    onSettled: invalidate,
  });
  return {
    /** `seen` is the person's own rate for that day, or `null` where they saw that there was none. */
    set: (input: ManualRateInput, seen: RateDto | null) => {
      const record = recordOf(input);
      const { value } = input;
      const edit = seen ? editOver(record, seen, { value }) : editOfNone(record, { value });
      return set.mutateAsync({ ...input, edit });
    },
    remove: (seen: RateDto) => {
      const over = deletionOver(recordOf(seen), seen);
      return remove.mutateAsync({ base: seen.base, date: seen.date, ...(over ? { over } : {}) });
    },
    isPending: set.isPending,
  };
}
