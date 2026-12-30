import { onlineManager } from '@tanstack/vue-query';
import { readInTime, type ReadWatch } from './read-time';
import { markReplayed } from './replayed';
import { tokenClaims } from './token-claims';
import { isDeletion, kindOf, tellLate, undoes } from './late-answers';
import { answerInTime, SilentWriteError } from './write-time';

/**
 * The HTTP transport. It knows about tokens and JSON bodies and nothing else —
 * the base URL and the token source are injected by `app`, so this file stays
 * free of app config and of any module's subject matter.
 */

import {
  type MovedBalance,
  CurrencyUsageSchema,
  ErrorDtoSchema,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  RECORD_VERSION_HEADER,
  SavedBeforeSchema,
  type CurrencyUsage,
  type SavedBefore,
} from '@magermoney/contracts';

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
  /**
   * The body as of the moment it is asked for. A write that says how old it is waits for
   * a token before it goes, and a phone may sleep through that wait. Asked for last, and
   * sent in place of `body`.
   */
  bodyNow?: () => string;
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
 * A write that stayed on the device: there was no connection to send it on, and
 * no earlier try of the same write may have arrived either. Only then is it true
 * that nothing was saved. A network failure all the same, for whoever retries.
 */
export class NotSentError extends TypeError {
  constructor(cause?: unknown) {
    super('There was no connection to send this write on', { cause });
    this.name = 'NotSentError';
  }
}

/** The same write sent again: a create by its key, anything else by what it writes to. */
const writeId = (method: string, path: string, headers: Headers): string =>
  headers.get(IDEMPOTENCY_KEY_HEADER) ?? `${method} ${path}`;

/** The keys whose stored answer has to be told from a new one. */
const asked = new Set<string>();

/**
 * From now until it is called off, a write under this key that was saved before
 * fails with `idempotency_key_reused` and the record it made, even when it is the
 * same request: the server answers that one from what it keeps, as if it had
 * written it just now. Kept beside the write and not in it: one parked on the
 * device goes out later with nobody there to be told, and is then simply saved.
 */
export function askWhetherSaved(key: string): () => void {
  asked.add(key);
  return () => void asked.delete(key);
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
 * `signedIn` is who the tab follows. A request that names no owner — a read, or
 * a screen's own write — goes as that person, as the tab saw it when the
 * request was made: reading the token can move the tab to whoever the device
 * holds now, and what was made for the previous person must not go as the
 * next. With no token at all it goes as it always did: it cannot carry anyone
 * else's account, and offline its network failure is what tells the screen so.
 * Made while the tab followed nobody, it goes with whatever token there is.
 *
 * `watchRead` is asked for every read as it is made, and told if that one waits
 * too long (`read-time.ts`).
 *
 * A write is waited for no longer than `write-time.ts` says, and heard all the
 * same: how a screen's own write ended after that is told by `tellLate`. Not when it
 * has been sent again, for that try has the outcome, and the queue always sends again.
 *
 * Except a change of a record that newer values were sent over since, when it went
 * without a version (ADR 0031): whichever lands last stays then, and the older one
 * may have landed last. That is told of any write, the queue's too.
 */
export function createApiClient(
  base: string,
  getToken: GetToken,
  signedIn: () => string | null = () => null,
  watchRead?: () => ReadWatch,
): ApiClient {
  /** The writes that went out and got no answer: each may have been saved. */
  const unanswered = new Set<string>();
  /** Each write on its way, and the bodies of the tries that went after it. */
  const onWay = new Map<string, Set<{ later: unknown[] }>>();
  return {
    fetch(path: string, init: ApiRequestInit = {}): Promise<Response> {
      const read = (init.method ?? 'GET').toUpperCase() === 'GET';
      return read
        ? readInTime((signal) => send(path, { signal, ...init }, true), watchRead?.())
        : send(path, init, false);
    },
  };

  async function send(
    path: string,
    { owner, bodyNow, ...init }: ApiRequestInit,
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
    const request: RequestInit = { ...init, headers, cache: 'no-store' };
    if (read) return fetch(`${base}${path}`, request);
    if (bodyNow) request.body = bodyNow();

    const method = (init.method ?? 'GET').toUpperCase();
    const id = writeId(method, path, headers);
    // Asked before it goes: a connection that drops under a request may have carried it.
    const online = onlineManager.isOnline();
    const mine = { later: [] as unknown[] };
    const tries = onWay.get(id) ?? new Set();
    onWay.set(id, tries);
    for (const { later } of tries) later.push(init.body);
    tries.add(mine);
    const over = () => {
      tries.delete(mine);
      if (tries.size === 0 && onWay.get(id) === tries) onWay.delete(id);
    };
    const about = { kind: kindOf(path), deletes: isDeletion(method, init.body) };
    /** Says so if it was written over newer values. */
    const overtook = (answer: Response): boolean => {
      if (!answer.ok || headers.has(IDEMPOTENCY_KEY_HEADER)) return false;
      /* The server has compared versions, and would not have written it over a newer one. */
      if (headers.has(RECORD_VERSION_HEADER)) return false;
      if (!undoes(method, init.body, mine.later)) return false;
      if ((owner === undefined ? following : owner) === signedIn())
        tellLate({ ...about, overtook: true, record: path });
      return true;
    };
    try {
      const answer = await answerInTime(fetch(`${base}${path}`, request), async (late) => {
        over();
        if (overtook(late) || mine.later.length > 0) return;
        const failure = await refusalOf(late, method);
        if (owner === undefined && following === signedIn() && !isUnanswered(failure))
          tellLate({ ...about, failure });
      });
      over();
      overtook(answer);
      unanswered.delete(id);
      if (asked.has(id) && answer.headers.get(IDEMPOTENT_REPLAYED_HEADER) === 'true')
        throw new ApiError(
          answer.status,
          'idempotency_key_reused',
          'This was saved by an earlier try',
          undefined,
          undefined,
          SavedBeforeSchema.safeParse(await answer.json().catch(() => null)).data,
        );
      return answer;
    } catch (error) {
      if (!(error instanceof SilentWriteError)) over();
      if (!isNetworkFailure(error)) throw error;
      if (online) unanswered.add(id);
      else if (!unanswered.has(id)) throw new NotSentError(error);
      throw error;
    }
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
    /** The record an `idempotency_key_reused` refusal is about: the first try made it. */
    readonly saved?: SavedBefore,
    /** The record a `record_changed` refusal is about, as it is now; `null` when it is gone. */
    readonly current?: object | null,
    /** The balances a `balance_moved` or a `balance_written_since` refusal asks about. */
    readonly moved?: readonly MovedBalance[],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * True when no answer came: `fetch` rejects with a `TypeError` when the device
 * is offline, the DNS fails or the connection drops, before the request arrived
 * or after. An `ApiError` is the opposite — the server answered, and answering
 * twice would not change its mind — so only the former is worth retrying.
 */
export function isNetworkFailure(error: unknown): boolean {
  if (error instanceof ApiError) return false;
  return error instanceof TypeError;
}

/**
 * True when nobody here knows what became of a write: it left the device and no
 * answer of the API's came back. The connection broke, something on the way
 * answered in its place (a page that is not the API's words, hence `UNKNOWN`,
 * whatever its status), the answer broke off half-way, or an earlier try is still
 * being written. It may well be saved.
 */
export function isUnanswered(error: unknown): boolean {
  if (!(error instanceof ApiError))
    return isNetworkFailure(error) && !(error instanceof NotSentError);
  return (
    error.code === 'MALFORMED_RESPONSE' ||
    error.code === 'idempotency_key_in_progress' ||
    error.code === 'UNKNOWN'
  );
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
 * What a refusal says is its code; `usage` and `saved` only add to it. The server may be
 * older than the page and count fewer places, and then the detail is dropped
 * and the refusal stays the one it is.
 */
const RefusalSchema = ErrorDtoSchema.extend({
  usage: CurrencyUsageSchema.optional().catch(undefined),
  saved: SavedBeforeSchema.optional().catch(undefined),
  current: ErrorDtoSchema.shape.current.catch(undefined),
  moved: ErrorDtoSchema.shape.moved.catch(undefined),
});

/** The record of a refusal, by the contract the answer would have had. One that does not fit it is not told of. */
function recordAs(
  schema: ResponseSchema<unknown> | undefined,
  current: object | null | undefined,
): object | null | undefined {
  if (!current || !schema) return current;
  const parsed = schema.safeParse(current);
  return parsed.success ? (parsed.data as object) : undefined;
}

/** What the server says no with. */
export async function refusalIn(
  res: Response,
  record?: ResponseSchema<unknown>,
): Promise<ApiError> {
  const parsed = RefusalSchema.safeParse(await res.json().catch(() => null));
  return parsed.success
    ? new ApiError(
        res.status,
        parsed.data.code,
        parsed.data.message,
        parsed.data.field,
        parsed.data.usage,
        parsed.data.saved,
        recordAs(record, parsed.data.current),
        parsed.data.moved,
      )
    : new ApiError(res.status, 'UNKNOWN', res.statusText || 'Request failed');
}
/** Whether a write was refused, for whoever does not need what it answered. A record that is gone is deleted. */
const refusalOf = async (res: Response, method?: string): Promise<ApiError | undefined> =>
  res.ok || (method === 'DELETE' && res.status === 404) ? undefined : refusalIn(res);

/**
 * The single door every response comes through. A body that does not match the
 * contract is a failure here rather than a stray `undefined` three layers up.
 */
export async function parse<T>(res: Response, schema: ResponseSchema<T>): Promise<T> {
  if (!res.ok) throw await refusalIn(res, schema);

  const body: unknown = await res.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError(res.status, 'MALFORMED_RESPONSE', parsed.error.message);
  if (res.headers.get(IDEMPOTENT_REPLAYED_HEADER) === 'true') markReplayed(parsed.data);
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
