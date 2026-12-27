---
id: TASK-119
title: Скрытие сумм в целях, имуществе и итогах
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-27T12:29:55Z'
updated_date: '2026-12-27T16:33:00Z'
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
- [x] #1 Тесты охватывают Goal, привязку Account, Asset, историю оценок, Итоги, обычный и legacy Snapshot, предварительный просмотр и повторное закрытие.
- [x] #2 При скрытии нет столбцов, направления, значений шкал, долей, комментариев, скрытых подписей и следов старого кадра сцены. Даты и названия доступны.
- [x] #3 Завершить финансовое действие можно только после явного раскрытия. Смена языка и возврат назад не снимают маску.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Проверки: Vitest web 1913/1913, ui 735/735, lint, lint:boundaries-check, typecheck; e2e на собранном PWA: amounts-hidden.spec.ts 20/20 (10 сценариев в Chromium и WebKit), month-close.spec.ts 1/1. Критерии 1 и 2: test/savings-amounts-hidden.test.ts рисует 12 экранов на четырёх наборах данных в RU и EN, скрытые страницы совпадают; сцена закрытого месяца сравнивается по снимку в e2e. Критерий 3: там же (восемь действий, смена языка, шаги закрытия и назад) и сценарий пересъёмки в e2e. Двенадцать своих поломок, все пойманы. Полный e2e не запускался, он делается при слиянии. Движок сцены не менялся.
<!-- SECTION:NOTES:END -->
