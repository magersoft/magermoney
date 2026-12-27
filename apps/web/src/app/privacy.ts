import { watch } from 'vue';
import { useSessionStore, type Session } from '@/modules/auth';
import { notifyPeers, openChannel } from '@/shared/api/tabs';
import { createPrivacy, interactions, privacyStorage, type PrivacySignal } from '@/shared/privacy';

/** Follow the existing session and leave cache ownership, routing and replay alone. */
export function bindPrivacy(session: Session, storage = privacyStorage) {
  const auth = useSessionStore();
  const channel = openChannel('magermoney:privacy');
  const privacy = createPrivacy(
    storage,
    (signal) => notifyPeers(channel, signal),
    async (stillCurrent) => {
      // A wake should not wait for proactive token rotation on a slow connection.
      const saved = auth.localIdentity();
      if (saved) return saved;
      const token = await session.getAccessToken(stillCurrent);
      return token ? auth.identity : null;
    },
  );
  const stop = watch(
    () => auth.identity,
    (identity) => void privacy.setSession(identity),
    {
      immediate: true,
      flush: 'sync',
    },
  );
  if (channel) channel.onmessage = ({ data }: MessageEvent<PrivacySignal>) => privacy.receive(data);

  const events = new AbortController();
  const options = { signal: events.signal, capture: true, passive: true };
  const visible = () => {
    if (document.visibilityState === 'hidden') privacy.background();
    else void privacy.resume();
  };
  if (document.visibilityState === 'hidden') privacy.background();
  document.addEventListener('visibilitychange', visible, options);
  document.addEventListener('resume', visible, options);
  window.addEventListener('focus', visible, { signal: events.signal });
  window.addEventListener('pageshow', visible, options);
  window.addEventListener('pagehide', privacy.background, options);
  for (const type of interactions) window.addEventListener(type, privacy.interact, options);

  function dispose() {
    stop();
    channel?.close();
    events.abort();
    void privacy.setSession(null);
  }
  return { ...privacy, dispose };
}
