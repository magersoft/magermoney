-- The two transfers -> accounts keys were the last ones between user tables
-- still on `on delete restrict`; the phase 3 keys (inflows.income_source_id,
-- inflows.account_id, expenses.category_id) use `on delete no action`. This
-- brings transfers in line so every such key reads the same.
--
-- Nothing changes in behaviour. Neither key is deferrable, and Postgres runs a
-- non-deferrable `no action` check at the same moment as a `restrict` one: a
-- direct delete of an Account a Transfer names is refused either way (23503,
-- which the API never reaches — deleteAccount locks the account, counts its
-- transfers and answers 409 first). Deleting a profile works with both, because every user
-- table cascades from profiles directly, so all of the user's rows are gone
-- before any of these checks runs. What `no action` does not do is wait for a
-- cascade that reaches the transfer one level deeper (through another table):
-- only `deferrable initially deferred` would.
--
-- Postgres cannot change a key's delete action in place, so each key is dropped
-- and added again under the same name, in one statement. Re-adding validates
-- the existing rows, which already satisfy the key. transfers_from_idx and
-- transfers_to_idx already cover the lookups the check makes. The statement
-- holds an exclusive lock on transfers (and a share row lock on accounts) for
-- that scan, which on a personal ledger is a blink; `not valid` + `validate`
-- would only matter on a large, busy table.
alter table public.transfers
  drop constraint transfers_from_account_id_fkey,
  add constraint transfers_from_account_id_fkey
    foreign key (from_account_id) references public.accounts(id) on delete no action,
  drop constraint transfers_to_account_id_fkey,
  add constraint transfers_to_account_id_fkey
    foreign key (to_account_id) references public.accounts(id) on delete no action;
