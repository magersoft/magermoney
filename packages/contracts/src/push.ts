import { z } from 'zod';

// Validate again immediately before sending, including rows written outside this API.
export const PushEndpoint = z
  .string()
  .max(2048)
  .refine((raw) => {
    try {
      const u = new URL(raw);
      if (
        u.href !== raw ||
        u.protocol !== 'https:' ||
        u.port ||
        u.username ||
        u.password ||
        u.search ||
        u.hash
      )
        return false;
      const host = u.hostname;
      if (host === 'fcm.googleapis.com') return /^\/fcm\/send\/[A-Za-z0-9_:-]+$/.test(u.pathname);
      if (host === 'updates.push.services.mozilla.com')
        return /^\/wpush\/v[12]\/[A-Za-z0-9_=-]+$/.test(u.pathname);
      return /^([a-z0-9-]+\.)+push\.apple\.com$/.test(host) && u.pathname.length > 1;
    } catch {
      return false;
    }
  });
export const PushPreferences = z.object({
  hour: z.number().int().min(0).max(23),
  zone: z
    .string()
    .max(80)
    .refine((zone) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: zone });
        return true;
      } catch {
        return false;
      }
    }),
  locale: z.enum(['ru', 'en']),
  expenses: z.boolean(),
  payday: z.boolean(),
  balances: z.boolean(),
  details: z.boolean(),
});
export type Preferences = z.infer<typeof PushPreferences>;
export const PushDevice = z.object({ id: z.uuid(), owner: z.uuid(), revoke: z.uuid() });
export const PushHistory = z.object({
  day: z.iso.date().nullable(),
  balances: z.iso.date().nullable(),
});
export const PushRegistration = PushDevice.extend({
  revision: z.uuid().nullable(),
  previous: PushHistory.optional(),
  preferences: PushPreferences,
  endpoint: PushEndpoint,
  keys: z.object({ auth: z.base64url().length(22), p256dh: z.base64url().length(87) }),
});
export type Registration = z.infer<typeof PushRegistration>;
export const PushState = z.object({ revision: z.uuid(), preferences: PushPreferences });
export const PushConfig = z.object({
  publicKey: z.string(),
  scheduled: z.boolean(),
  current: PushState.nullable(),
});
