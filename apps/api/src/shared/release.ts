/** Written into the bundle by `scripts/build-vercel.ts`; absent where the API runs from its sources. */
declare const __RELEASE__: string | undefined;

/** The commit this code was built from. */
export const release =
  (typeof __RELEASE__ === 'string' && __RELEASE__) ||
  process.env.VERCEL_GIT_COMMIT_SHA?.trim() ||
  'local';

/** `production`, `preview`, or `local` outside Vercel. */
export const environment = process.env.VERCEL_ENV?.trim() || 'local';
