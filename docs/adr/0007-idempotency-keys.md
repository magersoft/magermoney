# 0007 — Every create carries an Idempotency-Key, and a repeat gets the first answer back

Status: accepted · 2026-12-01 · TASK-035

## Context

The web app retries a mutation up to three times when `fetch` rejects with a
`TypeError` (`apps/web/src/app/query.ts`), and three writes — a Balance entry, a
Transfer, an Inflow — are also parked in IndexedDB offline and replayed on the
next start. A response lost on a flaky connection is exactly such a `TypeError`:
the server has committed, the phone never hears back, and the retry writes a
second row. Phase 2 and 3 accepted this and deferred keys; on a phone in a lift
it happens.

## Decision

- **A separate table, `idempotency_keys`** — `(user_id, key)` primary key, the
  request's fingerprint, and the stored answer (status and JSON body). The API
  claims the key with `insert … on conflict do nothing` as the first statement
  of the same transaction (`deps.uow`) that does the write, and stores the
  answer before commit. A parallel repeat blocks on the key until the first
  commits and is then answered from it. Code: `apps/api/src/shared/idempotency/`.
- **The `Idempotency-Key` header** (IETF draft-ietf-httpapi-idempotency-key-header),
  a UUID. Optional: without it a create behaves as it always has.
- **A repeat gets the first answer**: the same status and body, marked
  `Idempotent-Replayed: true`. The same key with another method, path or body
  is `422 idempotency_key_reused`. A key held by an unfinished request is
  `409 idempotency_key_in_progress`, which Postgres never shows because the
  repeat waits instead. Only successes are stored: a use case refuses before its
  first write, so a refused create gives its key back and a repeat runs again.
- **Keys live 30 days.** The longest retry window is the offline queue, and a
  persisted cache older than a week (`PERSIST_MAX_AGE`) is not restored. There
  is no cron (both Vercel Hobby slots fetch rates): before claiming a key the
  API deletes the same person's keys created before the day 30 days ago.
- **Every create is covered**, not only the three parked offline: the automatic
  retry is shared by every mutation. Archive, currency connect and rate refresh
  set a state rather than add a row, and need no key.
- **The client makes one key per intent**: it lives in the mutation's
  variables, so every retry and the offline replay send the same one. It stays
  the same when the person submits again after a write that may have been saved:
  no answer, an answer that cannot be read or is not the API's own (a gateway's
  page, whatever its status), any 5xx, a `409` for a key still in progress, or
  being turned away at the door (401, 429). It is renewed once the
  server has taken or refused the write, or the write is parked.
- **A key reused with other values asks the person** (TASK-152). An answer was
  lost, they changed something and pressed again. The `422` names the record the
  key has made (`saved`: its id and where to find it, no amounts), and the client
  keeps the key, so no press writes a second record by itself. The form offers to
  open that record or to create one more, and only then takes a new key
  (`SavedBeforeError`, `SavedBefore.vue`).
- **An unsettled intent outlives its form** (TASK-152). A sheet closed after a
  lost answer and opened again is a new component, and the person types the same
  once more. So the intents whose outcome nobody knows are kept above the forms
  (`useIntent`), by owner, by kind of record and by what was typed. The same thing
  typed anew goes out under the same key and as the same request. If it turns out
  to be saved (`Idempotent-Replayed`, exposed to the page by CORS), the form asks,
  as above, instead of closing as if it had written something: the person may mean
  a second record with the same values, and must not be refused in silence.
  Anything else typed in a new opening is a new record under a new key.
- **A write put right from the unsaved list keeps its key** (TASK-152, ADR 0010).
  There the person says which record it is, so its key goes with the form from one
  opening to the next, and to Retry. The same values again are settled without a
  question; other ones are asked about.
- **The key is let go** when the outcome is known (saved, refused, parked), when the
  person answers the question («open» or «create one more», not «go back»), when the
  account signs out or another one takes the device, after the client's 29 days, and
  when the page is reloaded. The intents hold amounts, so they stay in memory: a
  restart of the app after a lost answer still makes a new key. The device lock
  does not touch them: the same person comes back to the same form.

## Considered options

- **A `client_key` column on each journal table.** No extra table and no expiry,
  but every use case must look the key up before validating — otherwise the
  repeat of a Transfer fails on funds the first one already moved — the answer
  is rebuilt from today's state, a repeat after a delete writes the row again,
  and each new create needs a migration.
- **Client-generated ids (the key is the new row's id).** Lets an offline edit
  name a row the server has not seen yet, but has every drawback of the column,
  plus collisions with other people's ids and a change to every create contract.
  It can still be added on top of this table later, if TASK-036 needs it.
- **`409` for any repeat.** Simpler, but the client would never learn the id of
  the row it created, and the optimistic cache could only be repaired by a refetch.

## Consequences

- Editing and deleting offline (TASK-036) can send the same header: a repeated
  `DELETE` gets its first `204` back instead of a `404`.
- A key outlives the row it created, so a late replay of a deleted row's create
  answers with the old body and writes nothing.
- The stored body holds amounts as the DTO carries them (decimal strings).
  The table is RLS-enabled with no policy and revoked from `anon` and
  `authenticated`; only the API, whose role bypasses RLS, reads or writes it.
