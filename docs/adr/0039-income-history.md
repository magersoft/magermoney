# 0039 — Calendar income before and after the first Inflow

Status: proposed · 2026-12-30 · TASK-216

The import format accepts one RUB total per month and two exchange rates
per year. A monthly total can be zero. The format omits individual receipts
and their dates.
Keep one row per owner and first day of a month, with the three finished
totals and the annual quotes (RUB per USD, USD per EUR). A separate import
can distribute rounding cents so the months add up to the converted year.
The quotes explain the conversion without inferring rates from rounded totals.
Only the importer writes. Release the additive migration, then the read-only
API, then the screen. No existing client or server depends on these rows.

Build the history locally (ADR 0003). Any Inflow takes precedence over the
entire sheet month, since only the journal can explain sources and dates.
The expanded month shows the replaced amount as context while amounts are
visible. Deleting the last receipt restores the imported month. Use inflowValue for
each receipt and classify by the current source, including ended ones (ADR
0034). In a mixed year show the imported portion separately. These calendar
months have no bearing on the plan or the windows of ADR 0019.

A year appears on its first recorded month. Missing months in the sheet and
months before the first receipt are unknown. After both the last imported
month and the start of the journal, elapsed months without receipts count
as zero. Ignore future days. Average over known months including the current
month. Compare only adjacent, completed twelve-month years with a nonzero
baseline. A missing daily rate or unsupported sheet currency withholds every
sum that needs it, including the all-time total. Other figures stay readable.

An offline receipt may extend the requested range beyond a saved rates
response. Use a saved response covering each receipt day independently.
Never carry the last price over an uncovered gap. Same-currency receipts and
receipts with a sufficient realised rate still contribute. If a receipt names
an unknown source, refresh the list before classifying it.
