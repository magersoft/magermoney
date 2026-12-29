-- Keep the old slot writable by already open clients (ADR 0035).
alter table public.goals add column target_rule jsonb;

create table public.goal_accounts (
  user_id uuid not null references public.profiles(id) on delete cascade,
  account_id uuid not null,
  goal_id uuid not null,
  legacy_only boolean not null default false,
  primary key (user_id, account_id, goal_id),
  foreign key (account_id, user_id) references public.accounts(id, user_id) on delete cascade,
  foreign key (goal_id, user_id) references public.goals(id, user_id) on delete cascade
);
create index goal_accounts_by_goal on public.goal_accounts (user_id, goal_id);
alter table public.goal_accounts enable row level security;
create policy "goal accounts: owner" on public.goal_accounts for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create function public.mirror_account_goal() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.goal_id is not distinct from new.goal_id then return new; end if;
    delete from public.goal_accounts where user_id = old.user_id
      and account_id = old.id and goal_id = old.goal_id and legacy_only;
  end if;
  if new.goal_id is not null then
    insert into public.goal_accounts (user_id, account_id, goal_id, legacy_only)
      values (new.user_id, new.id, new.goal_id, true)
      on conflict do nothing;
  end if;
  return new;
end;
$$;
create trigger mirror_account_goal after insert or update of goal_id on public.accounts
  for each row execute function public.mirror_account_goal();

insert into public.goal_accounts (user_id, account_id, goal_id, legacy_only)
  select user_id, id, goal_id, true from public.accounts where goal_id is not null;
