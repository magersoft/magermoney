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
  -- Let the original account foreign key reject an invalid legacy edit.
  if new.goal_id is not null and not exists (
    select 1 from public.goals where user_id=new.user_id and id=new.goal_id
  ) then return new; end if;
  if tg_op = 'INSERT' or old.goal_id is distinct from new.goal_id then
    if tg_op = 'UPDATE' then
      delete from public.goal_accounts where user_id = old.user_id
        and account_id = old.id and goal_id = old.goal_id and legacy_only;
    end if;
    if new.goal_id is not null then
      insert into public.goal_accounts (user_id, account_id, goal_id, legacy_only)
        values (new.user_id, new.id, new.goal_id, true)
        on conflict do nothing;
    end if;
  end if;
  -- A modern writer touches the slot after changing links or priority.
  -- The old client always sees the most important remaining goal.
  if tg_op = 'UPDATE' then
    select g.id into new.goal_id from public.goal_accounts l
      join public.goals g on g.id=l.goal_id and g.user_id=l.user_id
      where l.user_id=new.user_id and l.account_id=new.id and g.archived_at is null
      order by g.sort_order, g.id limit 1;
  end if;
  return new;
end;
$$;
create trigger mirror_account_goal after insert on public.accounts
  for each row execute function public.mirror_account_goal();
create trigger project_account_goal before update of goal_id on public.accounts
  for each row execute function public.mirror_account_goal();

insert into public.goal_accounts (user_id, account_id, goal_id, legacy_only)
  select user_id, id, goal_id, true from public.accounts where goal_id is not null;
