import { useQueryClient } from '@tanstack/vue-query';
import { useSession } from '@/modules/auth';
import { countUnsentWrites } from '@/shared/api/unsaved-writes';
import { useOwnerId } from '@/shared/api/use-api';

/**
 * Signing out, as the settings screen offers it. Signing out clears the device
 * (ADR 0011), so the screen asks first how many of the person's writes would go
 * with it; counted at the moment of asking, since a write can land or be
 * refused at any time.
 */
export function useSignOut(): { unsent: () => number; signOut: () => Promise<boolean> } {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  const session = useSession();
  return {
    unsent: () => {
      const id = ownerId();
      return id === null ? 0 : countUnsentWrites(qc, id);
    },
    signOut: () => session.signOut(),
  };
}
