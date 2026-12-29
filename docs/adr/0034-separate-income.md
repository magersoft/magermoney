# 0034 — Separate income follows its source through history

Status: proposed · 2026-12-29 · TASK-189

## Context

An Inflow can record income of another person. Those receipts never reached the
Accounts. Counting them in the plan overstates income. Adding them to the
balances at the last close makes them look spent (ADR 0033).

## Decision

Store one flag on the Income source. It applies to every receipt, including
earlier ones. The form says that closed months are affected. Turning it off
restores the same receipts to the personal calculations.

A Snapshot freezes the balances, rates, plan of expenses and comment. A change
of source leaves all of them intact. Saved and Revaluation follow those frozen
balances. Received and Outflows are derived each time a month is read (ADR 0008).
Recompute those two with personal receipts only, using the original window and
the rates on the receipt days. The preview follows the same rule. Imported
totals stay as they were. A missing list of sources must hold a calculation
that uses receipts, while the history of Saved can still open on its own.

In Results show a separate reading by calendar year of receipt, even before
the first close. A source may have ended by now. Start with personal receipts,
then list each separate source paid that year and show the combined amount.
Use the same daily conversion as for a close. A missing rate leaves the affected
sum and the combined amount unknown. Neither the combined amount nor a separate
source's pay days enter any personal calculation.

The source cannot be primary or have a default Account. The server refuses to
mark a source separate while any receipt has a credit. It holds the Accounts
first (ADR 0031), then the source for update before checking for credits.
Writers of Inflows check the flag under the source's key-share lock. This
covers edits, including a change of source, and replay of queued writes.

## Alternatives considered

Dating the change would leave the earlier spending overstated. Copying the
flag onto each Inflow would require rewriting history and cached lists.
Removing earlier credits would change real balances and subsequent entries.

## Release and consequences

The only schema change is a non-null boolean defaulting to false. An old insert
can omit it. A patch that omits it preserves it. A cached source that predates
the flag is personal. No queued request needs a new field.

Release the migration alone and verify the column exists before deploying
the API and then the UI. If an old API saves a source without the requested
flag, the form opens that source and warns that its income counts in the plan.
Older clients still count all receipts. Refresh them before using separate
income. An old server cannot enforce the credit rule, so keep the new API
in place if rolling the UI back.
No snapshot, queued write or previous receipt is migrated.

## Goal targets

A separate source cannot supply a goal target (ADR 0035). The picker omits
it and the API refuses a new reference with `separate_income_source`.
If the source becomes separate later, the goal keeps its rule and explains
why the amount is unavailable. Its name, icon and deadline can still change.
