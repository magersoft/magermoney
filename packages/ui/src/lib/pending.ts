import { onScopeDispose, readonly, ref, watch, type Ref } from 'vue';

/**
 * One rule for when a wait is drawn, for every button, line and sheet (TASK-204).
 *
 * The press itself is answered at once. The ring and the words come only when the
 * answer does not: up to a fifth of a second is felt as «at once», and a ring that
 * came and went within it would be a flash. Drawn, it stays long enough to be read,
 * also when the answer comes in the next moment.
 *
 * It is about what is drawn and nothing else. No write and no way to the next screen
 * waits for it, and the button is free with the answer, not with the drawing.
 */
export const PENDING_AFTER = 200;
export const PENDING_FOR = 400;

/** `after`: for a wait nobody has asked for by a press, which may go by for longer unseen. */
export function usePendingLook(
  pending: () => boolean,
  after = PENDING_AFTER,
): Readonly<Ref<boolean>> {
  const shown = ref(false);
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(
    pending,
    (now) => {
      clearTimeout(timer);
      if (now === shown.value) return;
      const left = now ? after : since + PENDING_FOR - performance.now();
      const turn = () => {
        shown.value = now;
        since = performance.now();
      };
      if (left <= 0) turn();
      else timer = setTimeout(turn, left);
    },
    { immediate: true },
  );
  onScopeDispose(() => clearTimeout(timer));
  return readonly(shown);
}
