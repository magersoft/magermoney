# 0038 — Essentials is an expense category

Status: accepted · 2026-12-29 · TASK-202 · revises TASK-195

## Context

Marking rent as essential left it in Other. The mark added a subtotal under
the ring, so the owner saw two ways to group one expense and could only
move it with one of them. The owner chose the category alone.

## Decision

An expense belongs to one category. The form, quick entry and move picker
offer Essentials, Subscriptions and Other even before those categories
exist. A matching name, ignoring case, uses the existing category. Saving
the expense or confirming a move creates a missing category in the same
transaction. Closing the form creates nothing. The Russian name for Other
is «Прочее», as in the spreadsheet import. If the person already chose the
older suggestion «Остальное», keep it and omit the extra suggestion.

Check suggestions against both interface languages. Keep the saved spelling
and id even when the device uses the other language. The two shortcuts under
the field still select Essentials and Subscriptions after creation. If another
device creates the selected destination first, the refreshed move picker
keeps that category selected for the next press.

On creation the API gives «Обязательные» or “Essentials” the default
position 999 999, just before manual positions starting at 1 000 000.
This works for direct creation, saving an expense and moving a selection.
A manual reorder or a return to sorting by total replaces that position.
Renaming a category keeps its position. No name affects the calculation.

## Consequences

The category total takes the place of the old subtotal. Moving an expense
leaves the plan and its remainder unchanged. There is no cross-category
essential total in the domain or web read models.

Keep the database column, the DTO field and the write schemas for older
clients and requests already in flight (ADRs 0009 and 0031). New expenses
send the existing default of false. Edits omit the field. A change to this
flag alone on an older device needs no second confirmation to delete the
expense. A change to the amount still does. No migration
moves, renames or reclassifies existing records. Inferring a category from
the old mark would discard a choice such as Housing or Subscriptions.
