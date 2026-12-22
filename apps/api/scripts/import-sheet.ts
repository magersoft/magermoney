/**
 * Imports the owner's spreadsheet from CSV files that never enter the
 * repository: the "Счета" sheet and the yearly rates block (phase 2), the
 * income sources, "Поступления" and expenses sheets (phase 3), and
 * "История накоплений" as legacy months (phase 5). Reads DATABASE_URL from
 * the environment; point it at local Supabase or, with `.env.prod.local`, at
 * production.
 *
 *   bun run import -- --user me@example.com --income-sources imports/income-sources.csv \
 *     --inflows imports/inflows.csv --expenses imports/expenses.csv --as-budget "Groceries" --dry-run
 *
 * The history needs the last month written down in the sheet and the day it
 * was: rows after that month (the live row, the forecast) are never read, and
 * the first month closed in the app counts its Inflows from the next day.
 *
 *   bun run import -- --user me@example.com --history imports/history.csv \
 *     --history-until 2026-11 --history-taken-on 2026-12-12 --dry-run
 */
import { createDb } from '../src/shared/db/client.js';
import { parseArgs, runImport } from './import/run.js';

let sql: ReturnType<typeof createDb> | undefined;
try {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (run `vercel env pull` or export it)');
  sql = createDb(url);
  await runImport(parseArgs(process.argv.slice(2)), sql);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
} finally {
  await sql?.end();
}
