-- Phase 5: the month close (ADR 0019). A Snapshot is what a closed month
-- keeps for good: the balance of every active Account, every rate of the day
-- of the close and the month's Planned monthly outgo in USD. The server takes
-- it when the person closes the month; nothing is stored before that. A
-- legacy Snapshot comes from the spreadsheet and holds only the three totals
-- the sheet typed, so it is never re-derived in another currency.
--
-- One Snapshot per person and month. The closed month itself is `month`, its
-- first day; `taken_on` is the day of the close, which falls in a later month.
--
-- A child row reaches its Snapshot through (snapshot_id, user_id), not the id
-- alone: a foreign-key check ignores RLS, so with the id alone a person who
-- learnt another person's Snapshot id could hang rows of their own on it and
-- take the primary-key slot that person's retake needs. A frozen balance
-- reaches its Account the same way, through (account_id, user_id): with the
-- id alone, another person could pin someone's Account to a Snapshot of their
-- own and leave its owner unable to delete it.
alter table public.accounts add constraint accounts_id_user_id_key unique (id, user_id);

create type public.snapshot_kind as enum ('closed', 'legacy');

create table public.snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  kind public.snapshot_kind not null,
  -- Closed: always. Legacy: only the last imported row, the day the owner wrote it.
  taken_on date,
  -- Closed only; null when nothing was planned. Unconstrained numeric: the
  -- dollar figure keeps every digit the conversion gave, as the domain does.
  planned_outgo_usd numeric check (planned_outgo_usd >= 0),
  comment text check (char_length(comment) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint snapshots_closed_taken_on check (kind = 'legacy' or taken_on is not null),
  constraint snapshots_plan_closed_only check (kind = 'closed' or planned_outgo_usd is null),
  -- A month is closed once it is over; a day inside it would shift the window
  -- of Inflows of this close and of the next one.
  constraint snapshots_taken_after_month
    check (taken_on is null or taken_on >= (month + interval '1 month')::date),
  unique (user_id, month),
  -- The target of the child tables' (snapshot_id, user_id) keys.
  unique (id, user_id)
);

-- What each Account held at the close, in its own currency. Deleting an
-- Account a closed month holds is refused (`no action`, like the transfer and
-- inflow keys): the person archives it instead. The API checks first and
-- answers 409, so this key is the backstop, not the message.
create table public.snapshot_balances (
  snapshot_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  account_id uuid not null,
  amount numeric not null,
  currency text not null references public.currencies(code),
  created_at timestamptz not null default now(),
  primary key (snapshot_id, account_id),
  foreign key (snapshot_id, user_id) references public.snapshots(id, user_id) on delete cascade,
  foreign key (account_id, user_id) references public.accounts(id, user_id) on delete no action
);

-- Every rate visible on the day of the close, one per currency, all dated
-- `snapshots.taken_on`. Kept for every currency, not only the Accounts' ones,
-- so a currency added to the display switch later can still be derived.
create table public.snapshot_rates (
  snapshot_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  base text not null references public.currencies(code),
  value_in_usd numeric not null check (value_in_usd > 0),
  created_at timestamptz not null default now(),
  primary key (snapshot_id, base),
  foreign key (snapshot_id, user_id) references public.snapshots(id, user_id) on delete cascade
);

-- Legacy only: the totals the spreadsheet typed, in the three currencies it had.
create table public.snapshot_totals (
  snapshot_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  currency text not null check (currency in ('USD', 'EUR', 'RUB')),
  amount numeric not null,
  created_at timestamptz not null default now(),
  primary key (snapshot_id, currency),
  foreign key (snapshot_id, user_id) references public.snapshots(id, user_id) on delete cascade
);

-- `unique (user_id, month)` already serves "this person's Snapshots by month".
-- The delete guard asks whether any closed month holds an Account.
create index snapshot_balances_account_idx on public.snapshot_balances (account_id);
create trigger snapshots_updated_at before update on public.snapshots
  for each row execute procedure public.set_updated_at();

alter table public.snapshots enable row level security;
alter table public.snapshot_balances enable row level security;
alter table public.snapshot_rates enable row level security;
alter table public.snapshot_totals enable row level security;

create policy "snapshots: owner select" on public.snapshots for select to authenticated using (user_id = auth.uid());
create policy "snapshots: owner insert" on public.snapshots for insert to authenticated with check (user_id = auth.uid());
create policy "snapshots: owner update" on public.snapshots for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "snapshots: owner delete" on public.snapshots for delete to authenticated using (user_id = auth.uid());

create policy "snapshot_balances: owner select" on public.snapshot_balances for select to authenticated using (user_id = auth.uid());
create policy "snapshot_balances: owner insert" on public.snapshot_balances for insert to authenticated with check (user_id = auth.uid());
create policy "snapshot_balances: owner update" on public.snapshot_balances for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "snapshot_balances: owner delete" on public.snapshot_balances for delete to authenticated using (user_id = auth.uid());

create policy "snapshot_rates: owner select" on public.snapshot_rates for select to authenticated using (user_id = auth.uid());
create policy "snapshot_rates: owner insert" on public.snapshot_rates for insert to authenticated with check (user_id = auth.uid());
create policy "snapshot_rates: owner update" on public.snapshot_rates for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "snapshot_rates: owner delete" on public.snapshot_rates for delete to authenticated using (user_id = auth.uid());

create policy "snapshot_totals: owner select" on public.snapshot_totals for select to authenticated using (user_id = auth.uid());
create policy "snapshot_totals: owner insert" on public.snapshot_totals for insert to authenticated with check (user_id = auth.uid());
create policy "snapshot_totals: owner update" on public.snapshot_totals for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "snapshot_totals: owner delete" on public.snapshot_totals for delete to authenticated using (user_id = auth.uid());
