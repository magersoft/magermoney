# 0033 — The plan is set against the days since the close, or shown as a plan only

Status: accepted · 2026-12-28 · TASK-180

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
moment of the close (`takenAt`); both were in the database already. What moves a
balance by itself, a Transfer or a credited Inflow, did so the moment it was
written down, so the two moments decide whatever day it is dated. Anything else
is as good as its date, and the moments decide for the day of the close alone.
The month's own result goes by the same rule, so no Inflow is in two months or
in none. An answer without the moments, from an older API or a saved cache,
leaves the plan without a fact (`no-order`) and offers nothing to press: the pay
is most likely written already, and a second record of it is worse than no
number.

**Balances of different days.** A charge dated between two of them is taken for
gone as far as a balance written after it shows that much gone. Where the dates
leave it open, the figure stands and the screen names the Accounts to update
(`uneven`); where the answer to «is the plan exceeded» itself hangs on it, there
is no fact (`mixed-days`).

**A pay day is missed from the day after it.** Until then its money may still
come, and the figure is for today.

**The plan of the period** (`planProgress`) may differ from the Planned monthly
outgo. A charge counts by its own day, if the Expense was active on it. A yearly
payment is planned in full in the period it is charged in and by its twelfth in
any other. Budgets, and Expenses with no day, count whole while active today, by
the one rule of the plan. An amount edited in the middle of the period applies
to all of it: the app keeps no earlier version, and the plan is what the person
says it is now.

**The figures are true for a day**, the one of the oldest balance among the
Spending accounts. The pace is compared on that day, and a charge dated after it
is still ahead.

**Free is never more than there is.** It is the smaller of what the plan leaves
and what the Spending accounts have over the charges before the next pay day.
Money that has not come is not counted. A charge that cannot have gone through,
because less has gone than was due, stays ahead.

**A plan only**, with the reason, when:

| Reason                                                                                    | What puts it right                       |
| ----------------------------------------------------------------------------------------- | ---------------------------------------- |
| `no-close`: no month closed in the app; one from the sheet has no balances                | close the month                          |
| `late-close`: the period is over                                                          | close the month                          |
| `old-balances`: a Spending account is old by the app's one rule                           | update the balances                      |
| `mixed-days`: whether the plan is exceeded hangs on a charge dated between two balances   | update the older ones                    |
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
    was first made, and so does an Asset given the day of the close later on.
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
