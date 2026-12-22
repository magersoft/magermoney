-- Every foreign key between two tables a person owns now reaches its target
-- through (column, user_id) -> (id, user_id), the way snapshot_balances
-- already reaches accounts (20261222000027_snapshots.sql).
--
-- A foreign-key check ignores RLS. With the id alone, a person who learnt the
-- id of someone else's Account, Transfer, Inflow, Income source, Category,
-- Goal or Asset could write a row of their own that points at it straight
-- through PostgREST: the anon key ships in the bundle, and the insert and
-- update policies look only at the row's own user_id. The owner could then no
-- longer delete their record (a 500 from the key instead of the API's 409),
-- and any read that joins on the id alone would take the stranger's row in.
-- The API never takes that path; this closes it in the database itself.
--
-- Delete rules stay exactly as they were: no action on the transfer, inflow
-- and expense keys, cascade on the balance-entry and valuation keys, set null
-- on income_sources.default_account_id and accounts.goal_id. Each set null
-- names its column: a bare `set null` on a two-column key would null user_id
-- as well, which is not null, so deleting a Goal or an Account would fail.
-- Every key keeps its name, so nothing that reads a name has to change.
--
-- Existing rows. Adding a key checks every row already in the table. A row
-- that points at another person's record would stop the migration at that key,
-- naming only the first such row. The block below counts those rows for every
-- key before anything changes and stops with one message that names each key
-- and its count, so one look finds them all. No ids and no amounts go into the
-- message. The Supabase CLI applies a migration file in one implicit
-- transaction; nothing here opens its own transaction or runs concurrently,
-- so a stop at any statement leaves the schema exactly as it was.
--
-- Locks. Every table this touches, child and parent, is held exclusively
-- until the file commits, while the new unique indexes are built and the keys
-- re-check the rows. On a personal ledger that is a blink; a deadlock with a
-- live request would roll the whole file back, and the push can be re-run.
-- The lookups a key makes when its target row is deleted use the indexes the
-- single-column keys used. income_sources.default_account_id never had one;
-- its lookup goes through income_sources_user_idx, a handful of rows a person.
do $$
declare
  k record;
  n bigint;
  found text := '';
begin
  for k in
    select * from (values
      ('transfers', 'from_account_id', 'accounts'),
      ('transfers', 'to_account_id', 'accounts'),
      ('balance_entries', 'account_id', 'accounts'),
      ('balance_entries', 'transfer_id', 'transfers'),
      ('balance_entries', 'inflow_id', 'inflows'),
      ('income_sources', 'default_account_id', 'accounts'),
      ('inflows', 'income_source_id', 'income_sources'),
      ('inflows', 'account_id', 'accounts'),
      ('expenses', 'category_id', 'expense_categories'),
      ('accounts', 'goal_id', 'goals'),
      ('asset_valuations', 'asset_id', 'assets')
    ) as v(child, col, parent)
  loop
    execute format(
      'select count(*) from public.%I c join public.%I p on p.id = c.%I where p.user_id <> c.user_id',
      k.child, k.parent, k.col
    ) into n;
    if n > 0 then
      found := found || format(E'\n  %s.%s -> %s: %s row(s)', k.child, k.col, k.parent, n);
    end if;
  end loop;
  if found <> '' then
    raise exception 'owner-scoped foreign keys: rows point at another person''s record; nothing was changed%', found
      using hint = 'List them per key with: select c.id, c.user_id from public.<table> c join public.<target> p on p.id = c.<column> where p.user_id <> c.user_id';
  end if;
end $$;

-- The targets of the new keys. accounts has had its pair since the snapshots.
alter table public.transfers add constraint transfers_id_user_id_key unique (id, user_id);
alter table public.inflows add constraint inflows_id_user_id_key unique (id, user_id);
alter table public.income_sources add constraint income_sources_id_user_id_key unique (id, user_id);
alter table public.expense_categories add constraint expense_categories_id_user_id_key unique (id, user_id);
alter table public.goals add constraint goals_id_user_id_key unique (id, user_id);
alter table public.assets add constraint assets_id_user_id_key unique (id, user_id);

alter table public.transfers
  drop constraint transfers_from_account_id_fkey,
  add constraint transfers_from_account_id_fkey
    foreign key (from_account_id, user_id) references public.accounts(id, user_id) on delete no action,
  drop constraint transfers_to_account_id_fkey,
  add constraint transfers_to_account_id_fkey
    foreign key (to_account_id, user_id) references public.accounts(id, user_id) on delete no action;

alter table public.balance_entries
  drop constraint balance_entries_account_id_fkey,
  add constraint balance_entries_account_id_fkey
    foreign key (account_id, user_id) references public.accounts(id, user_id) on delete cascade,
  drop constraint balance_entries_transfer_id_fkey,
  add constraint balance_entries_transfer_id_fkey
    foreign key (transfer_id, user_id) references public.transfers(id, user_id) on delete cascade,
  drop constraint balance_entries_inflow_id_fkey,
  add constraint balance_entries_inflow_id_fkey
    foreign key (inflow_id, user_id) references public.inflows(id, user_id) on delete cascade;

alter table public.income_sources
  drop constraint income_sources_default_account_id_fkey,
  add constraint income_sources_default_account_id_fkey
    foreign key (default_account_id, user_id) references public.accounts(id, user_id)
    on delete set null (default_account_id);

alter table public.inflows
  drop constraint inflows_income_source_id_fkey,
  add constraint inflows_income_source_id_fkey
    foreign key (income_source_id, user_id) references public.income_sources(id, user_id) on delete no action,
  drop constraint inflows_account_id_fkey,
  add constraint inflows_account_id_fkey
    foreign key (account_id, user_id) references public.accounts(id, user_id) on delete no action;

alter table public.expenses
  drop constraint expenses_category_id_fkey,
  add constraint expenses_category_id_fkey
    foreign key (category_id, user_id) references public.expense_categories(id, user_id) on delete no action;

alter table public.accounts
  drop constraint accounts_goal_id_fkey,
  add constraint accounts_goal_id_fkey
    foreign key (goal_id, user_id) references public.goals(id, user_id)
    on delete set null (goal_id);

alter table public.asset_valuations
  drop constraint asset_valuations_asset_id_fkey,
  add constraint asset_valuations_asset_id_fkey
    foreign key (asset_id, user_id) references public.assets(id, user_id) on delete cascade;
