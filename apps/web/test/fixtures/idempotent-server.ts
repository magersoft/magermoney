import { IDEMPOTENT_REPLAYED_HEADER } from '@magermoney/contracts';
import { createApiClient } from '../../src/shared/api/client.js';
import { apiOf, json, type Fetch } from './income-mount.js';
import { typedBody } from './typed-body.js';

export interface Write {
  path: string;
  key: string | null;
  body: Record<string, unknown>;
}

/**
 * An API that keeps what it is sent, as the real one does (ADR 0007): a key is
 * remembered together with what was written under it, the same request again is
 * answered from there, and another request under it is refused with the record
 * it made. `lose` says what becomes of an answer after the write.
 */
export function idempotentServer(
  record: (write: Write, n: number) => Record<string, unknown>,
  reads: (path: string) => Response | undefined = () => undefined,
) {
  const kept = new Map<string, { request: string; answer: Record<string, unknown> }>();
  const rows: { path: string; row: Record<string, unknown> }[] = [];
  const writes: Write[] = [];
  const server = {
    /** Who is signed in: their token goes with every request, and only with theirs. */
    owner: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    /** Every request that writes, repeats included. */
    writes,
    /** What came of them. */
    rows: (path: string) => rows.filter((r) => r.path === path).map((r) => r.row),
    /** Another answer in place of the server's own, which has done its work by then. */
    lose: (() => undefined) as (write: Write) => Response | Error | undefined,
    /** An answer from something on the way, with the write never reaching the server. */
    stop: (() => undefined) as (write: Write) => Response | undefined,
    /** How long an answer is on its way, with the server's work done. */
    wait: (() => undefined) as (write: Write) => Promise<void> | undefined,
    /** What a delete is answered with in place of 204; the record stays then. */
    refuse: (() => undefined) as (path: string) => Response | Error | undefined,
    /** Every delete that was asked for. */
    deletes: [] as string[],
    fetch: undefined as unknown as Fetch,
  };
  const answer = (write: Write): Response => {
    /* The order of the fields says nothing, as in the API's `canonicalJson`. */
    const request = JSON.stringify([write.path, Object.entries(write.body).sort()]);
    const known = write.key ? kept.get(write.key) : undefined;
    if (known && known.request !== request)
      return json({ code: 'idempotency_key_reused', message: '', saved: known.answer }, 422);
    if (known) {
      const again = json(known.answer, 201);
      again.headers.set(IDEMPOTENT_REPLAYED_HEADER, 'true');
      return again;
    }
    const row = record(write, rows.length + 1);
    rows.push({ path: write.path, row });
    if (write.key) kept.set(write.key, { request, answer: row });
    return json(row, 201);
  };
  const routes = apiOf((path, init) => {
    if (!init?.method || init.method === 'GET') return reads(path);
    if (init.method === 'DELETE') {
      server.deletes.push(path);
      const refusal = server.refuse(path);
      if (refusal instanceof Error) throw refusal;
      if (refusal) return refusal;
      const at = rows.findIndex((r) => r.row.id === path.split('/').at(-1));
      if (at < 0) return json({ code: 'not_found', message: '' }, 404);
      rows.splice(at, 1);
      return new Response(null, { status: 204 });
    }
    const write = {
      path,
      key: new Headers(init.headers).get('idempotency-key'),
      body: typedBody(init.body),
    };
    writes.push(write);
    const stopped = server.stop(write);
    if (stopped) return stopped;
    if (init.method !== 'POST') {
      const id = path.split('/').at(-1);
      const row = rows.find((r) => r.row.id === id)?.row;
      return json(Object.assign(row ?? {}, write.body));
    }
    const said = answer(write);
    const lost = server.lose(write);
    if (lost instanceof Error) throw lost;
    const late = server.wait(write);
    return late ? late.then(() => lost ?? said) : (lost ?? said);
  });
  /* The app's own client over it: what it reads off an answer is part of what is tested. */
  globalThis.fetch = ((url: string, init?: RequestInit) => routes(url, init)) as typeof fetch;
  const client = createApiClient('', () =>
    Promise.resolve(['x', btoa(JSON.stringify({ sub: server.owner })), 'x'].join('.')),
  );
  server.fetch = (path, init) => client.fetch(path, init);
  return server;
}
