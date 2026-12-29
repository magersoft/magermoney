# 0036 — A received payout changes expectations only

Status: proposed · 2026-12-29 · TASK-193 · extends 0033 and 0034

## Decision

Use the active personal primary source with an upcoming payout. Without one,
choose the earliest upcoming payout among active personal sources, keeping
source order for ties. Home counts calendar days. The cash limit in the vessel
also discounts receipts already matched by the existing rules. The period
itself still runs from close to close (0033). A pay day does not move a close.

A split payment can also cover several pay days. The person picks the next
date on the schedule. Store the preceding scheduled day as a single nullable
date, paid_through. The shortcut advances by one day of the schedule. Two
parts on a short month's last date move together. Undo clears the cutoff.
A changed set of pay days resets it, even if an old client edits the schedule.
A rename or a reordered list of days keeps it. Deploy the column first.

Only expectations change. Monthly income, actual receipts, balances and
closed months stay as recorded. Undo restores the expectation independently
of receipts. No estimate automatically marks anything. A mark made with a
receipt is opt-in. The queue keeps the owner's intent and the source version
(0008, 0031). A competing schedule or mark must not be overwritten silently.
