/**
 * Back and Forward, heard by a component for as long as it is there.
 *
 * Never `router.options.history.listen` in a component of its own: vue-router
 * keeps the function that takes a listener away until the app is closed, called
 * or not, and with it the whole screen that asked (TASK-157). Here the history
 * is asked once, and the screens come and go in a set of ours.
 */
import { onScopeDispose } from 'vue';
import type { Router, RouterHistory } from 'vue-router';

type Move = Parameters<RouterHistory['listen']>[0];

const heard = new WeakMap<RouterHistory, Set<Move>>();

export function onHistoryMove(router: Router, run: Move): void {
  const { history } = router.options;
  let moves = heard.get(history);
  if (!moves) {
    const all = new Set<Move>();
    history.listen((...move) => all.forEach((each) => each(...move)));
    heard.set(history, (moves = all));
  }
  moves.add(run);
  onScopeDispose(() => moves.delete(run));
}
