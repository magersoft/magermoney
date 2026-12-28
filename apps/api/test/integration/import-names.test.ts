import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseArgs, runImport } from '../../scripts/import/run.js';
import { newUser, sql } from './helpers.js';

/** Synthetic sheets: one source, one receipt, one expense. */
const INCOME = [
  'Источник,USD,EUR,RUB,Налоги,Коммисии',
  'Acme Salary,"$4 123,45","€3 800,12","350 000,00 ₽",13%,5%',
].join('\n');
const INFLOWS = [
  'Дата,Откуда,USD/RUB,RUB,USD',
  '25.01.2025,ACME SALARY,"100,00 ₽","150 000,00 ₽","$1 500,00"',
].join('\n');
const EXPENSES = [
  'Позиция,USD,EUR,RUB',
  'Rent,"$1 377,05","€1 200,00","116 366,40 ₽"',
  'Итого,"$1 377,05","€1 200,00","116 366,40 ₽"',
].join('\n');
/** Synthetic: one account in a currency a new person does not have. */
const ACCOUNTS = [
  'Название банка,Страна,Сумма,Валюта,в USD,в EUR,Платежная система,Тип,Номер карты,Срок действия,BIN Type,Оплата,Снятие,Обслуживание,Лимиты,Именная,Привилегии,ApplePay,NFS,Переводы,СИМ,Паспорт,Подробности,Бонусы',
  'Purse GEL,🇬🇪 Грузия,"25,00",GEL,$9,€8,,Account,-,-,,,,,,,,,,,,,,',
].join('\n');

let files: { accounts: string; income: string; inflows: string; expenses: string };

beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'import-names-'));
  const put = async (name: string, text: string) => {
    const path = join(dir, name);
    await writeFile(path, text);
    return path;
  };
  files = {
    accounts: await put('accounts.csv', ACCOUNTS),
    income: await put('income.csv', INCOME),
    inflows: await put('inflows.csv', INFLOWS),
    expenses: await put('expenses.csv', EXPENSES),
  };
});

const people: string[] = [];
afterAll(async () => {
  await sql`delete from auth.users where id = any(${people})`;
});

async function user(): Promise<{ id: string; email: string }> {
  const id = await newUser('task042');
  people.push(id);
  const [row] = await sql<{ email: string }[]>`select email from auth.users where id = ${id}`;
  return { id, email: row!.email };
}

/** A source made in the app; with an inflow it survives a forced income import. */
async function source(userId: string, name: string, withInflow: boolean): Promise<void> {
  const [row] = await sql<{ id: string }[]>`
    insert into income_sources (user_id, name, gross_amount, currency, active_from)
    values (${userId}, ${name}, 1, 'RUB', '2025-01-01')
    returning id`;
  if (withInflow)
    await sql`
      insert into inflows (user_id, income_source_id, amount, currency, received_on)
      values (${userId}, ${row!.id}, 1, 'RUB', '2025-01-10')`;
}

const run = (email: string, ...flags: string[]) =>
  runImport(parseArgs(['--user', email, '--recorded-at', '2026-12-01T12:00:00Z', ...flags]), sql, {
    log: () => {},
  });

const sourcesOf = (userId: string) => sql<{ name: string; refreshed: boolean }[]>`
  select name, gross_amount = 350000 as refreshed from income_sources
  where user_id = ${userId} order by name collate "C"`;

describe('import: names already in the database', () => {
  it('refreshes a kept source the sheet spells in another case instead of adding a second', async () => {
    const { id, email } = await user();
    await source(id, 'ACME SALARY', true);
    await run(email, '--income-sources', files.income, '--force');
    expect(await sourcesOf(id)).toEqual([{ name: 'ACME SALARY', refreshed: true }]);
  });

  it('stops when two kept sources share the name, and changes nothing', async () => {
    const { id, email } = await user();
    await source(id, 'Acme Salary', true);
    await source(id, 'ACME SALARY', true);
    const error = await run(email, '--income-sources', files.income, '--force').then(
      () => null,
      (e: Error) => e,
    );
    expect(error?.message).toMatch(/differ only in case or spacing/);
    expect(error?.message).toContain('"Acme Salary"');
    expect(error?.message).toContain('"ACME SALARY"');
    expect(await sourcesOf(id)).toEqual([
      { name: 'ACME SALARY', refreshed: false },
      { name: 'Acme Salary', refreshed: false },
    ]);
  });

  it('files inflows under an existing source the sheet spells in another case', async () => {
    const { id, email } = await user();
    await source(id, 'Acme Salary', false);
    await run(email, '--inflows', files.inflows);
    const filed = await sql<{ name: string }[]>`
      select s.name from inflows i join income_sources s on s.id = i.income_source_id
      where i.user_id = ${id}`;
    expect(filed).toEqual([{ name: 'Acme Salary' }]);
    expect(await sourcesOf(id)).toHaveLength(1);
  });

  it('puts the currencies it brings on the list, so that what it wrote can be added to', async () => {
    const { id, email } = await user();
    const listed = async () =>
      (
        await sql<{ code: string }[]>`
          select code from user_currencies where user_id = ${id} order by code`
      ).map((r) => r.code);
    // The account is in lari and the source in roubles; neither is on the list.
    await sql`delete from user_currencies where user_id = ${id} and code = 'RUB'`;
    const flags = ['--accounts', files.accounts, '--income-sources', files.income];
    await run(email, ...flags, '--dry-run');
    expect(await listed()).toEqual(['EUR', 'USD']);
    await run(email, ...flags);
    expect(await listed()).toEqual(['EUR', 'GEL', 'RUB', 'USD']);
  });

  it('puts expenses into an existing category the import spells in another case', async () => {
    const { id, email } = await user();
    await sql`insert into expense_categories (user_id, name) values (${id}, 'ПРОЧЕЕ')`;
    await run(email, '--expenses', files.expenses);
    const filed = await sql<{ category: string; expense: string }[]>`
      select c.name as category, e.name as expense from expense_categories c
      left join expenses e on e.category_id = c.id
      where c.user_id = ${id}`;
    expect(filed).toEqual([{ category: 'ПРОЧЕЕ', expense: 'Rent' }]);
  });
});
