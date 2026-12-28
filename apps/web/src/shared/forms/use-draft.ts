import { computed, onScopeDispose, reactive, ref, watch, type ComputedRef } from 'vue';
import { useRouter, type RouteLocationRaw } from 'vue-router';
import { isUnanswered } from '@/shared/api/client';
import { tellsLate, type WriteKind } from '@/shared/api/late-answers';
import { useWriteWait } from '@/shared/api/use-write-wait';
import { useAfterSave } from './after-save';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * What a form is holding: the record it is open on, with what the person wrote
 * over it. A field nobody touched follows the record, which goes on changing
 * under the form: the list came from the cache and the answer is on its way, or
 * somebody saved from another device. A field that was touched is the person's,
 * and nothing that arrives later writes over it.
 *
 *   const draft = useDraft('goal', { name: '', amount: '', currency: '' }, [['amount', 'currency']]);
 *   const { form } = draft;
 *   draft.fillFrom(record, (r) => ({ name: r.name, amount: r.amount, currency: r.currency }));
 *
 * Touched is what a person did, not how the values compare: `form` is written by
 * the fields alone, so every write to it is a touch, the one that puts the old
 * value back as well. What the app writes goes through `put` and `fillFrom`.
 *
 * `linked` names the fields that are one answer in several boxes. A touch of one
 * keeps them all and sends them all, as they stood in front of the person: an
 * amount never ends up in a currency it was not seen in.
 *
 * `EntityForm` takes the draft and asks before it is left behind; a save that
 * went through leaves by `leave`, which does not ask.
 */
export function useDraft<T extends object>(
  kind: WriteKind,
  blank: T,
  linked: readonly (keyof T)[][] = [],
  /** The sheet it is written on. Closed, it has nobody waiting in front of it, and it says itself what came of the save. */
  open?: () => boolean,
) {
  type Field = keyof T;
  const router = useRouter();
  const elsewhere = useAfterSave();
  const wait = useWriteWait(open);
  const state = reactive(copy(blank)) as T;
  /** The record as it is now, under what is written over it. */
  const under = reactive(copy(blank)) as T;
  /** What came last, while nothing in the form moves as well: for `release`. */
  const latest = copy(blank);
  const theirs = reactive(new Set<Field>()) as Set<Field>;
  const unread = reactive({}) as Partial<Record<Field, boolean>>;
  const saved = ref(false);
  const sending = ref(false);
  /** The last save got no answer: what is typed may be saved already. */
  const unanswered = ref(false);
  /** From the first save on: a rollback or a late answer must not change what the refusal is about. */
  let held = false;

  const together = (field: Field) => linked.find((fields) => fields.includes(field)) ?? [field];
  const touch = (field: Field) => together(field).forEach((f) => theirs.add(f));
  const touched = (field: Field): boolean => theirs.has(field);

  const form = new Proxy(state, {
    set(target, field, value) {
      touch(field as Field);
      return Reflect.set(target, field, value);
    },
  });
  /**
   * What is typed and cannot be read, by its field: «abc» for an amount, a date
   * with no year. It never reaches `form`, but it is the person's all the same.
   */
  const invalid = new Proxy(unread, {
    set(target, field, value) {
      if (value) touch(field as Field);
      return Reflect.set(target, field, value);
    },
  });

  /** What the app writes into the form itself: a default. Not the person's, so nothing to lose. */
  function put(values: Partial<T>): void {
    if (held) return;
    for (const holder of [state, under, latest]) Object.assign(holder, copy(values));
  }

  /** The value here is no longer an answer, after a refusal as well: the record's, as it is by now. */
  function release(field: Field): void {
    for (const f of together(field)) {
      theirs.delete(f);
      under[f] = copy(latest[f]);
      state[f] = copy(latest[f]);
    }
  }

  /** Keeps the fields nobody touched as this says, for as long as the form is open. */
  function follow(values: () => Partial<T> | undefined): void {
    watch(
      values,
      (now) => {
        if (!now) return;
        Object.assign(latest, copy(now));
        if (held) return;
        Object.assign(under, copy(now));
        for (const field of Object.keys(now) as Field[])
          if (!touched(field)) state[field] = copy(under[field]);
      },
      { immediate: true },
    );
  }

  /** Follows the record the form is open on: one for as long as it is there (`routeForm`). */
  function fillFrom<R>(record: () => R | undefined, values: (record: R) => Partial<T>): void {
    follow(() => {
      const found = record();
      return found && values(found);
    });
  }

  /** Something here is the person's and is not on the record. */
  const unsaved: ComputedRef<boolean> = computed(
    () =>
      !saved.value &&
      (Object.values(unread).includes(true) || JSON.stringify(state) !== JSON.stringify(under)),
  );

  /** Whether this field is not as the record has it. */
  const changed = (field: Field): boolean =>
    JSON.stringify(state[field]) !== JSON.stringify(under[field]);

  /* The person may have gone before the answer came; it must not bring them back. */
  let gone = false;
  let going = false;
  onScopeDispose(() => (gone = true));

  /**
   * Every save goes through here: while it is on its way nothing in the form
   * moves. One that went through stays `sending` until the form is gone: in the
   * moment before the next screen comes a second press would write a second record.
   *
   * Left before the answer, the form has nowhere to show it, and the app does. Not
   * of a write kept on the device: the queue has a list of its own.
   */
  async function send<R>(write: () => Promise<R>): Promise<R> {
    held = true;
    sending.value = true;
    unanswered.value = false;
    const answered = wait.begin();
    const tell = tellsLate(kind);
    try {
      const outcome = await write();
      if (gone && !open && outcome !== 'parked') tell();
      return outcome;
    } catch (error) {
      if (gone && !open) tell(error);
      sending.value = false;
      unanswered.value = isUnanswered(error);
      throw error;
    } finally {
      answered();
    }
  }

  /**
   * Saves a change of the record: `input` is all of it, by the names of the
   * fields, and only what was touched is written. Nothing touched, nothing to write.
   */
  async function sendTouched<I extends { [K in Field]?: unknown }, R>(
    input: I,
    write: (touched: Partial<I>) => Promise<R>,
  ): Promise<R | undefined> {
    const mine = Object.fromEntries(
      Object.entries(input).filter(([field]) => touched(field as Field)),
    ) as Partial<I>;
    return Object.keys(mine).length === 0 ? undefined : send(() => write(mine));
  }

  /**
   * Where a save that went through takes the person, unless the screen around the
   * form says otherwise. A next screen that did not load is the router's to tell
   * (`installChunkReload`), and not a failed save.
   */
  async function leave(to: RouteLocationRaw): Promise<void> {
    saved.value = true;
    if (gone || going) return;
    try {
      await (elsewhere ? elsewhere() : router.replace(to));
    } catch {
      /* The router has told of it. */
    }
  }

  return {
    form,
    invalid,
    put,
    release,
    follow,
    fillFrom,
    unsaved,
    held: computed(() => sending.value || saved.value),
    /** The person is not here any more. What the form says of a save, the app has said for it. */
    left: () => gone,
    maybeSaved: computed(() => sending.value || unanswered.value),
    touched,
    changed,
    send,
    sendTouched,
    leave,
    /** From `LeaveGuard`: the person is on the way to another screen, or did not get there. */
    away: (now: boolean) => void (going = now),
  };
}

/** What `EntityForm` needs of a draft. */
export type FormDraft = Pick<
  ReturnType<typeof useDraft>,
  'unsaved' | 'held' | 'maybeSaved' | 'leave' | 'away'
>;
