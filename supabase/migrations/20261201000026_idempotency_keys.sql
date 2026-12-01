-- The keys the app's creates were sent with (TASK-035, ADR 0007). A create
-- that carries an `Idempotency-Key` header claims its row here first, in the
-- same transaction as the write itself; a repeat with the same key gets the
-- stored answer back instead of writing a second row. Only successes are kept:
-- a refused create gives its key back (the row is deleted before commit).
--
-- Keys are scoped to their owner: the primary key is (user_id, key), so one
-- person's key never answers, or refuses, another person's request.
--
-- A key lives for 30 days. There is no cron for it (both Vercel Hobby slots run
-- rate fetches): before claiming a key the API deletes that user's keys created
-- before the day 30 days ago, through idempotency_keys_expiry_idx. What a user
-- keeps is the keys of their last 30 days of creates, plus whatever was left
-- when they stopped writing.
create table public.idempotency_keys (
  user_id uuid not null references public.profiles(id) on delete cascade,
  key uuid not null,
  -- sha256 of the method, the path and the canonical JSON body.
  fingerprint text not null,
  -- Null only inside the transaction that claimed the key; set before it commits.
  response_status smallint,
  response_body jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, key),
  constraint idempotency_keys_response_pair check ((response_status is null) = (response_body is null)),
  -- Only a success is ever stored; a refusal gives its key back.
  constraint idempotency_keys_status_ok check (response_status is null or response_status between 200 and 299)
);

create index idempotency_keys_expiry_idx on public.idempotency_keys (user_id, created_at);

-- Only the API writes and reads this table, through its own connection. No
-- policy is granted to `authenticated`: a person writing a row directly could
-- plant the answer a later request of theirs would be replayed.
-- The API's role bypasses RLS, as it does for every other table (none of its
-- queries runs as `authenticated`). The revoke makes the deny explicit instead
-- of leaving Supabase's default grants behind an empty policy list.
alter table public.idempotency_keys enable row level security;
revoke all on public.idempotency_keys from anon, authenticated;
