import type { QueryClient } from '@tanstack/vue-query';
import {
  createRepeats,
  createSender,
  fingerprint,
  makeRecord,
  type Engine,
  type ErrorRecord,
  type Failure,
  type Memory,
} from '@magermoney/error-report';
import { RELOAD_MARKER } from '@/app/router';
import { ApiError } from '@/shared/api/client';
import { seen, takeCaught, type Caught } from '@/shared/errors/caught';
import { isChunkLoadError } from '@/shared/layout/route-fallback';

/*
 * Reports the errors nobody expected (ADR 0032). It loads after the start, in a file
 * of its own. The file is named for that and not for what it does: the lists of
 * content blockers know the names of such files, and one file the worker cannot
 * fetch leaves the whole release uninstalled.
 */

const DAY = 86_400_000;
/** So long after a file was lost, losing it again means that reloading did not help. */
const TRIED_AGAIN = 600_000;

/** The person is told of these, or called for them. */
const EXPECTED = new Set([
  'AbortError',
  'NotAllowedError',
  'BuiltOnRefusedError',
  'DeletionUnknownError',
  'ForeignWriteError',
  'NoAnswerError',
  'NotSentError',
  'OwnerNotSignedInError',
  'SilentWriteError',
  'UnsentRowError',
]);

/** The words of Chromium, Safari and Firefox for a request that did not get through. */
const NO_CONNECTION =
  /^(Failed to fetch|network error|Load failed|cancelled|NetworkError when attempting|The network connection was lost|The Internet connection appears|Could not connect to the server|The request timed out)/;

function isExpected(error: unknown): boolean {
  if (error instanceof ApiError) return error.status < 500 && error.code !== 'MALFORMED_RESPONSE';
  if (!(error instanceof Error || error instanceof DOMException)) return false;
  if (EXPECTED.has(error.name) || error.message === 'CancelledError') return true;
  // Of the session's own client: no connection, or a refusal the sign-in screen words.
  if ('__isAuthError' in error) return !(Number((error as { status?: number }).status) >= 500);
  return error instanceof TypeError && NO_CONNECTION.test(error.message);
}

const isLostFile = (error: unknown): error is Error =>
  isChunkLoadError(error) ||
  (error instanceof Error && error.message.startsWith('Unable to preload CSS'));

/** Heard from the whole page and thrown elsewhere: an extension, or a script the browser put in. */
function isForeign(error: unknown): boolean {
  if (!(error instanceof Error || error instanceof DOMException)) return true;
  const stack = error.stack ?? '';
  // The text of an error may name an address of its own.
  const places = stack.replace(error.message, '');
  const first = /[\w-]+:\/\/[^\s)]+/.exec(places)?.[0];
  // No stack at all is how the storage of a browser fails.
  return first ? !first.startsWith(`${location.origin}/`) : places.trim() !== '';
}

/**
 * A lost file has a way out: the router loads the page again by itself, a sheet or a
 * screen is asked for again by the person. Told is what outlived it. The router's mark
 * is there from before the page where it has been loaded again and got nowhere.
 */
function lostFiles(): () => boolean {
  const mark = (name: string) => {
    try {
      return sessionStorage.getItem(name);
    } catch {
      return null;
    }
  };
  const reloaded = mark(RELOAD_MARKER) !== null;
  return () => {
    const before = Number(mark('mm:file-lost'));
    try {
      sessionStorage.setItem('mm:file-lost', String(Date.now()));
    } catch {
      /* Then only the router's way out is known of. */
    }
    return reloaded || Date.now() - before < TRIED_AGAIN;
  };
}

/** The engine and its first number, out of all that the browser says of itself. */
function browser(): { engine: Engine; version?: string | undefined } | undefined {
  const { userAgent } = navigator;
  const of = (pattern: RegExp) => pattern.exec(userAgent)?.[1];
  // Every browser on an iPhone is WebKit, and its number is that of the system.
  const phone = of(/ OS (\d+)_/);
  if (phone) return { engine: 'WebKit', version: phone };
  for (const [engine, pattern] of [
    ['Gecko', /Firefox\/(\d+)/],
    ['Chromium', /Chrome\/(\d+)/],
    ['WebKit', /Version\/(\d+)/],
  ] as const) {
    const version = of(pattern);
    if (version) return { engine, version };
  }
  return undefined;
}

/** Marks and times, nothing of the errors. */
const memory: Memory = {
  read: () => localStorage.getItem('mm:told'),
  write: (marks) => localStorage.setItem('mm:told', marks),
};

/** With the lock shut, a file of a screen would say which one lies under it. */
function ofTheLock(record: ErrorRecord): ErrorRecord {
  const entry = document.querySelector('script[type="module"][src]')?.getAttribute('src')?.slice(1);
  const frames = record.frames.filter(
    ({ file }) => file === entry || /^assets\/(device-lock|passkeys|use-lock-status)-/.test(file),
  );
  const safe = { ...record, frames };
  delete safe.route;
  return safe;
}

export interface Reports {
  dsn: string | undefined;
  release: string;
  environment: string;
  take?: (next: (one: Caught) => void) => void;
}

export function startReports(
  client: QueryClient,
  { dsn, release, environment, take = takeCaught }: Reports,
): void {
  const send = createSender(dsn, {
    // Whoever reloads a broken page must not cut its report off. The page adds nothing of itself.
    request: {
      keepalive: true,
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
      cache: 'no-store',
      priority: 'low',
    },
  });
  if (!send) return take(() => undefined);
  const isNew = createRepeats({ hold: DAY, most: 20, memory });
  const told = new WeakSet<object>();
  const lostAgain = lostFiles();
  const source = { app: 'web', release, environment, origin: location.origin } as const;

  function report({ error, at, message, route, closed, loose }: Caught): void {
    if (typeof error === 'object' && error) {
      if (told.has(error)) return;
      told.add(error);
    }
    // What happens without a connection is not kept for later: it would lie on the device.
    if (!navigator.onLine || (loose && isForeign(error))) return;
    const failure: Failure = { error, at, message, route, browser: browser() };
    // First: Chromium begins the words for it as those for a lost connection.
    if (isLostFile(error)) {
      if (!lostAgain()) return;
      failure.message = 'A file of the app did not load';
      failure.file = /https?:\/\/\S+/.exec(error.message)?.[0];
    } else if (isExpected(error)) {
      // A refused or aborted restore blocks startup, even though cancelling a fetch is routine.
      if (message !== 'Could not restore the device cache' || !(error instanceof DOMException))
        return;
    }
    if (error instanceof ApiError)
      failure.code = error.code === 'UNKNOWN' ? `HTTP_${error.status}` : error.code;
    const record = makeRecord(source, failure);
    const safe = closed ? ofTheLock(record) : record;
    if (isNew([release, ...fingerprint(safe)].join(' '))) void send!(safe);
  }

  const quietly = (one: Caught) => {
    try {
      report(one);
    } catch {
      /* A failure here must not become one more error of the app. */
    }
  };
  take(quietly);
  /** The queries and the writes keep their errors to themselves: nobody throws them. */
  const met = (error: unknown, at = Date.now(), closed = seen.closed()) =>
    quietly({ error, at, route: seen.route(), closed, loose: false });
  for (const cache of [client.getQueryCache(), client.getMutationCache()]) {
    // Of an earlier one it is not known which screen it was, so none is named.
    for (const { state } of cache.getAll())
      if (state.error)
        met(state.error, 'errorUpdatedAt' in state ? state.errorUpdatedAt : undefined, true);
    cache.subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'error') met(event.action.error);
    });
  }
}
