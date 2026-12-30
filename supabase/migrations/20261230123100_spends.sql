set local lock_timeout = '2s';

-- id is already the primary key. Include the owner in spend references.
alter table public.budgets add constraint budgets_id_user_id_key unique (id, user_id);

create table public.spends (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  account_id uuid not null,
  way text not null check (way in ('balance', 'counted', 'debit')),
  amount numeric not null check (amount > 0 and amount < 'Infinity'),
  currency text not null references public.currencies(code),
  account_amount numeric not null check (account_amount > 0 and account_amount < 'Infinity'),
  budget_id uuid,
  budget_amount numeric check (budget_amount > 0 and budget_amount < 'Infinity'),
  spent_on date not null,
  note text,
  created_at timestamptz not null default now(),
  known_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint spends_budget_pair check ((budget_id is null) = (budget_amount is null)),
  constraint spends_account_id_fkey foreign key (account_id, user_id)
    references public.accounts(id, user_id) on delete no action,
  constraint spends_budget_id_fkey foreign key (budget_id, user_id)
    references public.budgets(id, user_id) on delete no action,
  unique (id, account_id, user_id)
);

create index spends_user_day_idx on public.spends (user_id, spent_on desc, created_at desc);
create index spends_user_known_idx on public.spends (user_id, known_at);
create index spends_budget_idx on public.spends (budget_id);
create index spends_account_created_idx on public.spends (account_id, created_at);

-- Preserve the exact time supplied after taking the account lock. The
-- transaction may have started before another writer finished.
create trigger spends_updated_at before update on public.spends
  for each row when (new.updated_at = old.updated_at)
  execute procedure public.set_updated_at();

alter table public.spends enable row level security;
create policy "spends: owner select" on public.spends for select to authenticated
  using (user_id = (select auth.uid()));
create policy "spends: owner insert" on public.spends for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "spends: owner update" on public.spends for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "spends: owner delete" on public.spends for delete to authenticated
  using (user_id = (select auth.uid()));

-- A correction can give money back. Deleting a spend keeps every signed
-- movement on its original account, including the amount to reconcile.
alter table public.balance_entries
  add column spend_id uuid,
  add column spent numeric,
  add constraint balance_entries_spend_origin check ((origin = 'spend') = (spent is not null)),
  add constraint balance_entries_spent_amount check (spent <> 0 and spent > '-Infinity' and spent < 'Infinity'),
  add constraint balance_entries_spend_link check (spend_id is null or origin = 'spend'),
  add constraint balance_entries_spend_id_fkey foreign key (spend_id, account_id, user_id)
    references public.spends(id, account_id, user_id) on delete set null (spend_id);

create index balance_entries_spend_idx on public.balance_entries (spend_id) where spend_id is not null;
