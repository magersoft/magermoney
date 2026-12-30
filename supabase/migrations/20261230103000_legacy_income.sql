-- Calendar months from the sheet, independent of month closes. A separate
-- import supplies the rounded totals and the two annual quotes behind them.
create table public.legacy_income (
  user_id uuid not null references public.profiles(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  usd numeric not null check (usd >= 0 and usd < 'Infinity'),
  eur numeric not null check (eur >= 0 and eur < 'Infinity'),
  rub numeric not null check (rub >= 0 and rub < 'Infinity'),
  usd_rub numeric not null check (usd_rub > 0 and usd_rub < 'Infinity'),
  eur_usd numeric not null check (eur_usd > 0 and eur_usd < 'Infinity'),
  primary key (user_id, month)
);

alter table public.legacy_income enable row level security;
revoke all on public.legacy_income from public, anon, authenticated;
grant select on public.legacy_income to authenticated;
create policy legacy_income_owner on public.legacy_income for select to authenticated
  using (user_id = (select auth.uid()));
