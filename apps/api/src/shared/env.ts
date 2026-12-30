import { z } from 'zod';

const csv = (raw: string) =>
  raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const schema = z.object({
  PORT: z
    .string()
    .trim()
    .optional()
    .transform((value) => value || '3000')
    .refine((value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535, {
      message: 'PORT must be a whole number from 1 to 65535',
    })
    .transform(Number),
  SPENDS_READ_ONLY: z.enum(['true', 'false']).optional(),
  DATABASE_URL: z.string().url(),
  // Either of the two verifies a Supabase JWT: the JWKS derived from
  // SUPABASE_URL (ES256/RS256) or the legacy shared secret (HS256).
  // Boot fails when both are missing; see `assertJwtConfigured`.
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_JWT_SECRET: z.string().min(32).optional(),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  PUSH_ORIGIN: z.url().optional().catch(undefined),
  CRON_SECRET: z.string().min(8),
  PUSH_CRON_SECRET: z.string().trim().min(32).optional().catch(undefined),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://127.0.0.1:5173')
    .transform(csv)
    .pipe(z.array(z.string()).min(1)),
  ALLOW_VERCEL_PREVIEWS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  FIAT_RATES_URL: z.string().url().default('https://open.er-api.com/v6/latest/USD'),
  CRYPTO_RATES_URL: z.string().url().default('https://api.coingecko.com/api/v3/simple/price'),
  /** Where unexpected errors are reported. Absent, they are only logged. */
  SENTRY_DSN: z.string().trim().optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

export type Env = z.infer<typeof schema>;

export const loadEnv = (source: NodeJS.ProcessEnv = process.env): Env => schema.parse(source);

/**
 * A running API must be able to verify user tokens. Fail loudly at boot rather
 * than answering every authenticated request with a 401.
 */
export function assertJwtConfigured(env: Env): void {
  if (!env.SUPABASE_URL && !env.SUPABASE_JWT_SECRET)
    throw new Error(
      'JWT verification is not configured: set SUPABASE_URL (JWKS) or SUPABASE_JWT_SECRET (HS256 fallback).',
    );
}
