---
id: TASK-080
title: 'Диалоги подтверждения: кнопки ниже 44 px на телефоне'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T19:36:02Z'
updated_date: '2026-12-03T19:39:19Z'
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
