import { expect, it } from 'vitest';
import { asUser, deps, newDbUser, sql } from './helpers.js';

it('legacy income is private even via SQL and read-only for the owner', async () => {
  const owner = await newDbUser();
  const other = await newDbUser();
  await sql`insert into legacy_income (user_id, month, usd, eur, rub, usd_rub, eur_usd)
    values (${owner}, '2020-03-01', 1.25, 1, 100, 80, 1.25)`;
  const read = (user: string) => asUser(user, (tx) => tx`select rub from legacy_income`);
  expect(await read(owner)).toEqual([{ rub: '100' }]);
  expect(await read(other)).toEqual([]);
  await expect(asUser(owner, (tx) => tx`delete from legacy_income`)).rejects.toMatchObject({
    code: '42501',
  });
  expect(await deps.repos.inflows.legacy(owner)).toEqual([
    { month: '2020-03-01', usd: '1.25', eur: '1', rub: '100', usdRub: '80', eurUsd: '1.25' },
  ]);
  expect(await deps.repos.inflows.legacy(other)).toEqual([]);
});
