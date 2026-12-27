import {
  computed,
  inject,
  onScopeDispose,
  provide,
  readonly,
  ref,
  shallowRef,
  watch,
  type InjectionKey,
  type Ref,
} from 'vue';
import { onlineManager, useQueryClient } from '@tanstack/vue-query';
import { useRoute, useRouter } from 'vue-router';
import type { OnboardingDto, OnboardingInput, ProfileDto } from '@magermoney/contracts';
import { PROFILE_KEY, useProfile } from '@/modules/profile';
import { sendAs } from '@/shared/api/client';
import { countUnsentWrites } from '@/shared/api/unsaved-writes';
import { useApi, useOwnerId } from '@/shared/api/use-api';
import { interactions, usePrivacy } from '@/shared/privacy';
import { firstPath, inFirstRun, START, stepOf } from '../domain/steps';
import { onboardingApi } from '../infrastructure/onboarding-api';

/** How long the person waits for the server's word. After it the word is not taken. */
export const ANSWER_MS = 4000;

export interface FirstRun {
  /** Somebody is in it: the steps have something to show. */
  running: Readonly<Ref<boolean>>;
  /** The end is being written down. */
  finishing: Readonly<Ref<boolean>>;
  /** The server did not confirm the end. Nothing here says that it is over. */
  unconfirmed: Readonly<Ref<boolean>>;
  /** Ends it, whichever step it is on, and goes home once the server has said so. Says whether it did. */
  finish: () => Promise<boolean>;
  /** Whether this is not the total the picture was last drawn with in this run. */
  isNew: (total: string) => boolean;
  /** Goes home without the end being written down. */
  leave: () => void;
}
const KEY: InjectionKey<FirstRun> = Symbol('mm:first-run');

export function useFirstRun(): FirstRun {
  const run = inject(KEY, null);
  if (!run) throw new Error('No first run provided. Is this screen inside AccountApp?');
  return run;
}

/**
 * Who is invited to the first run, and the run itself (phase 6 spec, §2.1).
 *
 * It belongs to one account's app (`AccountApp`), so it starts after the
 * session is known, the lock is open and it is known whether amounts are
 * hidden, and goes with that app when somebody else's session turns up.
 *
 * Only the server knows whether a person has anything, so it is asked on each
 * visit home until it says «done». The screen may be taken from the person for
 * this, and taking it from somebody at work is worse than never offering. So an
 * offer is dropped if they have touched anything, left, locked the screen or
 * waited four seconds, and while a write of theirs is only on this device
 * nobody asks at all.
 *
 * The step is the address, the run is not: it lives here, in memory. An address
 * of a step without a run (a reload, a bookmark) goes home, and home asks
 * again. `/start` itself is the way in from Settings: a run the person started
 * themselves, whatever they have.
 */
export function provideFirstRun(): FirstRun {
  const route = useRoute();
  const router = useRouter();
  const qc = useQueryClient();
  const client = useApi();
  const ownerId = useOwnerId();
  const { closed } = usePrivacy();
  const { profile, refresh } = useProfile();

  /** `invited`: opened by itself and not touched yet, so it may still go by itself. */
  const run = shallowRef<'invited' | 'active' | null>(null);
  const finishing = ref(false);
  const unconfirmed = ref(false);
  /** Once a run has been left, nothing opens by itself in this app again. */
  let over = false;
  let gone = false;
  /** The total the picture last stood at. Only compared, never shown. */
  let drawn: string | undefined;
  /** The browser's entry the run began at. What is before it is where the person came from. */
  let first: { position: number; back: unknown } | undefined;
  /** The press whose answer is still waited for. */
  let ending: AbortController | undefined;

  const entry = () => {
    const { position, back } = router.options.history.state;
    return typeof position === 'number' ? { position, back } : undefined;
  };
  /** An address of the run without a run: back past all of it, or home where there is nothing to go back to. */
  function past(): void {
    const now = entry();
    const before = first && Math.max(first.position - 1, 0);
    if (first && now && now.position >= first.position && now.position > before!)
      router.go(before! - now.position);
    else void router.replace('/');
  }
  /** Home. The one the person was invited from is behind the run already, and a second is not put on top of it. */
  async function goHome(): Promise<void> {
    if (first?.back === '/') past();
    else await router.replace('/');
  }

  const unsent = () => {
    const owner = ownerId();
    return owner !== null && countUnsentWrites(qc, owner) > 0;
  };

  /**
   * The server's word, or nothing: no connection, no answer in time, a failure
   * and an answer about somebody else are all «not known».
   */
  async function ask(
    action: OnboardingInput['action'],
    stop = new AbortController(),
  ): Promise<OnboardingDto | undefined> {
    const owner = ownerId();
    if (!onlineManager.isOnline()) return undefined;
    /* The wait may be for a token and not for the network, and that one cannot be cancelled. */
    let giveUp!: () => void;
    const late = new Promise<undefined>((resolve) => (giveUp = () => resolve(undefined)));
    stop.signal.addEventListener('abort', giveUp, { once: true });
    const timer = setTimeout(() => stop.abort(), ANSWER_MS);
    try {
      const answer = await Promise.race([
        onboardingApi(sendAs(client, owner)).send(action, stop.signal),
        late,
      ]);
      if (!answer || gone || ownerId() !== owner) return undefined;
      if (answer.state === 'done') written(answer.onboardingCompletedAt);
      return answer;
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }

  /** It is over for good, and the profile on this device says so from here on. */
  function written(onboardingCompletedAt: string): void {
    qc.setQueryData<ProfileDto>(PROFILE_KEY, (now) => now && { ...now, onboardingCompletedAt });
    void refresh();
  }

  /* The run and its addresses. Before the invitation, which has to know that a run is over. */
  watch(
    () => route.path,
    (path) => {
      /* Whoever has gone on is not ending it: neither the word that it failed nor a late answer follows them. */
      unconfirmed.value = false;
      finishing.value = false;
      ending = undefined;
      if (!inFirstRun(path)) {
        if (run.value) over = true;
        run.value = null;
        drawn = undefined;
      } else if (path === START) {
        run.value = 'active';
        first = entry();
        void router.replace(firstPath);
      } else if (!run.value) past();
      else if (!stepOf(path)) void goHome();
    },
    { immediate: true },
  );

  /* The invitation. */
  let looking: AbortController | undefined;
  const stopLooking = () => {
    looking?.abort();
    looking = undefined;
  };
  async function look(): Promise<void> {
    if (over || profile.value?.onboardingCompletedAt || unsent()) return;
    const mine = (looking = new AbortController());
    let touched = false;
    const listening = new AbortController();
    for (const type of interactions)
      window.addEventListener(type, () => (touched = true), {
        signal: listening.signal,
        capture: true,
        passive: true,
      });
    const answer = await ask('check', mine);
    listening.abort();
    if (looking !== mine) return;
    looking = undefined;
    if (answer?.state !== 'offer' || touched || unsent()) return;
    run.value = 'invited';
    await router.push(firstPath);
    first = entry();
  }
  watch(
    () => route.name === 'home',
    (home) => {
      stopLooking();
      if (home) void look();
    },
    { immediate: true },
  );
  /* What stands on Home behind the lock may be a half-filled sheet: the way back is to it. */
  watch(closed, (shut) => shut && stopLooking(), { flush: 'sync' });

  /* An invitation nobody has touched: somebody may have finished it, or saved something, elsewhere. */
  let again: AbortController | undefined;
  async function lookAgain(): Promise<void> {
    if (run.value !== 'invited' || again || closed.value || document.visibilityState === 'hidden')
      return;
    again = new AbortController();
    const answer = await ask('check', again);
    again = undefined;
    if (answer?.state === 'done' && run.value === 'invited') leave();
  }
  const events = new AbortController();
  const passive = { signal: events.signal, capture: true, passive: true };
  const begun = () => {
    if (run.value === 'invited' && !closed.value && inFirstRun(route.path)) run.value = 'active';
  };
  window.addEventListener('pointerdown', begun, passive);
  window.addEventListener('keydown', begun, passive);
  window.addEventListener('focus', () => void lookAgain(), { signal: events.signal });
  document.addEventListener('visibilitychange', () => void lookAgain(), passive);
  watch(closed, (shut) => !shut && void lookAgain());

  /* The end. */
  async function finish(): Promise<boolean> {
    if (finishing.value) return false;
    finishing.value = true;
    unconfirmed.value = false;
    const mine = (ending = new AbortController());
    const answer = await ask('finish', mine);
    if (ending !== mine) return false;
    finishing.value = false;
    if (answer?.state !== 'done') {
      unconfirmed.value = true;
      return false;
    }
    void qc.invalidateQueries();
    await goHome();
    return true;
  }
  const leave = () => void goHome();

  onScopeDispose(() => {
    gone = true;
    events.abort();
    for (const waiting of [looking, again, ending]) waiting?.abort();
  });

  const firstRun: FirstRun = {
    running: computed(() => run.value !== null),
    finishing: readonly(finishing),
    unconfirmed: readonly(unconfirmed),
    finish,
    leave,
    isNew: (total) => {
      const changed = drawn !== total;
      drawn = total;
      return changed;
    },
  };
  provide(KEY, firstRun);
  return firstRun;
}
