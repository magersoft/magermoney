import { shallowRef } from 'vue';
import { onAccountChange } from '@/shared/cache/client-caches';

/**
 * How a write ended with no form to say it: the form was told that nobody knows,
 * or the person had left it before the answer. So the app does (`useWriteWords`).
 */
export interface LateAnswer {
  /** Why it is not saved, or not known to be; without it, it is. */
  failure?: unknown;
}

export const lateAnswer = shallowRef<LateAnswer>();

let account = 0;
onAccountChange(() => {
  account += 1;
  lateAnswer.value = undefined;
});

/** For a write made now: tells how it ended, unless somebody else is here by then. */
export function tellsLate(): (failure?: unknown) => void {
  const from = account;
  return (failure) => {
    if (from === account) lateAnswer.value = { failure };
  };
}
