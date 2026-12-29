import { computed, getCurrentScope, onScopeDispose, shallowRef, type ComputedRef } from 'vue';
import { notifyManager, skipToken, useQuery, useQueryClient } from '@tanstack/vue-query';
import { useOwnerId } from '@/shared/api/use-api';
import { ownerOf, UNSAVED_KEY, type UnsavedWrite } from '@/shared/api/unsaved-writes';
import { useIncomeSources } from './use-income-sources';
import { CREATE_INFLOW_KEY, type CreateInflowVars } from './mutation-defaults';

/**
 * Whether a new Inflow of the person's own is written and not on the server
 * yet: on its way, parked, or refused and kept in the list of unsaved writes.
 * A screen that finds an Inflow missing must not ask for it once more then.
 */
export function useUnsavedInflow(): ComputedRef<boolean> {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  const { dtos } = useIncomeSources();
  const personal = (variables: unknown) => {
    const id = (variables as CreateInflowVars | undefined)?.input?.incomeSourceId;
    return !dtos.value.some((s) => s.id === id && s.separate);
  };
  const sending = () =>
    qc
      .getMutationCache()
      .findAll({ mutationKey: CREATE_INFLOW_KEY, status: 'pending' })
      .map((m) => m.state.variables);
  const onItsWay = shallowRef(sending());
  const stop = qc.getMutationCache().subscribe(() =>
    notifyManager.schedule(() => {
      onItsWay.value = sending();
    }),
  );
  if (getCurrentScope()) onScopeDispose(stop);
  const { data } = useQuery<UnsavedWrite[]>({ queryKey: UNSAVED_KEY, queryFn: skipToken });
  const isInflow = ({ mutationKey, variables }: UnsavedWrite) =>
    CREATE_INFLOW_KEY.every((part, i) => mutationKey[i] === part) &&
    ownerOf(variables) === ownerId() &&
    personal(variables);
  return computed(() => onItsWay.value.some(personal) || (data.value ?? []).some(isInflow));
}
