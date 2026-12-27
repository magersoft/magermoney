# 0021 — Updates wait for open tabs and a replay stays on the device until it settles

Status: accepted · 2026-12-27 · TASK-106

## Context

When a parked write resumes, TanStack clears `isPaused` before the API answers.
Its default dehydration filter then leaves the write out of the next save.
The prompt save (ADR 0013) removes the only copy from IndexedDB. A new service
worker used to activate immediately and reload the tab, cutting off a request
that might never have reached the API. The reload also cleared unfinished forms.

A second race concerns the optimistic snapshot. A tab can save a previous
release's write under its own buster (ADR 0016). On the next start the buster
matches, so the release check in ADR 0009 alone cannot protect the new cache
from a rollback to old answers.

## Decision

- The worker installs in the background. We use `registerType: 'prompt'` and
  never ask it to skip waiting. The browser activates it once all windows
  controlled by the previous worker close, including installed PWA windows.
  `clientsClaim` includes the first visit. The page also ignores the plugin's
  reload request if another client forces activation. This works on the first
  rollout because the **incoming** worker waits even when the open tab still
  runs the old registration code.
- `persistOptions` keeps paused mutations and also pending, unattended writes
  registered for replay. A write being sent stays in memory as running.
  `withOtherTabs` parks its stored copy so restart still applies the owner
  and expiry checks and can resume it without Web Locks. The same key,
  variables, queue and submission time travel with it. Settlement removes it
  from the queue. A refusal goes to the unsaved list (ADR 0010).
- When two caches merge, writes crossing a buster lose their snapshot, including
  when a tab with no owner adopts the stored cache. A Web Locks takeover also
  clears the snapshot in the transaction and in the copy returned to TanStack.
  This covers caches already mislabeled by older clients. Starting a tab and
  taking a turn now follow the same rule (ADR 0018).

## Considered options

- Reloading when the queue drains would still erase a form the person started
  meanwhile. An update button would require a decision in every open window.
- Keeping the write only until the request starts assumes delivery.
  Persisting every pending mutation would include screen-only actions with no
  replay handler (ADR 0012).

## Consequences

An open tab can delay an update indefinitely. Closing or manually reloading a
tab still discards unfinished input. If the person closes it during replay,
the next tab can send the request again. A create uses the original
Idempotency-Key (ADR 0007), and an expired create goes to the unsaved list
(ADR 0013). Without Web Locks the multi-tab limits of ADR 0016 still apply.
A refused takeover relies on refetch even within a release.

## Local verification

From `apps/web`, with the local API running and the usual local E2E Supabase
credentials exported, build two distinct releases. Use a fresh disposable
preview directory. The test copies `dist` into that directory during the POST.
The host for all three services must be `127.0.0.1`.

```sh
VERCEL_GIT_COMMIT_SHA=first bunx vite build --outDir .turbo/task-106/live
VERCEL_GIT_COMMIT_SHA=second bunx vite build
bunx vite preview --outDir .turbo/task-106/live --host 127.0.0.1 --port 5183 --strictPort
```

In another terminal, also from `apps/web`:

```sh
E2E_BASE_URL=http://127.0.0.1:5183 E2E_API_URL=http://127.0.0.1:3183 \
  E2E_PWA_UPDATE=1 bunx playwright test pwa-update --workers=1
```

The test holds a balance POST before it reaches the API, checks the waiting
worker, stored queue and open form, then checks the journal and the release
after reopening. `tab-turns.test.ts` separately cuts off the request and opens
the next release. `two-tabs.test.ts` covers recovery without Web Locks.
