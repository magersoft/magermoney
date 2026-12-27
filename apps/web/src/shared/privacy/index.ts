import { computed, ref, shallowRef } from 'vue';
import { recordOf, type PrivacyRecord, type PrivacyStorage } from './storage';

export { privacyStorage, type PrivacyStorage, type PrivacyRecord } from './storage';

export interface PrivacySession {
  owner: string;
  sessionId: string | null;
}
export type PrivacySignal = { owner: string; kind: 'hide'; generation?: number };

/** One instance per tab. Only the preference and revocation counters cross reloads. */
export function createPrivacy(
  storage: PrivacyStorage,
  send: (signal: PrivacySignal) => void,
  readSession: () => Promise<PrivacySession | null>,
) {
  let session: PrivacySession | null = null;
  const row = shallowRef<PrivacyRecord>();
  const checking = ref(true);
  const failed = ref(false);
  const covered = computed(() => checking.value || !row.value || row.value.binding !== null);
  const hidden = ref(true);
  const temporary = ref(false);
  const masked = computed(() => covered.value || (hidden.value && !temporary.value));
  let check = 0;
  let maskAction = 0;

  function hide() {
    maskAction++;
    hidden.value = true;
    temporary.value = false;
  }

  function receive(signal: PrivacySignal) {
    if (signal.owner !== session?.owner) return;
    if (signal.generation === undefined) hide();
    else if (row.value && signal.generation > row.value.hideGeneration) {
      hide();
      row.value = { ...row.value, hidden: true, hideGeneration: signal.generation };
    }
  }

  async function restore(resuming: boolean) {
    const current = ++check;
    const action = maskAction;
    const expected = session;
    checking.value = true;
    if (!expected) return;
    try {
      if (resuming) {
        const actual = await readSession();
        if (current !== check || actual?.owner !== expected.owner) return;
      }
      const next = recordOf(expected.owner, await storage.get(expected.owner));
      if (current !== check) return;
      if (row.value && next.hideGeneration !== row.value.hideGeneration) hide();
      else if (!row.value && action === maskAction) hidden.value = next.hidden;
      row.value = next;
      checking.value = false;
      failed.value = false;
    } catch {
      if (current !== check) return;
      hide();
      failed.value = true;
      row.value = undefined;
    }
  }

  function setSession(next: PrivacySession | null) {
    session = next;
    hide();
    row.value = undefined;
    failed.value = false;
    return restore(false);
  }

  async function saveMask(value: boolean) {
    const expected = session;
    if (!expected || covered.value) return false;
    if (value) {
      hide();
      send({ owner: expected.owner, kind: 'hide' });
    }
    const action = ++maskAction;
    try {
      let saved!: PrivacyRecord;
      await storage.update(expected.owner, (raw) => {
        const prior = recordOf(expected.owner, raw);
        saved = { ...prior, hidden: value, hideGeneration: prior.hideGeneration + (value ? 1 : 0) };
        return saved;
      });
      if (value) send({ owner: expected.owner, kind: 'hide', generation: saved.hideGeneration });
      if (expected !== session || action !== maskAction) return false;
      row.value = saved;
      hidden.value = value;
      temporary.value = false;
      failed.value = false;
      return true;
    } catch {
      if (expected === session && action === maskAction) {
        hide();
        failed.value = true;
      }
      return false;
    }
  }

  function revealHere() {
    if (!covered.value) temporary.value = true;
  }

  return {
    covered,
    masked,
    failed: computed(() => failed.value),
    receive,
    setSession,
    resume: () => restore(true),
    saveMask,
    revealHere,
  };
}
