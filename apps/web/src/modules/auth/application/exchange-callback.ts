import { err, ok, type Result } from 'neverthrow';
import type { PrivacySession } from '@/shared/privacy';
import { providerSessionId } from '../infrastructure/session-store';
import { supabase } from '../infrastructure/supabase';

/**
 * Turns the callback URL into a session. GoTrue lands here with `?code=…`
 * (PKCE) or with `?error=…&error_description=…` when the provider refused.
 * `exchangeCodeForSession` takes the bare code, not the URL.
 *
 * Answers whose new session it is, without the token: a PIN reset accepts only
 * a session made here (`createPinReset`).
 */
export async function exchangeCallback(
  url: URL,
  client: () => {
    auth: {
      exchangeCodeForSession(code: string): Promise<{
        data: { session: { user: { id: string }; access_token: string } | null };
        error: { message: string } | null;
      }>;
    };
  } = supabase,
): Promise<Result<PrivacySession | null, string>> {
  const refused = url.searchParams.get('error_description') ?? url.searchParams.get('error');
  if (refused) return err(refused);
  const code = url.searchParams.get('code');
  if (!code) return err('missing code');
  try {
    const { data, error } = await client().auth.exchangeCodeForSession(code);
    if (error) return err(error.message);
    const { session } = data;
    return ok(session && { owner: session.user.id, sessionId: providerSessionId(session) });
  } catch {
    // The SDK throws when the device cannot store the session.
    return err('session not stored');
  }
}
