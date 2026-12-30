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
import { putSpend, SPENDS_KEY } from './spend-lists';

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
  // Another journal write can defer the refresh. Discard reads started while
  // this purchase was on its way before they can replace the confirmed row.
  void qc.cancelQueries({ queryKey: SPENDS_KEY, fetchStatus: 'fetching' });
  rememberSentId(qc, pendingId(vars.idempotencyKey), s.id);
  if (isReplayed(s)) {
    for (const query of qc.getQueryCache().findAll({ queryKey: SPENDS_KEY }))
      if (Array.isArray(query.state.data)) query.reset();
  } else putSpend(qc, s);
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
