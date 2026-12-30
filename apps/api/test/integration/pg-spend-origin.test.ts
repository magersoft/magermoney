import { expect, it } from 'vitest';
import { sql } from './helpers.js';

it('extends the balance origin without changing the existing values or their order', async () => {
  const values = await sql`
    select unnest(enum_range(null::public.balance_entry_origin))::text as origin`;
  expect(values.map((row) => row.origin)).toEqual(['manual', 'transfer', 'inflow', 'spend']);
});
