import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { AccountDto, GoalDto, GoalInput, UpdateGoalInput } from '@magermoney/contracts';
import { ACCOUNTS_KEY } from '@/modules/accounts';
import { archiveInList, putInList } from '@/shared/api/answered';
import { useDeletion } from '@/shared/api/deletion';
import { editOver, sendEdit, type EditStamp, type SeenRecord } from '@/shared/api/edits';
import { useIntent } from '@/shared/api/idempotency';
import { refreshed } from '@/shared/api/refreshed';
import { useApi } from '@/shared/api/use-api';
import { goalsApi } from '../infrastructure/goals-api';
import { GOALS_KEY } from './use-goals';

export function useCreateGoal() {
  const api = goalsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: GoalInput; idempotencyKey: string }) =>
      api.create(input, idempotencyKey),
    onSuccess: (goal, { input }) => {
      putInList(qc, GOALS_KEY, goal);
      /* The goal's screen counts what its accounts hold, and it opens before a slow list does. */
      const mine = new Set(input.accountIds);
      qc.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (list) =>
        list?.map((a) => (mine.has(a.id) ? { ...a, goalId: goal.id } : a)),
      );
    },
    /* After a refusal too: it is the accounts that are not what the form took them for. */
    onSettled: () => refreshed(qc, GOALS_KEY, ACCOUNTS_KEY),
  });
  const intent = useIntent<GoalInput>('goal');
  return {
    create: (typed: GoalInput) =>
      intent.send(typed, (idempotencyKey, input) => m.mutateAsync({ input, idempotencyKey })),
    isPending: m.isPending,
  };
}

export function useUpdateGoal() {
  const api = goalsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({
      id,
      input,
      edit,
    }: {
      id: string;
      input: UpdateGoalInput;
      edit: EditStamp | undefined;
    }) => sendEdit(edit, input, (mine, version) => api.update(id, mine, version)),
    onSuccess: (goal) => putInList(qc, GOALS_KEY, goal),
    onSettled: () => refreshed(qc, GOALS_KEY, ACCOUNTS_KEY),
  });
  return {
    update: (id: string, input: UpdateGoalInput, seen: SeenRecord) =>
      m.mutateAsync({ id, input, edit: editOver(`goals/${id}`, seen, input) }),
    isPending: m.isPending,
  };
}

/**
 * What the screen calls deleting. The goal stays in the database with a stamp,
 * because its history hangs off it and a real delete has no undo; it releases
 * its accounts in the same write. Nothing shows an archived goal again.
 */
export function useArchiveGoal() {
  const api = goalsApi(useApi());
  const qc = useQueryClient();
  const { remove: archive, isPending } = useDeletion(
    (id) => {
      const input = { archivedAt: new Date().toISOString() };
      const seen = qc.getQueryData<GoalDto[]>(GOALS_KEY)?.find((r) => r.id === id) ?? {};
      return sendEdit(editOver(`goals/${id}`, seen, input), input, (mine, version) =>
        api.update(id, mine, version),
      );
    },
    {
      drop: (qc, id) => archiveInList(qc, GOALS_KEY, id),
      lists: [GOALS_KEY, ACCOUNTS_KEY],
    },
  );
  return { archive, isPending };
}
