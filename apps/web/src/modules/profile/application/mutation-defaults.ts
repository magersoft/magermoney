import type { Mutation, QueryClient } from '@tanstack/vue-query';
import type { ProfileDto, UpdateProfileInput } from '@magermoney/contracts';
import { sendAs, type ApiClient } from '@/shared/api/client';
import { sendEdit, type EditStamp } from '@/shared/api/edits';
import {
  assertOwner,
  BuiltOnRefusedError,
  ForeignWriteError,
  PARKED_OFFLINE,
} from '@/shared/api/offline-write';
import { invalidateWhenDrained } from '@/shared/api/write-queue';
import { profileApi } from '../infrastructure/profile-api';

/** The profile cache. One row, so the key has nothing to vary by. */
export const PROFILE_KEY = ['me'] as const;

/**
 * Changing the profile survives a closed tab, the same way recording a balance
 * does. It matters most for the display switch: a person reorders the
 * currencies on the train, and the change has to still be there when the
 * network comes back rather than quietly reverting to what the server last
 * said.
 */
export const UPDATE_PROFILE_KEY = ['me', 'update'] as const;

export interface UpdateProfileVars {
  /** Whose profile; checked against the session before it is sent, never part of the body. */
  ownerId: string | null;
  input: UpdateProfileInput;
  /** What it was made over (ADR 0031). Absent on one parked by a release that knew no versions. */
  edit?: EditStamp | undefined;
}
/** How an edit names its record, for the ones before and after it (`sendEdit`). */
export const PROFILE_RECORD = 'profile';

/** The queue every write to the profile goes through, one at a time. */
const PROFILE_SCOPE = { id: 'profile' };

interface UpdateContext {
  prev?: ProfileDto;
}

type ProfileWrite = Mutation<unknown, Error, unknown, unknown>;
const varsOf = (m: ProfileWrite) => m.state.variables as UpdateProfileVars;
const prevOf = (m: ProfileWrite) => (m.state.context as UpdateContext | undefined)?.prev;

/** Writes built on a refused one, which will not be sent (`BuiltOnRefusedError`). */
const fallen = new WeakSet<ProfileWrite>();
/** Writes that have their answer. TanStack still calls them pending while the screen reads. */
const answered = new WeakSet<ProfileWrite>();

const pendingWrites = (qc: QueryClient): ProfileWrite[] =>
  qc.getMutationCache().findAll({ mutationKey: UPDATE_PROFILE_KEY, status: 'pending' });
/** The writes on their way or waiting for their turn, oldest first. */
const queued = (qc: QueryClient) => pendingWrites(qc).filter((m) => !answered.has(m));
/**
 * The one being run now, by the very object it was made with. The marks are on
 * the write and not on that object: sent again from the list of unsaved
 * writes, the same object makes a new write, and that one may go.
 */
const running = (qc: QueryClient, vars: UpdateProfileVars) =>
  pendingWrites(qc).find((m) => varsOf(m) === vars);

/**
 * What the server holds, with the writes it has not seen yet on top. A read
 * can come back in the middle of the queue (a screen opened, the window in
 * focus again), and without this the screen would go back a step and the next
 * press be counted from there.
 */
export function withQueuedWrites(
  qc: QueryClient,
  ownerId: string | null,
  profile: ProfileDto,
): ProfileDto {
  return queued(qc)
    .filter((m) => varsOf(m).ownerId === ownerId && !fallen.has(m))
    .reduce((shown, m) => ({ ...shown, ...varsOf(m).input }), profile);
}

/**
 * Reads the profile again after a write that changes it from outside this
 * queue: taking a currency off the list also takes it out of the switch. With
 * writes in the queue there is nothing to do, the last of them reads it.
 */
export const refreshProfile = (qc: QueryClient): Promise<void> =>
  queued(qc).length > 0 ? Promise.resolve() : qc.invalidateQueries({ queryKey: PROFILE_KEY });

/**
 * The switch is always written whole, worked out from the one on screen. So a
 * new order carries every change before it, a refused one included. A language
 * or an avatar is a value of its own and owes nothing to the previous one.
 */
const isSwitch = ({ input }: UpdateProfileVars) => input.reportingCurrencies !== undefined;

/** `shown` with only the fields this write touched put back to what they were before it. */
const undone = (shown: ProfileDto, input: UpdateProfileInput, prev: ProfileDto): ProfileDto => ({
  ...shown,
  ...Object.fromEntries(Object.keys(input).map((key) => [key, prev[key as keyof ProfileDto]])),
});

/**
 * Registers what an `updateProfile` mutation does on the given client. Called by
 * the composition root at start-up and again by the composable, so a restored
 * mutation and a fresh one run the same code.
 */
export function registerProfileMutations(
  queryClient: QueryClient,
  client: ApiClient,
  signedInId: () => string | null = () => null,
): void {
  /** Each write goes only with a token issued to the account that made it. */
  const apiAs = (ownerId: string | null) => profileApi(sendAs(client, ownerId));
  queryClient.setMutationDefaults(UPDATE_PROFILE_KEY, {
    ...PARKED_OFFLINE,
    /*
     * One write at a time. Picking an avatar with the arrow keys saves on every
     * step, and two PATCHes in flight can reach the server in either order —
     * the profile would keep whichever landed last, not the one picked last.
     */
    scope: PROFILE_SCOPE,
    mutationFn: (vars: UpdateProfileVars): Promise<ProfileDto> => {
      const { ownerId, input, edit } = vars;
      assertOwner(ownerId, signedInId());
      const write = running(queryClient, vars);
      if (write && fallen.has(write)) return Promise.reject(new BuiltOnRefusedError());
      return sendEdit(edit, input, (mine, version) => apiAs(ownerId).update(mine, version));
    },
    onMutate: async ({ input }: UpdateProfileVars) => {
      await queryClient.cancelQueries({ queryKey: PROFILE_KEY });
      const prev = queryClient.getQueryData<ProfileDto>(PROFILE_KEY);
      /*
       * Shown before the PATCH answers: on a phone that is the difference
       * between a settings screen and one that feels broken.
       */
      if (prev) queryClient.setQueryData(PROFILE_KEY, { ...prev, ...input });
      return { prev };
    },
    /*
     * Only what this write changed goes back, and the writes behind it stay on
     * screen, except those built on it: they fall with it.
     */
    onError: (e: unknown, vars: UpdateProfileVars, ctx: UpdateContext | undefined) => {
      if (e instanceof BuiltOnRefusedError || e instanceof ForeignWriteError || !ctx?.prev) return;
      const write = running(queryClient, vars);
      if (write) answered.add(write);
      const falling = isSwitch(vars) ? queued(queryClient).filter((m) => isSwitch(varsOf(m))) : [];
      for (const m of falling) fallen.add(m);
      const shown = queryClient.getQueryData<ProfileDto>(PROFILE_KEY);
      if (!shown) return;
      const back = [...falling].reverse().reduce((now, m) => {
        const prev = prevOf(m);
        return prev ? undone(now, varsOf(m).input, prev) : now;
      }, shown);
      queryClient.setQueryData(
        PROFILE_KEY,
        withQueuedWrites(queryClient, vars.ownerId, undone(back, vars.input, ctx.prev)),
      );
    },
    onSettled: (_d: unknown, _e: unknown, vars: UpdateProfileVars): Promise<unknown> => {
      const write = running(queryClient, vars);
      if (write) answered.add(write);
      return invalidateWhenDrained(queryClient, PROFILE_SCOPE.id, [PROFILE_KEY]);
    },
  });
}
