---
id: TASK-080
title: 'Диалоги подтверждения: кнопки ниже 44 px на телефоне'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T19:36:02Z'
updated_date: '2026-12-03T19:39:38Z'
labels:
  - ui
  - a11y
dependencies: []
references:
  - packages/ui/src/components/ui/alert-dialog
priority: medium
type: bug
ordinal: 78000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-075. Кнопки AlertDialog в packages/ui по умолчанию 31 px в высоту на телефоне, и так во всех диалогах подтверждения приложения: удаление записи остатка, удаление целей и активов, выход с неотправленными записями. WCAG 2.5.8 (AA, 24 px) это проходит, но в приложении принят размер касания 44 px (TASK-073 так же увеличила крестик шитов).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Кнопки действия и отмены во всех AlertDialog приложения на телефоне не ниже 44 px
- [ ] #2 Вид диалогов на широком экране не меняется без причины
- [ ] #3 Тест фиксирует размер касания кнопок AlertDialog
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Причина: правило касаний в packages/ui/src/styles/index.css (@media pointer: coarse → min-height 2.75rem) ловит только [data-slot=button]; AlertDialogAction/Cancel рисуют buttonVariants с data-slot alert-dialog-action/-cancel, поэтому остаются h-8.
2. TDD: новый packages/ui/test/alert-dialog.test.ts — открыть AlertDialog с Action и Cancel; ждать pointer-coarse:min-h-11 на обеих кнопках при любом size, и что под мышью высота кнопки прежняя (никакого безусловного min-h/h сверх варианта). Убедиться, что тест красный из-за отсутствия класса.
3. Правка: в AlertDialogAction.vue и AlertDialogCancel.vue класс pointer-coarse:min-h-11 вместо пустой строки в cn() — тот же приём, что SegmentedControl/CurrencySwitch (utility-слой побеждает base, на мыши вид прежний).
4. Пройти все 9 диалогов в apps/web (AccountDetail, RecordBalance, Expense, IncomeSource, Budget×2, Goal, Asset, Settings sign-out): никто не передаёт class, который перебьёт размер.
5. Живая проверка в своём Playwright на порту 5182: высота кнопок 44 px при pointer: coarse и 32 px при мыши на широком экране.
6. ux-patterns (pattern_advisor/get_pattern/check_accessibility/review_code) по диалогу подтверждения, /impeccable аудит, lint/typecheck/test, /git-commit, финализация.
<!-- SECTION:PLAN:END -->
