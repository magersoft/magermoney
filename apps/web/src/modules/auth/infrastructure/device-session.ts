import type { Session } from '@supabase/supabase-js';
import { tokenClaims } from '@/shared/api/token-claims';

// The existing supabase-js key. Pin it on createClient too, so both reads
// always refer to the same record, including after an SDK upgrade.
export const sessionKey = `sb-${new URL(import.meta.env.VITE_SUPABASE_URL).hostname.split('.')[0]}-auth-token`;

/** Routing hints only. Never return credentials to the store or authorise a request here. */
export function deviceSession() {
  let raw: string | null;
  try {
    raw = localStorage.getItem(sessionKey);
  } catch {
    // A read failure is not evidence that the person signed out.
    return undefined;
  }
  try {
    const row = JSON.parse(raw ?? 'null') as Partial<Session> | null;
    if (
      !row?.user?.id ||
      typeof row.access_token !== 'string' ||
      !/^[\w-]+\.[\w-]+=*\.[\w-]+$/.test(row.access_token) ||
      typeof row.refresh_token !== 'string' ||
      !row.refresh_token.trim() ||
      typeof row.expires_at !== 'number' ||
      !Number.isSafeInteger(row.expires_at) ||
      row.expires_at <= 0
    )
      return null;
    const claims = tokenClaims(row.access_token);
    if (
      claims?.sub !== row.user.id ||
      claims.exp !== row.expires_at ||
      typeof claims.session_id !== 'string' ||
      !claims.session_id
    )
      return null;
    return {
      user: {
        id: row.user.id,
        email: typeof row.user.email === 'string' ? row.user.email : undefined,
      },
      sessionId: claims.session_id,
      expired: row.expires_at * 1000 <= Date.now(),
    };
  } catch {
    return null;
  }
}

/** Whose session it is. `undefined` when there is none, or when it cannot be read. */
export const deviceOwner = (): string | undefined => deviceSession()?.user.id;

/** Don't refresh corrupt records or start the SDK retry loop while offline.
 * Keep the record in place for the next online getSession and for local reads. */
export function authStorage() {
  try {
    const storage = window.localStorage;
    storage.getItem(sessionKey);
    return {
      getItem(key: string) {
        if (key === sessionKey) {
          const saved = deviceSession();
          if (!saved || (saved.expired && !navigator.onLine)) return null;
        }
        return storage.getItem(key);
      },
      setItem: (key: string, value: string) => storage.setItem(key, value),
      removeItem: (key: string) => storage.removeItem(key),
    };
  } catch {
    return undefined;
  }
}
