import type { MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import {
  createRepeats,
  createSender,
  fingerprint,
  makeRecord,
  type Failure,
} from '@magermoney/error-report';
import type { AppEnv } from '../../app.js';

/** Tells the error service of a failure, and never says how that went. */
export type ReportError = (failure: Promise<Failure>) => void;

export interface ReporterOptions {
  /** `SENTRY_DSN`. Without it there is no reporter. */
  dsn: string | undefined;
  release: string;
  environment: string;
  /** Keeps the function alive until the report has gone; the answer goes out before. */
  waitUntil?: (work: Promise<unknown>) => void;
}

const HOUR = 3_600_000;

/**
 * One and the same failure is told once an hour by each instance of the function.
 * What is told, and what never is, is decided in `@magermoney/error-report`.
 */
export function createErrorReporter({
  dsn,
  release,
  environment,
  waitUntil = () => undefined,
}: ReporterOptions): ReportError | undefined {
  const send = createSender(dsn, { timeout: 3_000 });
  if (!send) return undefined;
  const isNew = createRepeats({ hold: HOUR, most: 30 });
  const tell = async (failure: Promise<Failure>) => {
    try {
      const record = makeRecord({ app: 'api', release, environment }, await failure);
      if (isNew(fingerprint(record).join(' '))) await send(record);
    } catch {
      /* A failure of the report is not a failure of the API. */
    }
  };
  return (failure) => {
    try {
      waitUntil(tell(failure));
    } catch {
      /* Not in a request: then it goes without being waited for. */
    }
  };
}

/** The code of an answer nobody threw. The answer itself is left to whoever asked. */
const codeIn = async (answer: Response): Promise<string | undefined> => {
  const body: unknown = await answer.json().catch(() => null);
  return typeof body === 'object' && body && 'code' in body ? String(body.code) : undefined;
};

/** Every answer that blames the server is told, whether something was thrown or a use case said so. */
export const watchErrors =
  (report: ReportError): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    await next();
    const { status } = c.res;
    if (status < 500) return;
    const failure = { error: c.error, at: Date.now(), route: matchedRoutes(c).at(-1)?.path };
    report(
      c.error
        ? Promise.resolve(failure)
        : codeIn(c.res.clone()).then((code) => ({ ...failure, code: code ?? `HTTP_${status}` })),
    );
  };
