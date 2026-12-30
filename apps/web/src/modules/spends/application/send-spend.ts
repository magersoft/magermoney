import type { MutationMeta, QueryClient } from '@tanstack/vue-query';
import {
  AccountDtoSchema,
  SpendDtoSchema,
  type AccountDto,
  type SpendDto,
  type SpendSeen,
} from '@magermoney/contracts';
import { Decimal } from '@magermoney/domain';
import { ACCOUNTS_KEY } from '@/modules/accounts/offline';
import { refusalIn, parse, sendAs, type ApiClient } from '@/shared/api/client';
import { agedBody, writtenBy } from '@/shared/api/written';
import { idempotencyHeaders } from '@/shared/api/idempotency';
import { isPendingId, sentIdOf, pendingId, rememberSentId } from '@/shared/api/pending-ids';
import { isReplayed } from '@/shared/api/replayed';
import type { CreateSpendVars } from './waiting-spends';
import { SPENDS_KEY } from './use-spends';

export async function sendSpend(
  qc: QueryClient,
  api: ApiClient,
  vars: CreateSpendVars,
  meta: MutationMeta | undefined,
) {
  const { input, ownerId, idempotencyKey } = vars;
  const sent = (stamp: SpendSeen['current']) =>
    stamp && isPendingId(stamp.id)
      ? { id: sentIdOf(qc, stamp.id), version: sentIdOf(qc, stamp.id + '-version') }
      : stamp;
  const seen = { current: sent(input.seen.current), stated: sent(input.seen.stated) };
  const body = { ...input, seen, ...writtenBy(qc, vars, meta) };
  const res = await sendAs(api, ownerId).fetch('/spends', {
    method: 'POST',
    headers: idempotencyHeaders(idempotencyKey),
    ...agedBody(body),
  });
  if (res.status === 409) throw await refusalIn(res, AccountDtoSchema);
  return parse(res, SpendDtoSchema);
}

/** Persist the purchase with its optimistic balance before the queue forgets it.
 * A first purchase enables a fresh list. Until that read there is no fact.
 * An old answer may have been corrected elsewhere: drop that list rather than guess. */
export function keepSpend(
  qc: QueryClient,
  s: SpendDto,
  vars: CreateSpendVars,
  patch?: { before: string; after: string },
) {
  rememberSentId(qc, pendingId(vars.idempotencyKey), s.id);
  for (const [key, list] of qc.getQueriesData<SpendDto[]>({ queryKey: SPENDS_KEY })) {
    if (!Array.isArray(list)) continue;
    const filter = key[2] as { from?: string; knownAfter?: string; budgetId?: string } | undefined;
    if (!filter) continue;
    if (isReplayed(s)) {
      qc.getQueryCache().find({ queryKey: key, exact: true })?.reset();
      continue;
    }
    const holds =
      filter.budgetId !== undefined
        ? filter.budgetId === (s.budgetId ?? 'none')
        : filter.from &&
          filter.knownAfter &&
          (s.spentOn >= filter.from || Date.parse(s.knownAt) >= Date.parse(filter.knownAfter));
    if (holds && !list.some((row) => row.id === s.id)) qc.setQueryData(key, [s, ...list]);
  }
  qc.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (list) =>
    list?.map((a) =>
      a.id === s.accountId
        ? {
            ...a,
            hasSpends: true,
            ...(patch &&
              a.balance === patch.after &&
              !isReplayed(s) && {
                balance: new Decimal(patch.before).minus(s.accountAmount).toFixed(),
              }),
          }
        : a,
    ),
  );
}
