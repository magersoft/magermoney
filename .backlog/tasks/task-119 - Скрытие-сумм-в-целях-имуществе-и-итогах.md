---
id: TASK-119
title: Скрытие сумм в целях, имуществе и итогах
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-27T12:29:55Z'
updated_date: '2026-12-27T16:19:00Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-116
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 117000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Итоги месяца и прогресс цели раскрывают суммы через форму графика, проценты и доступные описания.

Спецификация §3. После принятия нового дизайна в затронутых экранах. Одна ветка task-119.

Общие файлы и возможные конфликты — apps/web/src/modules/{goals,assets,savings,snapshots}/ui/**, apps/web/src/locales/*.json, сцены накоплений.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Тесты охватывают Goal, привязку Account, Asset, историю оценок, Итоги, обычный и legacy Snapshot, предварительный просмотр и повторное закрытие.
- [ ] #2 При скрытии нет столбцов, направления, значений шкал, долей, комментариев, скрытых подписей и следов старого кадра сцены. Даты и названия доступны.
- [ ] #3 Завершить финансовое действие можно только после явного раскрытия. Смена языка и возврат назад не снимают маску.

<!-- AC:END -->
