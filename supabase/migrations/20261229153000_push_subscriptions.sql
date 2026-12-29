-- TASK-198. No extension, schedule, or change to any existing table.
create table public.push_subscriptions (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique check (octet_length(endpoint) between 1 and 2048),
  p256dh text not null,
  auth text not null,
  revoke_hash text not null,
  preferences jsonb not null,
  revision uuid not null default gen_random_uuid(),
  last_day date,
  last_balances date,
  registered_at timestamptz not null default clock_timestamp(),
  attempt_day date,
  attempts smallint not null default 0 check (attempts between 0 and 3),
  last_attempt_at timestamptz,
  tested_at timestamptz
);
create index push_subscriptions_owner on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
create policy "push: owner" on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Only the API can register endpoints or move the delivery counters.
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;

-- One service timestamp, no account, endpoint or delivery details.
create table public.push_schedule (
  singleton boolean primary key default true check (singleton),
  completed_at timestamptz not null
);
alter table public.push_schedule enable row level security;
revoke all on public.push_schedule from public, anon, authenticated;
