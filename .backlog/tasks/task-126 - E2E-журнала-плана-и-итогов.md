---
id: TASK-126
title: E2E журнала, плана и итогов
status: To Do
assignee: []
created_date: '2026-12-27T12:30:23Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-114
  - TASK-117
  - TASK-118
  - TASK-119
  - TASK-122
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 124000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

После изменения экранов доказать, что журнал и расчёты продолжают совпадать с независимо подготовленными ожиданиями.

Спецификация §6.2–6.3. После принятия нового дизайна в затронутых экранах. Одна ветка task-126.

Общие файлы и возможные конфликты — apps/web/e2e/{journal,plan,month-close}.spec.ts, apps/web/e2e/fixtures/**.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Chromium проходит создание и исправление Balance entry, межвалютный Transfer, зачисление Inflow и ограничения на изменение старых записей. Смена Display currency и отсутствие Rate проверены после reload.
- [ ] #2 Проверены Expense, Budget, Goal с источником средств и Asset. План и капитал сверены с независимым расчётом без float для денег.
- [ ] #3 Ручное закрытие, повтор с комментарием, исключение Asset из Snapshot и ограничения истории проверены на главной и в Итогах. Прежний сценарий Month close сохранён.

<!-- AC:END -->
