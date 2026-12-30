import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { useI18n } from 'vue-i18n';
import { addDays, payoutsBetween, type IncomeSource } from '@magermoney/domain';
import type { IncomeSourceDto } from '@magermoney/contracts';
import { revealFirst, useToast } from '@magermoney/ui';
import { useApi, useOwnerId } from '@/shared/api/use-api';
import { editOver } from '@/shared/api/edits';
import { answeredOrParked } from '@/shared/api/offline-write';
import { errorKeyFor } from '@/shared/api/error-messages';
import { useOneWrite, type OneWrite } from '@/shared/forms';
import { formatDay, type DateLocale } from '@/shared/dates/format';
import { PAYDAY_KEY, registerIncomeMutations, type PaydayVars } from './mutation-defaults';

/** The first option is the unchanged schedule. Each later one settles through the preceding day. */
export function paydayOptions(source: IncomeSource | undefined, on: string, locale: DateLocale) {
  if (!source || !on || source.separate || !source.payDays.length) return [];
  const start = source.paidThrough && source.paidThrough > on ? source.paidThrough : on;
  const dates = [
    ...new Set(payoutsBetween(source, start, addDays(start, 186)).map((p) => p.date)),
  ].slice(0, 6);
  return dates.map((value, i) => ({
    value,
    label: formatDay(value, locale),
    through: dates[i - 1],
  }));
}

/** `writes`: the turn of the screen it is on, where the source has more to be done to it (`useOneWrite`). */
export function usePaydayMark(writes: OneWrite = useOneWrite()) {
  const { t } = useI18n();
  const { toast } = useToast();
  const ownerId = useOwnerId();
  registerIncomeMutations(useQueryClient(), useApi(), ownerId);
  const write = useMutation<IncomeSourceDto, Error, PaydayVars>({ mutationKey: PAYDAY_KEY });
  /** `as` is what is pressed, by the name the screen asks `writes.is` for. */
  async function mark(
    source: IncomeSourceDto,
    paidThrough: string | null | undefined,
    as = 'mark:' + source.id,
  ) {
    if (writes.busy.value || paidThrough === undefined || !revealFirst()) return;
    const input = { paidThrough };
    const send = async () => {
      const result = await answeredOrParked(
        write.mutateAsync({
          ownerId: ownerId(),
          id: source.id,
          input,
          edit: editOver('income-sources/' + source.id, source, input),
        }),
        write,
      );
      if (result === 'parked') toast(t('offline.saved'));
    };
    await writes.run(as, send, {
      failed: (e) => toast(() => t(errorKeyFor(e, 'income.source.failed'))),
    });
  }
  return { mark, writes };
}
