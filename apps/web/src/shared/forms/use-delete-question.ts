import { ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import { revealFirst } from '@magermoney/ui';
import { RecordChangedError } from '@/shared/api/edits';
import type { Say } from './changed-fields';

/**
 * The question before a record is deleted (`DeleteQuestion`), and the very record it
 * is about: the one it names is the one that is deleted, not a newer one the list has
 * received meanwhile (ADR 0031).
 *
 *   const question = useDeleteQuestion<GoalDto>();
 *   question.ask(goal);
 *   …
 *   <DeleteQuestion :question="question" … @confirm="del" />
 *   …
 *   try { await remove(record) } catch (e) { if (!question.askAgain(e)) … }
 */
export interface DeleteQuestion<T extends object> {
  open: Readonly<Ref<boolean>>;
  about: Readonly<ShallowRef<T | undefined>>;
  /** Changed elsewhere since the person was asked: the question is asked again, over what it is now. */
  changed: Readonly<ShallowRef<RecordChangedError | undefined>>;
  ask(record: T | undefined): void;
  close(): void;
  /** Whether it was that refusal. Nothing was deleted, and the person decides anew. */
  askAgain(failure: unknown): boolean;
}

/** What a screen says in the question, and by what it names the record. */
export interface DeleteWords {
  title: string;
  body: string;
  confirm: string;
  cancel: string;
  /** The fields the record is known by, in the order they are named. */
  names: readonly string[];
  say?: Say | undefined;
  /** What a field is called here, where it has another name than in a form. */
  labels?: Readonly<Record<string, string>>;
  destructive?: boolean;
  /** A deletion is under way already. */
  busy?: boolean;
  testid: string;
}

export function useDeleteQuestion<T extends object>(): DeleteQuestion<T> {
  const open = ref(false);
  const about = shallowRef<T>();
  const changed = shallowRef<RecordChangedError>();
  return {
    open,
    about,
    changed,
    ask(record) {
      if (!record || !revealFirst()) return;
      changed.value = undefined;
      about.value = record;
      open.value = true;
    },
    close() {
      open.value = false;
    },
    askAgain(failure) {
      if (!(failure instanceof RecordChangedError) || !failure.now) return false;
      changed.value = failure;
      about.value = failure.now as T;
      open.value = true;
      return true;
    },
  };
}
