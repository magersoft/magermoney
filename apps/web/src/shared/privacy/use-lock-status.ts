import { computed } from 'vue';
import type { Privacy } from '.';

/**
 * Whether this device has a lock, as far as it is known. While the device is
 * read again the last answer stands, and after a read that failed there is
 * none: `enabled` is false then too, and "off" would be a guess (ADR 0024).
 */
export function useLockStatus(privacy: Pick<Privacy, 'failed' | 'covered' | 'enabled'>) {
  const known = computed<'on' | 'off' | undefined>((before) => {
    if (privacy.failed.value || privacy.covered.value) return before;
    return privacy.enabled.value ? 'on' : 'off';
  });
  return {
    /** The last sure answer: what a form on the screen goes by. */
    known,
    /** What to say in words. */
    status: computed(() => (privacy.failed.value ? 'unknown' : known.value)),
  };
}
