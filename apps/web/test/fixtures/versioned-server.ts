import { NO_RECORD, RECORD_CHANGED, RECORD_VERSION_HEADER } from '@magermoney/contracts';
import { sameValue } from '@magermoney/domain';
import { json, type Fetch } from './income-mount.js';

type Row = Record<string, unknown>;
/** Never the same twice, as in the database: the tab remembers what it has sent. */
let versions = 1000;

/**
 * Records behind an API that compares versions (ADR 0031), by the path they are
 * changed or deleted under. `hold` keeps the next request on its way until it is let go, so
 * that a later one lands first; `lose` writes it and drops the answer.
 */
export function versionedServer(rows: Record<string, Row | null>) {
  const records = new Map<string, Row | null>();
  const put = (path: string, over: Row) =>
    records.set(path, { ...records.get(path), ...over, version: String(++versions) });
  for (const [path, row] of Object.entries(rows)) {
    if (row) put(path, row);
    else records.set(path, null);
  }
  /** What has reached the server, in the order it came in. */
  const landed: { path: string; body: Row; version: string | null; status: number }[] = [];
  let held: Promise<void> | undefined;
  let losing = false;

  const edit: Fetch = async (path, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Row;
    /* Which accounts the person was told of is no field of a goal: the API does not compare it. */
    delete body.releases;
    const version = new Headers(init?.headers).get(RECORD_VERSION_HEADER);
    const [wait, lost] = [held, losing];
    held = undefined;
    losing = false;
    await wait;
    const row = records.get(path) ?? null;
    const reads = row && Object.entries(body).every(([f, v]) => sameValue(f, v, row[f]));
    const answer = (status: number, of: unknown) => {
      landed.push({ path, body, version, status });
      if (lost) throw new TypeError('Failed to fetch');
      return status === 204 ? new Response(null, { status }) : json(of, status);
    };
    if (init?.method === 'DELETE') {
      if (!row) return answer(404, { code: 'NOT_FOUND', message: '' });
      if (version !== null && version !== (row.versionWithAmount ?? row.version))
        return answer(409, { code: RECORD_CHANGED, message: 'Changed', current: row });
      records.delete(path);
      return answer(204, null);
    }
    if (!row && version !== null && version !== NO_RECORD)
      return answer(404, { code: 'record_gone', message: '' });
    if (version !== null && version !== (row?.version ?? NO_RECORD) && !reads)
      return answer(409, { code: RECORD_CHANGED, message: 'Changed', current: row });
    /* A change of nothing is one too, unless it is the repeat of an answered one. */
    if (version === null || version === (row?.version ?? NO_RECORD)) put(path, body);
    return answer(200, records.get(path));
  };
  return {
    landed,
    edit,
    has: (path: string) => records.has(path),
    row: (path: string) => records.get(path) ?? null,
    /** Somebody else changes it: another device, another tab. */
    elsewhere: put,
    removed: (path: string) => void records.delete(path),
    hold(): () => void {
      let go!: () => void;
      held = new Promise((resolve) => (go = resolve));
      return go;
    },
    lose: () => void (losing = true),
  };
}
