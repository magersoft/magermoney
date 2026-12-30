# 0033 — The plan is set against the days since the close, or shown as a plan only

Status: accepted · 2026-12-28 · TASK-180

Amended by ADR 0040 (2026-12-30): spending is recorded by Budget. What has gone is
still known from the balances only and Free is worked out as here, with two
corrections: a recorded Spend is no evidence that a charge has gone
(`chargesBetween`, `unpaid`), and the pace leaves out Spends of later days.

## Context

Home is to show how the month's plan is doing: how much has gone, what is still
to be charged and what is free. The app keeps no record of spending (ADR 0002,
ADR 0019), so «gone» can only be what the balances lack since they were last
known. The owner writes balances down rarely, and a number that looks like a
fact and is a guess is worse than none.

`MonthResult` already works Outflows out for a close, but two things in it do
not suit a figure read every day. It prices an Inflow at the rates of its own
day and the balances at today's, so a salary that lies untouched while its rate
falls reads as spending. And it leaves out archived Accounts, so money moved out
of one before it was put away reads as saved.

## Decision

Decided by the owner and the coordinator on 2026-12-28: the period runs from
close to close, the day of the balances stands under the figure, and without
fresh balances, or with a close missed, the screen shows the plan and says that
it is only that.

**The period** (`planPeriod`) is the month after a close: from the next day to
the same day of the next month. It is always one month long, because the plan
is for one. A close made earlier or later starts the next period then.

**What has gone** (`outflowsToDate`) is counted for each Account in its own
currency and converted once, at today's rates. A rate on the move is therefore
never spending. Not counted as gone:

- a Transfer between own Accounts. Only the fee within one currency is; what an
  exchange lost is not told apart from the rate, and is left out;
- what an Account opened since the close came with: it starts from its first
  balance, a debt too, and what went after that has gone;
- the price of an Asset bought in the period.

An Inflow with no Account is in the balances written on its day or later.

**On the day of the close the order decides, not the date** (`sideOfClose`). The
API gives the moment a record was made (`createdAt`, `firstBalance`) and the
moment of the close (`takenAt`); both were in the database already. For an Inflow
on no Account that is the moment the person typed it, though it may have waited for
a connection since (ADR 0008). What moves a
balance by itself, a Transfer or a credited Inflow, did so the moment it was
written down, so the two moments decide whatever day it is dated. Anything else
is as good as its date, and the moments decide for the day of the close alone.
An Asset is the exception: one dated the day of the close was bought before it,
whenever it was written down. People close the month and write a purchase down in
the evening, and by then its price is out of the balances of the close; taken for
a later one, that price would be Free once more. If it was bought after the close
after all, as much reads as gone and Free is too small.

The month's own result goes by the same rule, so no Inflow is in two months or
in none. An answer without the moments, from an older API or a saved cache,
leaves the plan without a fact (`no-order`) and offers nothing to press: the pay
is most likely written already, and a second record of it is worse than no
number.

**A charge is ahead until the balances show it gone.** One dated before the
oldest balance has gone. One dated between two balances, or on the very day of
one, is taken for gone only when no Account written down by that day could have
paid it and the balances written after it lack that much. A balance has a day and
a charge has no hour: a rent of today and a balance of this morning say nothing
of each other, and calling the rent gone would make it Free. Where this leaves a
doubt, the figure stands and the screen names the Accounts to update (`uneven`),
or says that a charge of today counts as ahead (`dueToday`): no balance written
today can settle that one. Where the answer to «is the plan exceeded» itself
hangs on it, there is no fact (`mixed-days`). In the pace such a charge is due on
its day all the same: that is what the plan says.

**A pay day is missed from the day after it.** Until then its money may still
come, and the figure is for today. But a balance written today may hold it
already: people look at the balance first and record the pay after. So on a pay
day with nothing recorded that could be the pay, and a balance of today, the fact
stands with a line under Free and a way to record the Inflow (`payToday`), and
nothing is called on plan.
On a pay day, until its pay is recorded and whatever day the balances are from
(`payDue`), what has gone may be too little by all of the pay. So nothing that
stands on it is said, neither «less than planned» nor «as planned» nor «on plan». «More than planned» stays, because pay that is not recorded
can only make it more.

**Pay that came before its pay day is noticed in the journal** (`earlyPay`).
Nothing is recorded by the app and no figure is changed: there is a line under
Free that the pay may be in already, and a way to record it on the day of that
balance. A rise from one balance of an Account to the next is taken for the pay
when all of this holds:

- nothing that could be the pay is recorded, and no balance of the pay day or
  later is there: those are asked about as `payToday` and `missing-inflow`;
- the later balance is written by hand, after the close, 1 to 5 days before the
  pay day (`PAYOUT_EARLY_DAYS`), on the Source's default Account, or on any
  active one while it has none. Of several written on one day the last one counts:
  the others are slips put right, or were true for an hour;
- Inflows on no Account and what other Accounts have lost since the earlier
  balance are taken off the rise, for they explain it. A loss may be a Transfer:
  recorded after the balance, it says where the rise came from; one recorded
  before it is in the balance already;
- the rest is at most 1.1 of the pay, at least half of it, and at least 0.9 of it
  less what the plan lets go between the two balances. Not until today: a charge
  after the balance cannot have made it lower;
- one rise is the pay of one Source, and every journal and rate it takes is there.

Home does not wait for the journals. While they are needed and are not there (on
the way, refused, or older than a balance written without a connection) it shows
Free and says nothing it might take back: it is as silent as on a pay day. The
place of «on plan» is kept, so on most days nothing moves
when they come; where the pay is noticed the card grows by the line and its button.

A line on an ordinary day is worse than none, so the rule errs towards silence.

**The plan of the period** (`planProgress`) may differ from the Planned monthly
outgo. A charge counts by its own day, if the Expense was active on it. A yearly
payment is planned in full in the period it is charged in and by its twelfth in
any other. Budgets, and Expenses with no day, count whole while active today, by
the one rule of the plan. An amount edited in the middle of the period applies
to all of it: the app keeps no earlier version, and the plan is what the person
says it is now.

**The figures are true for a day**, the one of the oldest balance among the
Spending accounts. The pace and the state are compared on that day and said with
it (`expectedOn`): «by 12 December», never «by today». A charge dated after it is
still ahead.

**Free is never more than there is.** It is the smaller of what the plan leaves
and what the Spending accounts have over the charges before the next pay day.
Money that has not come is not counted. A charge that cannot have gone through,
because less has gone than was due, stays ahead.

**Daily spending until payday (TASK-206).** Only the countdown shows a daily
amount. It uses the balances on Spending accounts before deductions and the
days on the dial. The vessel no longer divides Free by the days of a different
period. Free itself, the pace and the reasons for withholding them stay the same.

**A plan only**, with the reason, when:

| Reason                                                                                    | What puts it right                       |
| ----------------------------------------------------------------------------------------- | ---------------------------------------- |
| `no-close`: no month closed in the app; one from the sheet has no balances                | close the month                          |
| `late-close`: the period is over                                                          | close the month                          |
| `old-balances`: a Spending account is old by the app's one rule                           | update the balances                      |
| `mixed-days`: whether the plan is exceeded hangs on a charge the balances do not settle   | update them; for one of today, tomorrow  |
| `unplaced`: an Inflow or a purchase is dated between balances, and no Account is named    | update the balances it names             |
| `missing-inflow`: a pay day has passed, nothing is recorded, and the balances may hold it | record the Inflow, or check the one near |
| `more-money`: there is more than was recorded                                             | record the Inflow, or check the one near |
| `no-order`: it is not known what was recorded before the close and what after             | nothing: a newer answer                  |
| `archived-money`: an Account was archived with money on it                                | move it, or bring the Account back       |
| `asset-price`: something was bought for a price nobody wrote down                         | write the price                          |
| `no-rate`: a currency has no rate                                                         | add the rate                             |

Where a doubt does not need a reason of its own, it is settled against Free.

**No way to record one pay twice.** «Record the Inflow» is offered only where the
source has none that could be the pay. A smaller one, one in another currency or
one with another date is named, and the way leads to it. A new Inflow still on
its way, or refused and kept on the device, takes the offer away.

**The Inflow recorded from the card is not credited by itself.** The card asks for
one only when a balance may hold the money already. Credited to the source's usual
Account, the money would lie there twice, what has gone would not move, and the line
that asked would be gone with Free still too high. So the form leaves the Account
empty and says why under it (`held` of `InflowSheet`): the person whose balance was
written before the money came chooses the Account, and it is added. Left empty then,
Free is too low, up to «Over plan», until the balance is written down.

## Consequences

- Outflows to date may differ from the month's Outflows once it is closed, by
  the move of the rates since each Inflow and by the price of the Assets bought.
- What the records cannot show stays wrong, always by a named amount:
  - a Transfer nobody recorded reads as spending until the other balance is
    written down;
  - a charge paid before its day is counted twice until that day comes;
  - an Inflow with no pay day that nobody recorded hides as much spending,
    unless it is more than all of it;
  - an Inflow with no Account recorded after the close, for money that was in the
    balance of the close already, is counted by its order: as much reads as gone;
  - an Inflow put on an Account, or corrected, after the close keeps the moment it
    was first made;
  - pay that came before its pay day, was not recorded and was not noticed hides
    as much spending until that pay day. It is not noticed when the balance is
    written too rarely for the rise to stand out from the spending, when other
    money came with it, or when a journal or a rate is missing;
  - other money of about the size of the pay in the five days before it is taken
    for the pay: a gift nobody recorded, a corrected typo, a Transfer with only
    one of the two balances updated. The line says «may be», and the person who
    knows better records nothing;
  - pay that came on the day another balance was written, lower by about as much, is
    not seen: only the last balance of a day counts;
  - of two Sources with about the same pay the one due first is offered, whichever
    has come: the person can change it in the sheet;
  - an Account opened with too small a first balance, or with zero, and corrected
    upwards later hides as much spending as the correction adds;
  - a card added without a balance, whose debt is first written down after the
    purchases, is taken to have come with all of that debt;
  - a bonus almost as large as the pay, near its day, is taken for the pay, and
    then nobody is asked for the real one.
- An Inflow recorded offline needs nothing of its own. With an Account, the server
  moves the balance when it is sent, so the moment it was sent is the right one.
  Without an Account, the delay can only move it from before the close to after
  it, and then more reads as gone and Free is smaller. That takes a second device
  or a race of seconds: the queue goes out as the connection returns, and a month
  cannot be closed without one.
- A balance up to 29 days old still gives a fact. It is a true one for its day,
  so the day has to stand beside the figure.
- The caller passes every Account with the archived ones, every Transfer since
  the close, and the Inflows from `PAY_LOOKBACK_DAYS` before it.

## Considered options

- **The calendar month**: the balances are known at a close and not on the 1st,
  so half of every figure would be an estimate.
- **`MonthResult` as it is**: see the context.
- **The share of the days gone as the pace**: a rent on the 1st would read as
  overspending for the rest of the month.
- **Showing the plan's remainder when the Accounts hold less**: it promises
  money that is not there.
