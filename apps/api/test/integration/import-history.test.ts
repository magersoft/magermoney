import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseArgs, runImport } from '../../scripts/import/run.js';
import { newDbUser, sql } from './helpers.js';

const HEADER = 'Месяц/Год,USD,EUR,RUB,Сохранено USD,Сохранено EUR,Сохранено RUB,Комментарий';
/** Synthetic: three months written down, then the live row and a forecast. */
const sheet = ([october, november, december]: [string, string, string]) =>
  [
    HEADER,
    `октября 2025,"$${october},00","€9 100,50","900 000,00 ₽",,,,Первый месяц`,
    `ноября 2025,"$${november},00","€9 600,00","950 500,25 ₽","$500,00","€499,50","50 500,25 ₽",`,
    `декабря 2025,"$${december},00","€8 900,00","880 000,00 ₽",,,,"Отпуск, билеты"`,
    `января 2026,"$11 000,00","€10 000,00","1 000 000,00 ₽",,,,живая строка`,
    `февраля 2026,"$12 000,00",,,,,,прогноз`,
  ].join('\n');

let first: string;
let second: string;
const people: string[] = [];

beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'import-history-'));
  first = join(dir, 'history.csv');
  second = join(dir, 'history-2.csv');
  await writeFile(first, sheet(['10 000', '10 005', '10 008']));
  await writeFile(second, sheet(['11 110', '11 115', '11 118']));
});

// Everything this file made goes with its people: snapshots cascade from them.
afterAll(async () => {
  if (people.length > 0) await sql`delete from auth.users where id in ${sql(people)}`;
});

async function person(): Promise<{ id: string; email: string }> {
  const id = await newDbUser('task099');
  people.push(id);
  const [row] = await sql<{ email: string }[]>`select email from auth.users where id = ${id}`;
  return { id, email: row!.email };
}

const run = (email: string, file: string, takenOn: string, ...flags: string[]) => {
  const lines: string[] = [];
  const done = runImport(
    parseArgs([
      '--user',
      email,
      '--history',
      file,
      '--history-until',
      '2025-12',
      '--history-taken-on',
      takenOn,
      ...flags,
    ]),
    sql,
    { log: (s) => lines.push(s) },
  );
  return { lines, done };
};

const monthsOf = (userId: string) => sql<
  {
    month: string;
    kind: string;
    takenOn: string | null;
    usd: string | null;
    comment: string | null;
  }[]
>`
  select to_char(s.month, 'YYYY-MM') as month, s.kind, to_char(s.taken_on, 'YYYY-MM-DD') as taken_on,
         (select t.amount::text from snapshot_totals t
          where t.snapshot_id = s.id and t.user_id = s.user_id and t.currency = 'USD') as usd,
         s.comment
  from snapshots s where s.user_id = ${userId} order by s.month`;

describe('import: savings history into legacy Snapshots', () => {
  it('writes one legacy Snapshot per month written down, the day only on the last', async () => {
    const { id, email } = await person();
    await run(email, first, '2026-01-12').done;
    expect(await monthsOf(id)).toEqual([
      { month: '2025-10', kind: 'legacy', takenOn: null, usd: '10000', comment: 'Первый месяц' },
      { month: '2025-11', kind: 'legacy', takenOn: null, usd: '10005', comment: null },
      {
        month: '2025-12',
        kind: 'legacy',
        takenOn: '2026-01-12',
        usd: '10008',
        comment: 'Отпуск, билеты',
      },
    ]);
    const [totals] = await sql<{ n: number; eur: string }[]>`
      select count(*)::int as n,
             max(t.amount::text) filter (where t.currency = 'EUR' and s.month = '2025-10-01') as eur
      from snapshot_totals t join snapshots s on s.id = t.snapshot_id
      where t.user_id = ${id}`;
    expect(totals).toEqual({ n: 9, eur: '9100.50' });
  });

  it('writes nothing in a dry run, a forced one included', async () => {
    const { id, email } = await person();
    const dry = run(email, first, '2026-01-12', '--dry-run');
    await dry.done;
    expect(dry.lines.join('\n')).toContain('Dry run: rolled back.');
    expect(await monthsOf(id)).toEqual([]);

    await run(email, first, '2026-01-12').done;
    const before = await monthsOf(id);
    // The forced dry run deletes and writes the months again inside the one
    // transaction, and the rollback takes both back.
    const forced = run(email, second, '2026-01-20', '--force', '--dry-run');
    await forced.done;
    expect(forced.lines).toContain('removed 3 legacy months');
    expect(await monthsOf(id)).toEqual(before);
  });

  it('stops on months already imported, and --force writes them again', async () => {
    const { id, email } = await person();
    await run(email, first, '2026-01-12').done;
    await expect(run(email, second, '2026-01-20').done).rejects.toThrow(/--force/);
    expect((await monthsOf(id)).map((m) => m.usd)).toEqual(['10000', '10005', '10008']);

    await run(email, second, '2026-01-20', '--force').done;
    expect((await monthsOf(id)).map((m) => [m.month, m.usd, m.takenOn])).toEqual([
      ['2025-10', '11110', null],
      ['2025-11', '11115', null],
      ['2025-12', '11118', '2026-01-20'],
    ]);
  });

  it('never replaces a month closed in the app, even with --force', async () => {
    const { id, email } = await person();
    await sql`
      insert into snapshots (user_id, month, kind, taken_on)
      values (${id}, '2025-12-01', 'closed', '2026-01-10')`;
    await expect(run(email, first, '2026-01-12', '--force').done).rejects.toThrow(
      /2025-12.*closed in the app/,
    );
    expect(await monthsOf(id)).toEqual([
      { month: '2025-12', kind: 'closed', takenOn: '2026-01-10', usd: null, comment: null },
    ]);
  });
});
