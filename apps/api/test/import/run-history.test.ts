import { describe, expect, it } from 'vitest';
import type { MappedLegacyMonth } from '../../scripts/import/history-mapper.js';
import {
  activeKinds,
  EMPTY_PHASE3,
  parseArgs,
  planHistory,
  renderDryRun,
  renderTotals,
  writeHistory,
} from '../../scripts/import/run.js';
import { MemorySnapshotRepository } from '../../src/modules/snapshots/infrastructure/memory-snapshot-repository.js';

const ME = 'me-id';
const OTHER = 'other-id';
const HISTORY = [
  '--history',
  'h.csv',
  '--history-until',
  '2025-12',
  '--history-taken-on',
  '2026-01-12',
];
/** A fixed today, so no test reads the wall clock. */
const TODAY = '2026-12-22';
const args = (...flags: string[]) => parseArgs(['--user', 'a@b.c', ...flags], TODAY);

describe('parseArgs, history flags', () => {
  it('reads the file, the last month and the day it was written down', () => {
    expect(args(...HISTORY)).toMatchObject({
      history: 'h.csv',
      historyUntil: '2025-12',
      historyTakenOn: '2026-01-12',
    });
    expect([...activeKinds(args(...HISTORY))]).toEqual(['history']);
    expect([...activeKinds(args(...HISTORY, '--only', 'history'))]).toEqual(['history']);
  });

  it('refuses --history without --history-until or --history-taken-on', () => {
    expect(() => args('--history', 'h.csv', '--history-taken-on', '2026-01-12')).toThrow(
      /--history-until/,
    );
    expect(() => args('--history', 'h.csv', '--history-until', '2025-12')).toThrow(
      /--history-taken-on/,
    );
  });

  it('refuses the two dates without --history', () => {
    expect(() => args('--history-until', '2025-12', '--history-taken-on', '2026-01-12')).toThrow(
      /--history /,
    );
  });

  it('refuses a month or a day that does not exist', () => {
    const with_ = (until: string, takenOn: string) => () =>
      args('--history', 'h.csv', '--history-until', until, '--history-taken-on', takenOn);
    expect(with_('2025-13', '2026-01-12')).toThrow(/--history-until/);
    expect(with_('2025-1', '2026-01-12')).toThrow(/--history-until/);
    expect(with_('2025-12', '2026-02-30')).toThrow(/--history-taken-on/);
    expect(with_('2025-12', '2026-1-12')).toThrow(/--history-taken-on/);
    expect(with_('2025-12', '12.01.2026')).toThrow(/--history-taken-on/);
  });

  it('refuses a day inside or before the last month: it must fall after the month it closes', () => {
    const with_ = (takenOn: string) => () =>
      args('--history', 'h.csv', '--history-until', '2025-12', '--history-taken-on', takenOn);
    expect(with_('2025-12-31')).toThrow(/--history-taken-on.*after/);
    expect(with_('2025-11-20')).toThrow(/--history-taken-on.*after/);
    expect(with_('2026-01-01')).not.toThrow();
  });

  it('refuses a day later than today: a year typed wrong would empty the first window', () => {
    const with_ = (takenOn: string) => () =>
      args('--history', 'h.csv', '--history-until', '2025-12', '--history-taken-on', takenOn);
    expect(with_('2026-12-23')).toThrow(/--history-taken-on.*later than today/);
    expect(with_('2027-01-12')).toThrow(/--history-taken-on.*later than today/);
    expect(with_(TODAY)).not.toThrow();
  });
});

const month = (key: string, usd = '1'): MappedLegacyMonth => ({
  month: key,
  totals: [
    { currency: 'USD', amount: usd },
    { currency: 'EUR', amount: '2' },
    { currency: 'RUB', amount: '3' },
  ],
  comment: null,
});

describe('planHistory', () => {
  it('gives the day it was written down to the last month only', () => {
    const plan = planHistory([month('2025-10'), month('2025-11'), month('2025-12')], '2026-01-12');
    expect(plan.map((p) => [p.month, p.takenOn])).toEqual([
      ['2025-10', null],
      ['2025-11', null],
      ['2025-12', '2026-01-12'],
    ]);
    expect(plan[0]).toMatchObject({ totals: month('2025-10').totals, comment: null });
  });
});

const quiet = () => {
  const lines: string[] = [];
  return { lines, io: { log: (s: string) => lines.push(s) } };
};

const closed = (repo: MemorySnapshotRepository, userId: string, key: string) =>
  repo.insertClosed(userId, {
    month: key,
    takenOn: '2026-02-12',
    plannedOutgoUsd: null,
    comment: null,
    balances: [],
    rates: [],
  });

const summary = async (repo: MemorySnapshotRepository, userId: string) =>
  (await repo.list(userId)).map(
    (s) => `${s.month} ${s.kind} ${s.totals.find((t) => t.currency === 'USD')?.amount ?? '-'}`,
  );

describe('writeHistory', () => {
  const plan = planHistory([month('2025-11', '10'), month('2025-12', '20')], '2026-01-12');

  it('writes one legacy Snapshot with its three totals per month', async () => {
    const repo = new MemorySnapshotRepository();
    await writeHistory(repo, ME, plan, false, quiet().io);
    const rows = await repo.list(ME);
    expect(rows.map((r) => [r.month, r.kind, r.takenOn])).toEqual([
      ['2025-11', 'legacy', null],
      ['2025-12', 'legacy', '2026-01-12'],
    ]);
    expect(rows[1]!.totals).toEqual([
      { currency: 'EUR', amount: '2' },
      { currency: 'RUB', amount: '3' },
      { currency: 'USD', amount: '20' },
    ]);
  });

  it('stops on a Snapshot already there for one of the months, and writes nothing', async () => {
    const repo = new MemorySnapshotRepository();
    await repo.insertLegacy(ME, planHistory([month('2025-12', '99')], '2026-01-05'));
    await expect(writeHistory(repo, ME, plan, false, quiet().io)).rejects.toThrow(
      /2025-12.*--force/,
    );
    expect(await summary(repo, ME)).toEqual(['2025-12 legacy 99']);
  });

  it('with --force replaces the legacy months, and only those of the person and of these months', async () => {
    const repo = new MemorySnapshotRepository();
    await repo.insertLegacy(
      ME,
      planHistory([month('2025-09', '7'), month('2025-12', '99')], '2026-01-05'),
    );
    await repo.insertLegacy(OTHER, planHistory([month('2025-12', '55')], '2026-01-05'));
    const { lines, io } = quiet();
    await writeHistory(repo, ME, plan, true, io);
    expect(await summary(repo, ME)).toEqual([
      '2025-09 legacy 7',
      '2025-11 legacy 10',
      '2025-12 legacy 20',
    ]);
    expect(await summary(repo, OTHER)).toEqual(['2025-12 legacy 55']);
    expect(lines).toContain('removed 1 legacy months');
  });

  it('never replaces a month closed in the app, not even with --force', async () => {
    const repo = new MemorySnapshotRepository();
    await repo.insertLegacy(ME, planHistory([month('2025-11', '99')], '2026-01-05'));
    await closed(repo, ME, '2025-12');
    for (const force of [false, true])
      await expect(writeHistory(repo, ME, plan, force, quiet().io)).rejects.toThrow(
        /2025-12.*closed in the app/,
      );
    expect(await summary(repo, ME)).toEqual(['2025-11 legacy 99', '2025-12 closed -']);
  });

  it('is not stopped by another person’s Snapshots', async () => {
    const repo = new MemorySnapshotRepository();
    await closed(repo, OTHER, '2025-12');
    await writeHistory(repo, ME, plan, false, quiet().io);
    expect(await summary(repo, ME)).toEqual(['2025-11 legacy 10', '2025-12 legacy 20']);
  });
});

describe('history in the reports', () => {
  const plan = planHistory(
    [{ ...month('2025-11', '10'), comment: 'Отпуск' }, month('2025-12', '20')],
    '2026-01-12',
  );

  it('counts the months in the totals line', () => {
    expect(renderTotals([], [], EMPTY_PHASE3, plan)).toBe(
      '0 accounts, 0 rates, 0 income sources, 0 inflows, 0 expenses, 0 budgets, 2 history months',
    );
  });

  it('lists each month in the dry run, with the day of the last and the length of a comment', () => {
    const text = renderDryRun(new Set(['history'] as const), [], [], EMPTY_PHASE3, plan);
    expect(text).toContain('# History');
    const [november, december] = text.split('\n').filter((l) => /^2025-1[12]/.test(l));
    expect(november).toMatch(/^2025-11 .*comment 6$/);
    expect(november).not.toContain('2026-01-12');
    expect(december).toMatch(/^2025-12 .*2026-01-12/);
    expect(text).not.toContain('Отпуск');
  });
});
