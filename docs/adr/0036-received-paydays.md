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
the most recent past pay day without a close. Ask the person to record the
receipt or confirm the payout did not happen. Otherwise, when no receipt
has been recorded since the previous pay day, open the same sheet with the
chosen next date. Leaving the sheet saves neither. A covered day does not
become overdue when it passes.

Monthly income, balances and closed months stay as recorded. Undo restores
the expectation independently of receipts. No estimate automatically marks
anything. The countdown and nextPayday use the schedule and explicit cutoff.
A reminder about missing money must also check receipts for that source.

Deploy the column first, then the API, then the web client. A separate
mark is a versioned edit (0031). A receipt with a cutoff is one queued
write and one transaction (0008). Under the source lock, compare the set of
pay days and the prior cutoff the person saw. A rename or an earlier queued
receipt with the expected cutoff can proceed. Reject a competing schedule
or mark and retain the chosen next date for correction. Accept queued writes
from older clients using their original version check.
