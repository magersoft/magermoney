# 0036 — A received payout changes expectations only

Status: accepted · 2026-12-29 · TASK-193 · extends 0033 and 0034

## Decision

Use the personal primary source with an upcoming payout. Without one,
choose the earliest upcoming personal payout, keeping source order for ties.
The source must be active on that date. Home counts calendar days. The cash
limit in the vessel also discounts receipts matched by the existing rules.
The period runs from close to close (0033). A pay day does not move a close.

A split payment can cover several pay days. The person picks the next date
on the schedule. Store the preceding scheduled day as a single nullable
date, paid_through. The shortcut advances by one day of the schedule. Two
parts on a short month's last date move together. Undo clears the cutoff.
Only changing the set of pay days resets it, even when an old client edits
the schedule. A source may end before the cutoff and owe nothing.

A cutoff says when to expect money. Only an Inflow records it. Before
advancing the cutoff, check for missing payouts since the last close, or
the most recent past pay day without a close. Resolve one past day at a
time by recording a receipt or explicitly saying that payment never came.
After either answer, run the same check again. The conversation keeps the
absent dates until it ends. They are never stored as money.

For the requested advance, an unused recent receipt is sufficient. A
receipt already matched to the last pay day must cover that share and all
the scheduled shares through the selected cutoff in the same currency.
Otherwise ask whether to record money or confirm it is already included.
A single transfer can therefore cover several dates even on a pay day.
A covered day does not become overdue when it passes.

Monthly income, balances and closed months stay as recorded. Removing a
cutoff leaves receipts alone. Undo in the toast for a new receipt also
restores the prior cutoff if that write set one. The creation response
carries the previous date and the resulting source version. Under both
locks, a later change refuses the whole undo. Ordinary receipt deletion
leaves the schedule alone. The countdown and nextPayday use the schedule
and explicit cutoff. A missing-payment reminder must also check receipts.

Deploy the column first, then the API, then the web client. A separate
mark is a versioned edit (0031). A receipt with a cutoff is one queued
write and one transaction (0008). Under the source lock, compare the set of
pay days and the prior cutoff the person saw. A rename or an earlier queued
receipt with the expected cutoff can proceed. Reject a competing schedule
or mark and retain the chosen next date for correction. Accept queued writes
from older clients using their original version check.
