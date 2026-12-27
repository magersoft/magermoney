import { createPrivacy, type PrivacySignal, type PrivacyStorage } from '@/shared/privacy';

/** One device: its stored rows and the tabs that hear each other. */
export function privacyDevice() {
  const rows = new Map<string, unknown>();
  const storage: PrivacyStorage = {
    get: async (owner) => rows.get(owner),
    async update(owner, change) {
      rows.set(owner, change(rows.get(owner)));
    },
  };
  const tabs = new Set<(signal: PrivacySignal) => void>();
  /** `read: false` leaves the tab where a cold start is: the preference not known yet. */
  async function tab(owner: string, { read = true } = {}) {
    const session = { owner, sessionId: 'session' };
    const state = createPrivacy(
      storage,
      (signal) => tabs.forEach((receive) => receive !== state.receive && receive(signal)),
      async () => session,
    );
    tabs.add(state.receive);
    if (read) await state.setSession(session);
    return Object.assign(state, { signIn: () => state.setSession(session) });
  }
  return { rows, storage, tab };
}
