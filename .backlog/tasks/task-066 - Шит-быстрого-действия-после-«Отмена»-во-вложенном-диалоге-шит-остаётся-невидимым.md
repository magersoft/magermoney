---
id: TASK-066
title: >-
  Шит быстрого действия: после «Отмена» во вложенном диалоге шит остаётся
  невидимым
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T16:06:27Z'
updated_date: '2026-12-03T14:38:10Z'
labels:
  - web
  - ui
dependencies: []
references:
  - packages/ui/src/components
type: bug
ordinal: 64000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено в TASK-064. Когда внутри QuickActionSheet открывается AlertDialog (удаление записи остатка, удаление расхода в ExpenseSheet) и пользователь жмёт «Отмена», шит остаётся открытым, но невидимым: opacity 0, translateY 24px. Экран затемнён, выйти можно только по Escape или тапу по фону. Причина, по наблюдению агента: reka-ui переключает pointer-events у слоя шита при открытии и закрытии вложенной модалки, перерисовка заново накладывает стартовый стиль motion-v sheetUp.initial, а анимация повторно не запускается. Место правки — packages/ui QuickActionSheet.vue.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 После «Отмена» во вложенном диалоге шит снова видим и интерактивен
- [ ] #2 Поведение проверено и в RecordBalanceSheet, и в ExpenseSheet
- [ ] #3 Регрессионный тест ловит невидимый шит
<!-- AC:END -->
