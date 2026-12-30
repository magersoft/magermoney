import { useMutation, useQueryClient } from '@tanstack/vue-query';
import {
  RECORD_CHANGED,
  type AccountDto,
  type GoalDto,
  type GoalInput,
  type UpdateGoalInput,
} from '@magermoney/contracts';
import { ACCOUNTS_KEY } from '@/modules/accounts';
import { archiveInList, putInList } from '@/shared/api/answered';
import { ApiError } from '@/shared/api/client';
import { useDeletion } from '@/shared/api/deletion';
import {
  editOver,
  RecordChangedError,
  sendEdit,
  type EditStamp,
  type Fields,
  type SeenRecord,
} from '@/shared/api/edits';
import { useIntent } from '@/shared/api/idempotency';
import { reread } from '@/shared/api/refreshed';
import { isReplayed } from '@/shared/api/replayed';
import { useApi } from '@/shared/api/use-api';
import { goalsApi } from '../infrastructure/goals-api';
import { links } from './funding';
import { GOALS_KEY } from './use-goals';

export function useCreateGoal() {
  const api = goalsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: GoalInput; idempotencyKey: string }) =>
      api.create(input, idempotencyKey),
    onSuccess: (goal, { input }) => {
      putInList(qc, GOALS_KEY, goal);
      if (isReplayed(goal)) return;
      /* The goal's screen counts what its accounts hold, and it opens before a slow list does. */
      const mine = new Set(input.accountIds);
      qc.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (list) =>
        list?.map((a) =>
          mine.has(a.id)
            ? {
                ...a,
                goalId: input.sharedWith !== undefined ? a.goalId : goal.id,
                goalIds: [...new Set([...links(a), goal.id])].sort(),
              }
            : a,
        ),
      );
    },
    /* After a refusal too: it is the accounts that are not what the form took them for. */
    onSettled: (goal, failure) =>
      reread(qc, goal, failure, { answered: [GOALS_KEY, ACCOUNTS_KEY] }),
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
    onSettled: (goal, failure) =>
      reread(qc, goal, failure, { answered: [GOALS_KEY, ACCOUNTS_KEY] }),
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
 *
 * It says which accounts the question has named. If another one was linked since, the
 * goal stays, and the person is asked again. The goal itself is then the one they saw, so
 * there is no field to tell it by, and sending it once more would change nothing.
 */
export function useArchiveGoal() {
  const api = goalsApi(useApi());
  let releases: string[] = [];
  const { remove, isPending } = useDeletion(
    async (id, version) => {
      try {
        return await api.update(id, { archivedAt: new Date().toISOString(), releases }, version);
      } catch (e) {
        const now = e instanceof ApiError && e.code === RECORD_CHANGED ? e.current : undefined;
        if (!now || (now as GoalDto).version !== version) throw e;
        throw new RecordChangedError(e as ApiError, now as Fields, {
          mine: {},
          rest: {},
          fields: [],
          again: [],
        });
      }
    },
    {
      record: 'goals',
      drop: (qc, id) => archiveInList(qc, GOALS_KEY, id),
      lists: [GOALS_KEY, ACCOUNTS_KEY],
    },
  );
  return {
    archive: (goal: GoalDto, named: string[]) => {
      releases = named;
      return remove(goal);
    },
    isPending,
  };
}
