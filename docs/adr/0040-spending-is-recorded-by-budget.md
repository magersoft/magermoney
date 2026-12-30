# 0040 — Spending is recorded by Budget, on top of declared balances

Status: accepted · 2026-12-30 · TASK-217

Amends ADR 0002, ADR 0019 and ADR 0033. The screens, the words and the worked examples (A1…G3, the tests of the rules
below) are in `docs/design/budget-spending.md`.

## Context

A Budget is a limit nobody can compare with anything. The app knows what has gone from the Accounts (Outflows to date)
and has never asked what for: the owner did not want to keep a ledger (ADR 0002), and a figure per Budget made up at
the close was worth nothing (ADR 0019). The owner has now chosen to be asked right after a balance is written down
lower, when the answer is still known, and to have a quick Spend in «+».

The danger is counting money twice: a balance is typed after the purchase and holds it already.

This is a small first version. A draft that explained every cent of Outflows had nearly all its errors with money in
the parts that are left out here.

## Decision

**A Spend** is an amount in a currency, a day, an Account, a Budget or none, and a note. The server writes its amount
in the currency of the Account and in that of the Budget once, at the rate of the day, and again only when the person
changes the Spend. Balances stay declared: none is ever a sum of Spends.

**The decision is kept apart from what was done.** `way` says how the Spend meets the Account: `balance`, given in
answer to «What was it for?»; `counted`, a quick one the balance holds already; `debit`, a quick one to be taken off.
What was taken off stands in the Balance entries of the Spend, each with its own signed sum.

**One function brings the Account to its Spends.** A Spend should have taken its amount if it is a `debit`, and
nothing otherwise or once deleted. It has taken the sum of its entries. The difference is one new entry on top with
`origin = 'spend'`; earlier entries are never rewritten. Only Spends recorded after the last balance written by hand
are looked at: that balance knows better. Recording, editing and deleting a Spend call this function, and nothing else
does this work. So an Account is always its last balance by hand, plus what moved, less the present sums of the
`debit` Spends recorded since.

**The last balance written by hand** is found from the top of the journal: start with the current sum, take off what
each Inflow, Transfer and Spend moved, and stop at the first entry by hand that equals what is left. One that does not
was put into the past and never carried the Account; nor did one that lies under an older entry of a Spend. The moment
an entry was created cannot tell this: editing the note of an Inflow writes its entry anew.

**A balance by hand can be deleted until Spends change after it.** Once a Spend of the Account was recorded, edited or
deleted since, the server refuses (409): its amount can be corrected, the entry cannot go. A deleted Spend is known by
its entries: they have lost their `spend_id` and their sum is not zero. One that never moved the Account leaves no
trace and needs none.

**Whether a quick Spend is taken off** is decided by its day against the last balance written by hand:

| The day of the Spend                   | The Account                              |
| -------------------------------------- | ---------------------------------------- |
| after the last balance written by hand | goes down                                |
| before it                              | stays: the balance holds the purchase    |
| the same day                           | the person says which, nothing is chosen |

The client and the person decide, because only they know the day where they are. The server checks no days. It checks
the two entries the promised number was worked out from: the balance by hand the person was asked about, and the
current one. Either has changed: 409, and the person confirms the new number. A Spend that waited offline is checked
against the balance by hand only, and its number is called approximate.

**The question «What was it for?»** is about one Account: the balance just written by hand against the entry before
it. It is asked only if the balance became the current one and is lower, on an active Spending account, online; after
a round, one Account at a time. No more than the difference can be given out, and this is checked when it is given
out. From then on such a Spend lives by itself: any amount, never the Account. What is left is called «not from
Budgets», rent included, and is not stored.

**Two facts, never added up.** The Budgets tab shows Outflows to date, the figure of Home, and the sum recorded by
Budgets. The app does not claim that one is a part of the other, and shows no difference between them.

**The Budget period of a Spend goes by its day**, and on the day of the close by the moment it was recorded. What a
close has frozen does not change with a Spend and does not depend on one. A retake moves the border, and the words say
so. The limit is for one period and does not grow when the close is late; with no close in the app a Budget counts the
calendar month.

**Free (ADR 0033) goes by when the app learnt of a Spend**, not by its day. `known_at` is the moment its amount or way
was last written. Every Spend learnt of after the close, whole, is money whose reason is known, and is taken off what
an Account lacks before a planned charge is called gone, in both places that look for one (`chargesBetween` and
`unpaid`). No list of Spends, no Plan with fact; and a list counts only beside the balances it was asked for after, so
one that is older than the latest entry of an Account with Spends is no list until it has been read again. One whose last reading the server refused is none either; the copy on the device counts only without a connection. The pace
compares the plan of the day with Outflows less the known Spends of later days.

**Several Spends in one request** are ordinary Spends, with no group and no undo of it. Every check comes before the
first insert, because a returned error does not roll back.

**A Budget with Spends** can be deleted: the Spends stay without a Budget. The question names their number and sum,
and the server refuses (409) when either has changed since. Its currency cannot change while it has Spends. An Account
with Spends can only be archived, and the Account of a Spend cannot be changed.

**No connection.** Only the quick Spend works offline, in the `journal` queue of ADR 0008. A balance recorded offline
asks nothing.

**An installed older app** must neither fail nor lose its queue. In every answer, `moved.since` of a 409 included, the
entry of a Spend is `manual` / `balance` with additional fields an old schema drops. Until it updates, such an app
works out Free and the pace as before this ADR, may offer to edit an entry the server then refuses, and may take that
entry for a balance by hand. This is accepted.

## Where the figures are knowingly inexact

1. **Rent recorded as a quick Spend** (F3) stays ahead, and Free is smaller by it until the close: 320 instead of 960.
   The form says to update the balance instead. Taking Spends without a Budget for evidence would be wrong the
   dangerous way round for a large unplanned purchase.
2. **A Spend recorded before the close and corrected after it** (F7) counts as known whole. 640 corrected to 650 hides
   a rent of 640 that was really paid, and Free is smaller by 640 until the next close. Only what is safe goes wrong.
3. **Naming money can lower Free** (F1). 640 was taken for the rent until the person said that it was food: 960
   becomes 320, and 320 is the right one.

## Consequences

- Expand first: the table, the columns and the enum value, then the API, then the screens. An enum value cannot be
  used in the transaction that adds it, so it has a migration of its own.
- The order of a Spend and a balance on one Account is the order in which the server wrote them. Both take their
  moment under the lock of the Account, later than anything on it, never from the start of the transaction.
- A correction lies on top, so a Transfer or an Inflow under it can no longer be edited, as under any newer entry.

## Considered options

- **A Spend always lowers the Account**: wrong each time the balance is typed first, which is how this app is used.
  **Never lowers it**: Free stays behind.
- **Working out the same day from the hours.** The time of typing is not the time of the purchase.
- **Moving the Account back only while the entry of the Spend is the newest.** Two purchases a day make the first one
  impossible to correct, and Home then takes the correction for a paid rent.
- **Rewriting the newest entry instead of adding one.** A tidier history, but a second path to the same number, and it
  changes an entry another device may have seen.
- **Bringing the Account to its Spends when a balance is deleted.** `way` was decided before that balance: a day
  corrected under it took a purchase off twice or not at all, and an entry that came after the close passed for a paid
  rent.
- **Keeping the limit of a split for its later edits.** The balance behind it can be edited, and the limit would
  protect nothing: such a Spend never moves the Account.
- **Free by the Spends of the period.** A purchase of before the close recorded after it, or corrected after it, would
  pass for a paid rent and make Free too large (F5, F6).
- **A stored or computed «without a Budget»**, marks of planned charges, «this was a transfer», undo of a split and
  splitting offline. Not needed to answer how much is left.
