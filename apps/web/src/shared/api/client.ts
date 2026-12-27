import { tokenClaims } from './token-claims';

/**
 * The HTTP transport. It knows about tokens and JSON bodies and nothing else —
 * the base URL and the token source are injected by `app`, so this file stays
 * free of app config and of any module's subject matter.
 */

import { CurrencyUsageSchema, ErrorDtoSchema, type CurrencyUsage } from '@magermoney/contracts';

export type GetToken = () => Promise<string | null>;

export interface ApiRequestInit extends RequestInit {
  /**
   * Whose token the request must go with. A write names the account that made
   * it, and the token comes from the session store every tab on the device
   * shares: another tab may have signed someone else in since this one last
   * heard. Set, the request leaves the device only with a token issued to that
   * account. Left out, the request goes as the person the tab followed when it
   * was made (see `createApiClient`).
   */
  owner?: string | null;
}

export interface ApiClient {
  fetch(path: string, init?: ApiRequestInit): Promise<Response>;
}

/**
 * A request that found no token of its owner's on the device: someone else is
 * signed in there now, or nobody is. It never left the device. Retried as a
 * lost session is (`isSessionLost`), so a write waits for its owner; if
 * someone else's sign-in reaches the tab first, it is removed (ADR 0011).
 */
export class OwnerNotSignedInError extends Error {
  constructor() {
    super('The account that made this write is not signed in on this device');
    this.name = 'OwnerNotSignedInError';
  }
}

/**
 * Who a token was issued to: the `sub` claim of the JWT. Read, never trusted
 * (the API checks the signature) and never logged. `null` for anything that is
 * not a JWT with a subject.
 */
function subjectOf(token: string | null): string | null {
  const subject = tokenClaims(token)?.sub;
  return typeof subject === 'string' ? subject : null;
}

/**
 * The client as one account's write uses it: each request goes only with a
 * token issued to `owner`, and fails with `OwnerNotSignedInError` before it
 * leaves the device otherwise. `null` names nobody, and nothing goes.
 */
export function sendAs(client: ApiClient, owner: string | null): ApiClient {
  return { fetch: (path, init = {}) => client.fetch(path, { ...init, owner }) };
}

// A waiting worker says nothing about the one intercepting this page (ADR 0028).
// Share one probe across concurrent reads. A timeout must allow a later retry.
const probes = new WeakMap<ServiceWorker, Promise<boolean>>();
function shellOnly(worker: ServiceWorker): Promise<boolean> {
  const known = probes.get(worker);
  if (known) return known;
  const probe = new Promise<boolean>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const finish = (safe: boolean) => {
      clearTimeout(timer);
      port1.close();
      resolve(safe);
    };
    const timer = setTimeout(() => finish(false), 1500);
    port1.onmessage = (event) => finish(event.data === 'shell-only');
    worker.postMessage('private-reads', [port2]);
  });
  void probe.then(
    (safe) => {
      if (!safe) probes.delete(worker);
    },
    () => probes.delete(worker),
  );
  probes.set(worker, probe);
  return probe;
}

/**
 * How long a read may go without an answer. Several times what the API takes
 * to start from cold (seconds: one bundle, one query for the currencies), and
 * short enough for the person to be told within fifteen seconds, the second
 * try of `connection-mark.ts` included.
 */
export const READ_LIMIT = 12_000;
/** And at the very most, for a server that has shown itself to be slow. */
const READ_LIMIT_MAX = 60_000;

/** The server took a read and did not answer it in time. As good as lost: it is asked again. */
export class NoAnswerError extends TypeError {
  constructor() {
    super('The server did not answer in time');
    this.name = 'NoAnswerError';
  }
}

/**
 * Ends each read in time, and only reads: what became of a write that is given
 * up nobody knows. A read asked again at the same limit would never hear a
 * server that is slower than that, so an address that ran out of time gets
 * twice as long, and then twice what it really takes.
 */
function readsInTime() {
  const limits = new Map<string, number>();
  return async (path: string, send: (signal: AbortSignal) => Promise<Response>) => {
    const limit = limits.get(path) ?? READ_LIMIT;
    const from = Date.now();
    const given = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        limits.set(path, Math.min(limit * 2, READ_LIMIT_MAX));
        reject(new NoAnswerError());
        given.abort();
      }, limit);
    });
    /* An answer is there once all of it is: the body can stop half way too. */
    const whole = async () => {
      const res = await send(given.signal);
      await res.clone().arrayBuffer();
      return res;
    };
    try {
      const res = await Promise.race([whole(), late]);
      const enough = Math.min((Date.now() - from) * 2, READ_LIMIT_MAX);
      if (enough > READ_LIMIT) limits.set(path, enough);
      else limits.delete(path);
      return res;
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * `signedIn` is who the tab follows. A request that names no owner — a read, or
 * a screen's own write — goes as that person, as the tab saw it when the
 * request was made: reading the token can move the tab to whoever the device
 * holds now, and what was made for the previous person must not go as the
 * next. With no token at all it goes as it always did: it cannot carry anyone
 * else's account, and offline its network failure is what tells the screen so.
 * Made while the tab followed nobody, it goes with whatever token there is.
 */
export function createApiClient(
  base: string,
  getToken: GetToken,
  signedIn: () => string | null = () => null,
): ApiClient {
  const inTime = readsInTime();
  return {
    fetch(path: string, init: ApiRequestInit = {}): Promise<Response> {
      const read = (init.method ?? 'GET').toUpperCase() === 'GET';
      return read
        ? inTime(path, (signal) => send(path, { signal, ...init }, true))
        : send(path, init, false);
    },
  };

  async function send(
    path: string,
    { owner, ...init }: ApiRequestInit,
    read: boolean,
  ): Promise<Response> {
    const following = owner === undefined ? signedIn() : null;
    const controller = read && globalThis.navigator?.serviceWorker?.controller;
    if (controller && !(await shellOnly(controller))) throw new TypeError('Unsafe API cache');
    const token = await getToken();
    if (read && controller !== globalThis.navigator?.serviceWorker?.controller)
      throw new TypeError('Service worker changed');
    // The token checked is the token sent: nothing is awaited in between.
    const refused =
      owner !== undefined
        ? owner === null || subjectOf(token) !== owner
        : following !== null && token !== null && subjectOf(token) !== following;
    if (refused) throw new OwnerNotSignedInError();
    const headers = new Headers(init.headers);
    if (token) headers.set('authorization', `Bearer ${token}`);
    if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
    return fetch(`${base}${path}`, { ...init, headers, cache: 'no-store' });
  }
}

/**
 * A failure the UI can act on: the HTTP status for deciding what to do, the
 * API's own code for deciding what it was, and a message already written for a
 * person (the API never returns anything else, see shared/errors in apps/api).
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The field of the request the refusal is about, when it is about one. */
    readonly field?: string,
    /** The records still holding the currency a `CURRENCY_IN_USE` refusal is about. */
    readonly usage?: CurrencyUsage,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * True when the request never reached the API: `fetch` rejects with a
 * `TypeError` when the device is offline, the DNS fails or the connection
 * drops. An `ApiError` is the opposite — the server answered, and answering
 * twice would not change its mind — so only the former is worth retrying.
 */
export function isNetworkFailure(error: unknown): boolean {
  if (error instanceof ApiError) return false;
  return error instanceof TypeError;
}

/**
 * True when the request went without its owner's session: the API turned it
 * away for want of a valid one (its authentication runs before anything else,
 * so the request was never looked at), or the client never sent it because
 * the token on the device was not its owner's. Either way nothing was written,
 * and sending it again once the owner is signed in writes it once.
 */
export function isSessionLost(error: unknown): boolean {
  return (
    (error instanceof ApiError && error.status === 401) || error instanceof OwnerNotSignedInError
  );
}

/** What `parse` needs from a schema, so this file does not depend on a zod version. */
export interface ResponseSchema<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false; error: Error };
}

/*
 * What a refusal says is its code; `usage` only adds to it. The server may be
 * older than the page and count fewer places, and then the detail is dropped
 * and the refusal stays the one it is.
 */
const RefusalSchema = ErrorDtoSchema.extend({
  usage: CurrencyUsageSchema.optional().catch(undefined),
});

/**
 * The single door every response comes through. A body that does not match the
 * contract is a failure here rather than a stray `undefined` three layers up.
 */
export async function parse<T>(res: Response, schema: ResponseSchema<T>): Promise<T> {
  const body: unknown = await res.json().catch(() => null);

  if (!res.ok) {
    const parsed = RefusalSchema.safeParse(body);
    throw parsed.success
      ? new ApiError(
          res.status,
          parsed.data.code,
          parsed.data.message,
          parsed.data.field,
          parsed.data.usage,
        )
      : new ApiError(res.status, 'UNKNOWN', res.statusText || 'Request failed');
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError(res.status, 'MALFORMED_RESPONSE', parsed.error.message);
  return parsed.data;
}

/**
 * A list of whatever the item schema validates. Endpoints that answer with an
 * array would otherwise force every caller to depend on a zod version of its
 * own, which is exactly what `ResponseSchema` exists to avoid.
 */
export function listOf<T>(item: ResponseSchema<T>): ResponseSchema<T[]> {
  return {
    safeParse(input: unknown) {
      if (!Array.isArray(input)) return { success: false, error: new Error('Expected an array') };
      const out: T[] = [];
      for (const [i, raw] of input.entries()) {
        const parsed = item.safeParse(raw);
        if (!parsed.success)
          return { success: false, error: new Error(`Item ${i}: ${parsed.error.message}`) };
        out.push(parsed.data);
      }
      return { success: true, data: out };
    },
  };
}
