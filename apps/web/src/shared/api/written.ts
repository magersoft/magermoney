import type { MutationMeta, QueryClient } from '@tanstack/vue-query';
import { WRITTEN_AFTER_LIMIT, type MovedBalance, type Written } from '@magermoney/contracts';
import { onAccountChange } from '../cache/client-caches';
import { isPendingId, PENDING_IDS_KEY } from './pending-ids';
import { hasAnswer, retryOf } from './unsaved-writes';

/** What an edit leaves on each Account, with a sign: the server tells it by this from one made elsewhere. */
export type Moves = Readonly<Record<string, string>>;
interface OwnEdit {
  id: string;
  moves?: Moves | undefined;
}

/** What a create that moves a balance keeps in its variables to say when it was written (ADR 0008). */
export interface WrittenVars {
  /**
   * The keys of the creates this device had no answer to at the press. Always there, also
   * with none to name: a write without it was parked by a release that did not keep them.
   */
  after?: string[] | undefined;
  /** The Transfers and Inflows it had changed by then with no answer yet. */
  edits?: OwnEdit[] | undefined;
  /** The person's answer to a question about balances: what they were shown, and when. */
  answer?:
    | {
        at: number;
        over: NonNullable<Written['over']>;
        /** What they typed, and the operations they have answered about, for a second question. */
        typed?: string | undefined;
        since?: MovedSoFar | undefined;
      }
    | undefined;
}
/** What a question was about, to go on with when it is asked again. */
export type MovedSoFar = Pick<MovedBalance, 'since' | 'more'>;

/** A write as far as it is named: in memory, or as another tab has stored it. */
interface OwnWrite {
  scope?: { id: string } | undefined;
  state: { submittedAt: number; variables?: unknown };
}

/** Their own writes, as the server is to be told of them. */
function namesOf(writes: readonly OwnWrite[]): Required<Pick<WrittenVars, 'after' | 'edits'>> {
  const after: string[] = [];
  /* Every change of a record and not the last alone: the server may refuse one and keep another. */
  const edits: OwnEdit[] = [];
  for (const { state } of writes) {
    const vars = (state.variables ?? {}) as Record<string, unknown>;
    if (typeof vars.idempotencyKey === 'string') after.push(vars.idempotencyKey);
    /* A deletion has no input and leaves nothing behind for the server to find. */
    else if (typeof vars.id === 'string' && 'input' in vars) {
      const { id, moves } = vars as unknown as OwnEdit;
      edits.push({ id, ...(moves && { moves }) });
    }
  }
  return { after, edits };
}

/** Each name once, and the latest of them: the server takes no more. */
const once = <T>(names: readonly T[]): T[] =>
  [...new Map(names.map((name) => [JSON.stringify(name), name])).values()].slice(
    -WRITTEN_AFTER_LIMIT,
  );

/** What the other tabs of the device were seen to hold: it is the same person's (ADR 0018). */
let elsewhere = new WeakMap<QueryClient, OwnWrite[]>();
/* And no one else's: the tab outlives a sign-out. */
onAccountChange(() => void (elsewhere = new WeakMap()));

/** Kept once seen: by the time a write of this tab goes out, the other tab has sent its own. */
export function seenInOtherTabs(qc: QueryClient, writes: readonly OwnWrite[]): void {
  const seen = writes.map(({ scope, state: { submittedAt, variables } }) => ({
    scope,
    state: { submittedAt, variables },
  }));
  if (seen.length) elsewhere.set(qc, once([...(elsewhere.get(qc) ?? []), ...seen]));
}

/**
 * What of the queue the person knew of as they pressed: their own writes that have no
 * answer yet. They may reach the server later than they were made, and are no news.
 */
export function madeAfter(
  qc: QueryClient,
  scope: { id: string },
): Pick<WrittenVars, 'after' | 'edits'> {
  const waiting = qc
    .getMutationCache()
    .getAll()
    .filter(
      (m) => m.options.scope?.id === scope.id && m.state.status === 'pending' && !hasAnswer(m),
    );
  const { after, edits } = namesOf(waiting);
  return { after: once(after), ...(edits.length > 0 && { edits: once(edits) }) };
}

/** An edit made of a row the server had not seen names it by the id the server has given it since. */
function sentEdits(qc: QueryClient, edits: readonly OwnEdit[]): OwnEdit[] {
  const sent = qc.getQueryData<Record<string, string>>(PENDING_IDS_KEY);
  return edits.flatMap((edit) => {
    const id = isPendingId(edit.id) ? sent?.[edit.id] : edit.id;
    /* A row that was never sent is known by the key of its create, if by anything. */
    return id && !id.startsWith('optimistic-') ? [{ ...edit, id }] : [];
  });
}

/**
 * How long ago a write was made, for the server to tell its order by. Counted anew at
 * every try, and whenever the body is made (`agedBody`). The press is what TanStack stamps a write with, and the stamp outlives a
 * restart and a handover to another tab, so one parked by an earlier release has it too;
 * one sent again from the list of unsaved writes is as old as when it was first made.
 */
export function writtenBy(
  qc: QueryClient,
  variables: WrittenVars,
  meta: MutationMeta | undefined,
): { written: Written } | Record<string, never> {
  const { answer } = variables;
  const writes = qc.getMutationCache().getAll();
  const self = writes.find((m) => m.state.variables === variables);
  const pressed = retryOf(meta)?.madeAt ?? self?.state.submittedAt;
  const made = answer?.at ?? pressed;
  if (!made) return {};
  /*
   * What lies before it in the queue, whoever has put it there: another tab of the device,
   * or an earlier release, which named nothing.
   */
  const scope = self?.options.scope?.id;
  const before = namesOf(
    [
      ...(elsewhere.get(qc) ?? []),
      ...writes
        .slice(0, self ? writes.indexOf(self) : 0)
        .map(({ options, state }) => ({ scope: options.scope, state })),
    ].filter((w) => w.scope?.id === scope && w.state.submittedAt <= (pressed ?? 0)),
  );
  const after = once([...before.after, ...(variables.after ?? [])]);
  const edits = once(sentEdits(qc, [...before.edits, ...(variables.edits ?? [])]));
  return {
    written: {
      get ago() {
        return Math.round(Date.now() - made);
      },
      ...(after.length > 0 && { after }),
      ...(edits.length > 0 && { edits }),
      ...(answer && { over: answer.over }),
    },
  };
}

/** The body of a create that says how old it is: made again as it goes out, for it is older by then. */
export const agedBody = (input: { written?: Written | undefined }) => {
  const bodyNow = () => JSON.stringify(input);
  return { body: bodyNow(), bodyNow };
};
