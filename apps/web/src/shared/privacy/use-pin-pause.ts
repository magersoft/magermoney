import { computed, onScopeDispose, ref, watch, type Ref } from 'vue';
import type { Result } from 'neverthrow';

/** Another tab can begin a pause or end it, and says nothing: the device is asked again. */
const ASK = 5000;

/** Of the PIN module, which `shared` does not know. */
interface Lock {
  remaining(): Promise<Result<number, unknown>>;
}

/** The pause after five wrong PINs, counted down on the screen (ADR 0024). */
export function usePinPause(lock: Readonly<Ref<Lock | null>>, failed: Readonly<Ref<boolean>>) {
  /** In seconds. */
  const left = ref(0);
  const from = ref(0);
  const over = ref(false);
  let until = 0;
  let asked = 0;
  let turn = 0;
  let timer: ReturnType<typeof setInterval> | undefined;

  function set(ms: number) {
    const was = left.value;
    until = performance.now() + ms;
    left.value = Math.ceil(ms / 1000);
    if (ms > 0 && !was) {
      from.value = left.value;
      over.value = false;
      asked = performance.now();
      clearInterval(timer);
      timer = setInterval(tick, 250);
    } else if (ms <= 0 && was) {
      clearInterval(timer);
      over.value = true;
    }
  }

  function tick() {
    set(Math.max(0, until - performance.now()));
    if (left.value && performance.now() - asked >= ASK) void ask();
  }

  async function ask() {
    if (!lock.value || failed.value) return;
    asked = performance.now();
    const mine = ++turn;
    const answer = await lock.value.remaining();
    // A check may have begun a new pause while the device was thinking of the old one.
    if (mine === turn && answer.isOk()) set(answer.value);
  }

  function begin(ms: number) {
    turn++;
    set(ms);
  }

  const back = () => void (document.visibilityState === 'visible' && ask());
  const events = new AbortController();
  window.addEventListener('focus', back, { signal: events.signal });
  document.addEventListener('visibilitychange', back, { signal: events.signal });
  watch([lock, failed], ask, { immediate: true });
  onScopeDispose(() => {
    turn++;
    clearInterval(timer);
    events.abort();
  });

  return {
    on: computed(() => left.value > 0),
    /** How long it was when the person first heard of it. */
    from,
    time: computed(
      () => `${Math.floor(left.value / 60)}:${String(left.value % 60).padStart(2, '0')}`,
    ),
    /** It has just ended on this screen. */
    over,
    begin,
  };
}

export type PinPause = ReturnType<typeof usePinPause>;
