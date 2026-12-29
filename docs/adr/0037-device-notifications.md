# 0037 — One Web Push reminder per local day

Status: accepted design · 2026-12-29 · TASK-198. Production scheduling requires separate approval.

## Context

People may skip several days between visits. A reminder is useful when there is
something they can do now. There is no inbox or unread count. Home keeps its
currency control (TASK-012). Settings opens a separate device page.

## Decision

The API sends Web Push directly with VAPID and aes128gcm. The browser chooses
its service. We accept HTTPS endpoints at Apple Push, FCM and Mozilla Push,
validate again before sending and forbid redirects. The server never logs a
request body, a provider exception or its response. A scheduled run returns
only counts. Expected subscription failures stay in the settings page.

[WebKit on iOS 16.4](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)
requires the [Home Screen app](https://support.apple.com/ru-ru/guide/iphone/iph42ab2f3a7/ios) and a gesture. A press requests permission before
any network wait. [MDN on subscribe](https://developer.mozilla.org/en-US/docs/Web/API/PushManager/subscribe)
distinguishes the VAPID public key from the subscription encryption key.
[Apple](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)
can revoke permission for invisible pushes. Every worker push event calls showNotification
in waitUntil, even for an unreadable envelope. The same envelope carries
[Declarative Web Push](https://webkit.org/blog/16535/meet-declarative-web-push/)
(web_push 8030, title, body and absolute navigate URL) for a browser fallback
from iOS 18.4. The worker opens only its own origin. Opening a route uses the
usual sign-in and PIN gates. When the worker handles a tap, it
[focuses](https://developer.mozilla.org/en-US/docs/Web/API/WindowClient/focus)
an existing app window and sends the path to its router. The guard protects
unfinished forms, and an open sheet keeps focus. Otherwise the worker opens
a window. A declarative tap handled by the OS can skip this worker path.
Updates keep the registration, the Workbox shell
and the waiting policy of ADR 0021. No credential lives in the worker.

- Names and money start off. With details on, show the first item of each kind.
  One tap has one destination. Today's payday opens the Inflow sheet first,
  then tomorrow's Expense (the list for several), then the old balances round.
  Home and the API use nextPayday and upcomingEvents. The source carries
  paidThrough from TASK-193. A cutoff changes the schedule (ADR 0036).
  Only a receipt records money. Match the source's receipts against
  owedPayouts as in payAhead, using the current plan period and its lookback.
  Without a current close, ask about today alone with the same lookback.
  Notify only for remaining parts due today. Both paths
  use oldBalanceList and OLD_AFTER on manual declarations in the local calendar.
- Each installation has its own row with owner RLS. Authenticated SQL clients
  may read and remove their own rows. Only the API registers or edits one,
  matching JWT owner, device and a random cancellation token stored hashed.
  Registrations lock the owner's profile and keep the ten newest devices.
  The next visit on an evicted device clears its local subscription.
  Keep a local marker for that owner until reactivation, sign-out or account
  change so Settings can explain the loss even after a background check.
  A revision compares preference and endpoint changes independently of job
  counters. A late save cannot recreate a deleted revision. A stale 404 or 410
  cannot remove a new revision. The device can cancel just that subscription
  after losing its session. Sign-out and a different owner unsubscribe locally
  and close delivered notifications. Sign-out can finish before the server
  confirms cancellation. An offline cancellation is retried when
  online or on launch. Revocation cannot recall a message already in transit.
- [pushsubscriptionchange](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/pushsubscriptionchange_event)
  signals open windows. On launch, return and reconnect, compare the live
  subscription fingerprint, zone and language even where that event is missing.
  A browser key change updates the existing row. A lost subscription or changed
  VAPID key requires a new press. Keep a stable VAPID pair across deploys.
- Every 15 minutes, compare the current instant with the stored IANA zone and
  chosen hour (default 10). After a missed tick or nonexistent DST hour, take
  the next tick within three local clock hours, ending at midnight at the latest.
  For 10:00, the last scheduled check is 12:45. A repeated hour still has
  the same date. Skip quiet
  days and never backfill yesterday. Reserve the day and, when included, the
  seven-day balance interval atomically before delivery. An explicit 429 or
  5xx releases both reservations. Allow at most three attempts per device
  and day, at least ten minutes apart to suppress immediate replays.
  A timeout can cost
  one reminder because the service may already have accepted it. The TTL is
  900 seconds. A successful cancellation keeps just the two dates locally to
  limit reactivation. Clearing site storage loses this history. A manual test
  is separate, limited to once per 30 seconds. Four devices run at a time,
  with a six-second transport timeout each. Interleave owners to avoid
  making everybody else wait for one person's ten devices.
- A completed scan records one database timestamp in push_schedule, also
  on quiet days. Count device failures separately, even if every delivery fails.
  An interrupted scan or failed subscription query leaves the timestamp unchanged.
  Settings reports scheduled reminders as paused if the secret is missing
  or no such scan completed within 45 minutes (three intervals). This says
  nothing about receipt on any individual phone. Tests remain available.
  Failed deliveries report only PROVIDER_FAILED and the static job route
  through the existing error reporter (ADR 0032).

## Free scheduling options

- [Vercel Cron on Hobby](https://vercel.com/docs/cron-jobs/usage-and-pricing)
  allows 100 jobs with one run a day per job, within the scheduled UTC hour.
  [Failed invocations are not retried](https://vercel.com/docs/cron-jobs/manage-cron-jobs).
  A single daily job cannot cover local hours. The old two-job comment in
  vercel.ts predates the current limits.
- [GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
  runs at five-minute intervals or longer on the default branch. Queued runs
  can slip or be dropped, and the public repository schedule stops after
  60 days without activity.
- [Supabase Cron](https://supabase.com/docs/guides/cron) supports second-level
  intervals and recommends up to eight concurrent jobs of at most ten minutes.
  One SQL job queues 96 short requests per day, including quarter-hour zones.
  This uses existing DB and function quotas. A [paused free project](https://supabase.com/pricing)
  (possible after a week of inactivity) or an outage can miss runs. Delivery
  at an exact minute is never guaranteed. The documentation does not say
  whether cron alone keeps a free project active. No paid plan is required.

## Release in two independent stages

1. Apply TASK-193 (`20261229133800_paid_through.sql`) **first**.
   After review and approval for both new tables, apply
   `supabase/migrations/20261229153000_push_subscriptions.sql` once. The older
   draft of this migration was never deployed. The two tables are
   push_subscriptions and push_schedule (a single service timestamp,
   no client privileges). Existing tables are untouched. Keep both tables
   on rollback. Deploy the API before the web. Generate one VAPID pair privately
   with web-push generateVAPIDKeys. Set API-only `VAPID_PUBLIC_KEY`,
   `VAPID_PRIVATE_KEY`, `PUSH_ORIGIN` (canonical HTTPS app origin without
   a trailing slash, also in existing CORS_ORIGINS) and `VAPID_SUBJECT`
   (the same HTTPS app origin, no personal information). Invalid keys or
   origin disable push only. A short or missing job secret disables scheduling.
   No new web variable. Check enable, test and disable. Scheduled sends are
   disabled without the next stage.
2. **Only after separate approval**, set a distinct random `PUSH_CRON_SECRET`
   (at least 32 random bytes, hex encoded) in the API and redeploy. Keep the
   rates CRON_SECRET separate. Enable pg_cron and pg_net in the database
   integrations. Verify existing Vault and extensions.hmac (pgcrypto) first.
   In the Dashboard, open [Vault](https://supabase.com/docs/guides/database/vault) and
   create `mm_push_url` with the exact HTTPS API URL ending in /jobs/push
   and `mm_push_secret` with that same scheduler secret. Never put the secret
   in SQL history. Run this once as the database operator.

```sql
select cron.schedule('magermoney-push', '*/15 * * * *', $job$
  delete from cron.job_run_details
    where jobid = (select jobid from cron.job where jobname = 'magermoney-push'
                   and username = current_user)
      and end_time < now() - interval '7 days';

  with settings as (
    select floor(extract(epoch from now()))::bigint::text as stamp,
      (select decrypted_secret from vault.decrypted_secrets where name = 'mm_push_url') as target,
      (select decrypted_secret from vault.decrypted_secrets where name = 'mm_push_secret') as secret
  )
  select net.http_post(
    url := target,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || stamp || '.' ||
        encode(extensions.hmac('POST /jobs/push ' || stamp, secret, 'sha256'), 'hex')),
    timeout_milliseconds := 30000
  )
  from settings where target is not null and secret is not null;
$job$);
```

The job runs with the creator's SQL privileges. It reads Vault, deletes its own
expired job history and queues an outbound POST. No new grants to the app or
new SECURITY DEFINER function. Enabling pg_net enables outbound HTTP from SQL.
Check extension privileges and exposed schemas before activation. In the local
image anon and authenticated could read and delete queue entries, including
headers, and call net.http_post via SQL. Leave net, cron and vault
outside the Data API. Verify anon and authenticated cannot read Vault. Only
a five-minute HMAC of the fixed method, path and timestamp enters the queue.
A replay during that interval still competes for the same daily claim.

[pg_net](https://supabase.com/docs/guides/database/extensions/pg_net) starts after
commit. Success in cron means queued. Inspect net._http_response by request id
for HTTP status, timeout and aggregate counts. A missing secret queues nothing.
A failed API call or 30 s timeout leaves unclaimed devices for the next tick
within the same three-hour window.
Responses expire after six hours by default. [Cron history](https://supabase.com/docs/guides/cron/quickstart)
has no automatic expiry, so the job trims only its own completed rows to seven
days. To pause the job while keeping it, run
`select cron.alter_job(jobid, active := false) from cron.job where jobname = 'magermoney-push' and username = current_user;`
and use true to resume. To stop in one command use `select cron.unschedule('magermoney-push');`.
Already queued requests and remaining history survive. Record the job id before
removal for later manual cleanup. Remove the two Vault entries and unset
PUSH_CRON_SECRET on permanent shutdown. Leave shared extensions in place.
[Disabling pg_cron](https://supabase.com/docs/guides/cron/install) deletes every job.

## Local verification

Run against a private local migrated database only. Build the API with
`bun run build:vercel` in apps/api. Build apps/web with VITE_API_URL and
VITE_SUPABASE_URL both set to `http://127.0.0.1:39198` and an inert public
VITE_SUPABASE_ANON_KEY. From the root run `node scripts/check-push.mjs` with
DATABASE_URL, Linux Playwright browsers and free loopback ports 38198 and 39198. PUSH_SCREENSHOTS may point to a private existing directory. The script
generates disposable identities and keys, substitutes the push service,
decrypts actual HTTP payload bytes and hands the plaintext to Chromium via
CDP. A real iPhone is still needed for installation, system permission and
Focus, APNs delivery with the app closed, previews, tap and OS key renewal.
