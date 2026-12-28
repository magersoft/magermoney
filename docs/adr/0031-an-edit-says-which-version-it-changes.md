# 0031 — An edit says which version it changes, and an older one is refused

Status: accepted · 2026-12-28 · TASK-172, TASK-175, TASK-176, TASK-182 · extends 0008 and 0030, leaves 0007 as it is

## Context

A change carried neither a key nor a version, so of two changes the one that landed
last stayed. A balance changed to 200 and then to 300 ended as 200 when the first
request was the slow one. ADR 0030 tells of it afterwards, and only in the tab that
sent both. It happens to every edit: to those of the queue and to those of the forms.

## Decision

**The version is the row's `xmin`**, read as text beside the other columns in the same
statement and handed to the client as an opaque string, `version`. Postgres gives a row
a new `xmin` with every update, of any column, from any code, without a trigger.

**The client says which version it saw**: `Record-Version: <version>`, or `none` for a
manual rate where there was none. The version is the one in front of the person when they
touched the field, not the newest in the cache.

**The API compares inside the transaction that writes** (`editOnce` in
`apps/api/src/shared/edits`). It takes a lock on the person and the record first
(`pg_advisory_xact_lock`), then reads the record, compares, and runs the use case in the
same unit of work. The lock is the first one taken, so it cannot form a cycle with the
row locks that follow. An edit without a version takes it too.

**The row locks have one order**: the Accounts by id, then the Currency, then the Goal. Whatever
changes more than one Account takes them first (`accounts.lock`, `accounts.lockAll`), also
where a single statement or a foreign key does the change: the order of the list, a Goal that goes
to the archive or is deleted. Postgres takes the rows of one statement in an order of its own, and
that was a deadlock and a `500` for a transfer made at that moment (TASK-176). Deleting an Account
takes it off its income Sources through the foreign key, so an edit of a Source holds the Accounts
before the Source as well.

**What a record points at is held before it is looked at.** A look alone finds a row that is gone
by the time of the write, and the foreign key answers `500`. The Account of a Source and the asset of
a valuation are held as if they were changed, for both are deleted over the amount they show. An
income Source (after the Accounts, before the Currency) and a Category (after the Currency) are only
kept from being deleted (`hold`, `for key share`), and edits of theirs go on. What is gone by then is
the ordinary refusal, a `404` or `default_account_not_found`. A deleted asset takes no valuation.

**The newest of the balances of one moment is the one written last.** Two transfers made at once carry
the same `recorded_at`, and `created_at` was the time their transactions began, not the order they
wrote in: a balance could lose one of them without a word (TASK-182). An entry now gets its
`created_at` while the Account is held, later than that of every entry of the same moment, also when
an edit gives it that moment. The balance, the frozen month, the version a deletion goes by and the
journal on the client all follow it.

**Four outcomes when the version is another one:**

- The record already reads as the edit asks: `200` with the record as it is, and nothing
  is written. That is the repeat of an edit whose answer was lost (RFC 9110, 13.1.1,
  allows this for `If-Match`). A retake of a month runs again instead: it freezes the balances
  of its own moment, and those may have changed too.
- Otherwise `409 record_changed` with the record as it is in `current`. Nothing is written.
- The record is not there: `404 record_gone`, and the app says that it was deleted. An edit of a goal
  or an asset that was deleted by its stamp comes to the same on the client. A `404` of any other code
  is about something the record names, and says so as before.
- No version in the request: the edit is written as before. That is an old app, or a
  write stored on the device by one.

**The client answers a `409` by itself where nobody has to choose** (`sendEdit` in
`shared/api/edits.ts`, the rules in `edit-conflict.ts`, fetched with the first refusal). It
compares what the edit changes with `current`:

- a field that a later edit of the same person has set is dropped: the later one stands;
- a field a form sends as it was, because it goes with another one, is not a change;
- a change of what is still as the person saw it, or as an earlier edit of theirs left it, is
  sent again over the new version. Something else in the record was changed, and both stay;
- anything else is a conflict, and the person is asked.

**The app makes no record that nobody has entered.** Fields that are one answer are weighed
together, and where two edits touch one answer the app asks. The question shows every field of
it that parts, and what is sent afterwards is what was shown. There are two kinds:

- _A value and what it is typed for_: an amount with its currency and, for an expense, its
  period; a period with its day and month; a field of a card with the kind of the account. «Mine»
  is all of it as it stood in front of the person: 12 a month over 10 a year is written as 12 a
  month, and never as 12 a year.
- _Facts of their own_: what left and what arrived in a transfer; the amount, the account and the
  credited amount of an inflow; the list of currencies and the main one. The side the person left
  alone is not theirs. It stays as it is now, and the question says so in words. Within one
  currency a transfer is what was sent and the fee, and a new fee is taken off what is sent now.

What reached an account was typed for that account. If the inflow has gone to another one
since, the question names the account, and «mine» goes back to the sheet with the credited
amount empty: it is entered again, or not at all.

**The queue.** Edits made one after another without a connection are all made over the same
version. When the first is written, the next one goes out with the version its answer
brought, if it was made over the same one as the first. So the chain arrives whole and in
its order, and an edit from another device in between is still seen.

**One question, wherever it is asked** (`ChangedElsewhere.vue`): in a form, in a sheet and
on a card of what was not saved. It names each field with the value now and the person's
own, and offers three answers. «Save mine» writes theirs over the version shown there; if
the record has changed once more, it asks again. «Keep the current» lets go of the fields
in question and saves the rest of the edit, on a card as well as in a form. «Go back» returns to the form with everything
typed still in it. A switch or a button that writes at once has nothing typed to lose: it
says in a line that nothing was saved, and shows the record as it is. The file of the
question is fetched when it is needed, for the start has no room for it; where it does not
come, the same line is said and the next press asks for it again. The same goes for
`edit-conflict.ts`: without it nothing is sent, and nothing is written.

## A deletion says it too

A balance of 200 stood in an open sheet and became 777 on another device. «Delete» then took
the 777, and nobody had seen it go (TASK-175).

**The server** compares in the same way (`deleteOnce`, beside `editOnce`): the same lock, the same
header, the same `409 record_changed` with the record in `current`. A record that is not there is
the use case's `404`, and to the client that is a success: the first try got through, or another
device was earlier. Without a version the record is deleted as before.

An account and an asset show an amount that is a row of its own, the newest balance or valuation.
Their own `xmin` does not see it change, so they also carry `versionWithAmount`, both versions in
one string, and a deletion sends that one. An edit goes on sending `version`: a new balance is no
reason to refuse a new name. Goals and assets are deleted by an edit of `archivedAt`, so `editOnce`
takes either. The deletion of an account holds the account before it looks, so that no balance
slips in between.

The accounts a goal is kept on are a field of theirs, and no version of the goal sees one linked. So
the deletion of a goal says which accounts the question has named (`releases`), and the server, with
the accounts held, refuses it as a changed record if there is another one. An account that has been
taken off meanwhile is no reason to ask. Without `releases`, from an old app, it goes as before.

**The client** (`sendDeletion`) weighs a refusal by the fields as well, but by all that a person can
enter, not only by those they touched: a deletion takes the whole record. If everything reads as
they saw it, or as an earlier edit of theirs left it, the deletion goes again over the new version
without a word. Otherwise nothing is deleted, and they are asked again.

**One question** (`DeleteQuestion.vue`, `useDeleteQuestion`) names what goes: the amount, the account,
the date. It is about the record in front of the person, and that is the one sent, not a newer one
that has reached the list meanwhile. After a refusal the same question opens over the record as it is
now, with what it was beside whatever has changed, and the next press goes over that version.
A transfer and an inflow had no question before and have it now: their deletion moves balances and
cannot be undone. What the question looks like is a file of its own, fetched beside the button that
asks; if it does not come, the app says that nothing was deleted. A manual rate still goes with one press, and is asked about only when it was changed.

**The queue** keeps the version with the deletion. One refused after the connection is back stays on
the list of what was not saved, with the same two values and the answers «Delete» and «Keep it».

## Why `xmin`

Measured on Postgres 17: 6000 edits of one row over four connections.

|                                                           | repeated values |
| --------------------------------------------------------- | --------------- |
| `updated_at`, to the millisecond (what a JS `Date` holds) | 4452            |
| `updated_at`, to the microsecond                          | 182             |
| `xmin`                                                    | 0               |

`updated_at` is the time the transaction began. Two that overlap can begin in the same
microsecond, and the one written later may carry the earlier time (1762 of the 6000). So it
cannot tell two edits apart, and it is missing in three tables.

A counter column with a trigger is as exact as `xmin`. It needs a migration of thirteen
tables, or two kinds of version until then.

What speaks against `xmin`, and why it is accepted:

- Transaction ids are 32 bits and wrap around. For a false match a client would have to
  hold a version for four billion transactions and meet exactly that one.
- A dump and restore gives every row a new `xmin`. Whoever holds an older version is
  refused once, and the client settles it by the fields, mostly without a question.
- It is a property of the Postgres heap. Another storage engine would need a column. The
  client would not notice: the version is a string to it.

It stays the same through `select … for update`, `vacuum (full, freeze)` and
`alter table … add column`, all three checked.

## Considered options

- **A column in the three tables that lack `updated_at`.** Agreed to by the owner. Not
  needed with `xmin`, and `updated_at` would not have been exact.
- **An `Idempotency-Key` on every edit**, so that the server knows a repeat by its key. The
  owner turned it down for edits (ADR 0008). A repeat is recognised by what the record
  reads now, and the stored answers would keep more amounts for 30 days.
- **`If-Match` and `412`.** The same meaning. A header of our own cannot be interpreted by
  anything on the way, and a rate that is not there needs a value of its own.
- **Comparing the fields instead of a version.** The server would have to be sent every old
  value, and could not tell a late edit from a new one once a value is back to what it was:
  600 is stuck on its way, the person goes back to 500, and 600 comes. An update writes a new
  `xmin` even when it changes no value, so the version sees it.

## Order of release and the way back

There is no migration, so the database has no part in it.

1. **API.** The app in use sends no version and is served as before. It drops `version`
   from the answers, for its schemas keep only known fields.
2. **Web.** From then on edits are protected.

A new web with an old API works as before this decision: no answer has a `version`, so no
edit sends one, and an old API would not read it. Either part can be rolled back alone, in
any order. An edit stored by the new web and sent by the old one goes out without a version.

## Consequences

- An edit is protected once the app has read the record from the new API. The cache of the
  release before has no versions, and an edit over it goes out as it used to.
- An edit made by an old app is written over a newer one, as before.
- A deletion by an old app, or one that it left waiting on the device, carries no version and is
  carried out as before.
- `versionWithAmount` knows the newest balance only. An entry dated back that another device adds
  while the question is open does not change it, and goes with the account without another question.
  The question has named the balance correctly and says that the history goes too.
- The deletions of a category and of a currency send none: neither has an amount of its own, and the
  server refuses both while anything uses them.
- A deletion is asked about after any change a person can make, also of a name or a colour. The
  question says which one it was. To choose what is worth asking about would be a guess about
  something that cannot be undone.
- `PATCH /accounts/order` and `PATCH /expense-categories/{id}` send none either: an order
  is written whole, and the app has no form for a category.
- Two edits that go through other routes and touch the same row at the same moment, a goal
  that takes an account and a rename of that account, are not held by the lock. They set
  different columns, so neither loses.
- An edit made without a connection over a record that is itself still waiting to be sent has
  no version to go out over. Both are the person's own and go in their order.
- The client settles a refusal by the fields. A value that somebody else has changed and put
  back counts as untouched, and the edit goes through: the person saw that very value.
- A note is an answer of its own. «Checked, 100 is right» lies down without a question on a
  balance that has become 300 since, and reads as if it were about 300. The app cannot tell a
  note about the amount from any other, and to ask about every note would teach people to press
  without reading. The same goes for the date of a balance or of a transfer and its amount: both
  corrections stay, as the two ends of a period do.
- What the person saw of a manual rate is the rate as it was when the sheet opened. The list goes
  on under the sheet, and a newer rate in it is asked about.
- The person's own edits are put in order by the clock of the device, and each is later than any
  before it: also than one that waited on the device through a restart, if the clock was put back.
  The queue goes by the same order (`write-order.ts`), so a write never overtakes an older one that
  has been waiting. Another tab, open while the clock is put back, does not know of it: its write
  may go first, and the older edit is then refused and asked about.
- What the person's own edits have made of a record is remembered by the tab. After a reload,
  or from another window, an edit of theirs may be asked about as if somebody else had made
  the newer one. Nothing is lost by it.
- What ADR 0030 tells of an older edit that may lie over a newer one is said only where the
  edit had no version.
