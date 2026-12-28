import { ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import { revealFirst } from '@magermoney/ui';
import { RecordChangedError } from '@/shared/api/edits';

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
