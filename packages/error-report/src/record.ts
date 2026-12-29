import { apiFile, framesOf, webFile, type Frame } from './frames.js';
import {
  knownCode,
  knownEnvironment,
  knownMessage,
  knownRelease,
  knownRoute,
  knownType,
} from './known.js';

/** What sends the reports. */
export interface Source {
  app: 'web' | 'api';
  release: string;
  environment: string;
  /** Of the page. Its files are the only ones a report names. */
  origin?: string;
}

export type Engine = 'Chromium' | 'WebKit' | 'Gecko';

export interface Failure {
  error: unknown;
  /** When it happened, not when it is sent. */
  at: number;
  /** The pattern of the address, `/accounts/:id`. */
  route?: string | undefined;
  code?: string | undefined;
  /** What the app says of it where it goes on. */
  message?: string | undefined;
  browser?: { engine: Engine; version?: string | undefined } | undefined;
  /** A file that did not load. */
  file?: string | undefined;
}

/**
 * All a report can say. It is put together from this list and nothing is taken
 * out of anything: a field nobody thought of is not sent (ADR 0032).
 */
export interface ErrorRecord {
  app: 'web' | 'api';
  /** The commit. */
  release: string;
  environment: string;
  at: number;
  type: string;
  cacheError?: string;
  code?: string;
  message?: string;
  route?: string;
  browser?: { engine: Engine; version?: string };
  /** The innermost first. */
  frames: Frame[];
}

/** An error is somebody else's object: looking at it may throw. */
function look<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function makeRecord(source: Source, failure: Failure): ErrorRecord {
  const { at, browser } = failure;
  const error = look(() =>
    failure.error instanceof Error || failure.error instanceof DOMException
      ? {
          name: knownType(failure.error.name) ?? knownType(failure.error.constructor.name),
          text: text(failure.error.message),
          stack: text(failure.error.stack),
          code: (failure.error as { code?: unknown }).code,
        }
      : undefined,
  );
  const type = error ? (error.name ?? 'Error') : 'Unknown';
  const code = knownCode(failure.code) ?? knownCode(error?.code, type);
  const message = knownMessage(failure.message) ?? knownMessage(error?.text);
  // The startup gate reports a second error. Only read its immediate cause's
  // allow-listed name, never its text, frames, or a further cause.
  const cacheError = look(() => {
    if (source.app !== 'web') return;
    const cause =
      failure.message === 'Could not restore the device cache'
        ? failure.error
        : failure.message === 'Device cache unavailable' && failure.error instanceof Error
          ? failure.error.cause
          : undefined;
    if (cause instanceof Error || cause instanceof DOMException) return knownType(cause.name);
    return undefined;
  });
  const route = knownRoute(failure.route);
  const fileOf = (address: string) =>
    source.app === 'api' ? apiFile(address) : webFile(address, source.origin ?? '');
  const lost = failure.file && fileOf(failure.file);
  return {
    app: source.app,
    release: knownRelease(source.release),
    environment: knownEnvironment(source.environment),
    at,
    type,
    ...(code && { code }),
    ...(cacheError && { cacheError }),
    ...(message && { message }),
    ...(route && { route }),
    ...(browser &&
      ['Chromium', 'WebKit', 'Gecko'].includes(browser.engine) && {
        browser: {
          engine: browser.engine,
          ...(/^\d{1,3}$/.test(browser.version ?? '') && { version: browser.version! }),
        },
      }),
    frames: lost ? [{ file: lost }] : error ? framesOf(error.stack, error.text, fileOf) : [],
  };
}
