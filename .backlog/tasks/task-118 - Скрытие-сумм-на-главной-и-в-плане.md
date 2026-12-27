---
id: TASK-118
title: Скрытие сумм на главной и в плане
status: To Do
assignee: []
created_date: '2026-12-27T12:29:53Z'
updated_date: '2026-12-27T12:34:59Z'
labels:
  - phase-6
  - after-design
milestone: m-2
dependencies:
  - TASK-116
references:
  - docs/superpowers/specs/2026-12-27-phase-6-finish-design.md
  - docs/superpowers/plans/2026-12-27-phase-6-finish.md
ordinal: 116000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Домашние итоги и план можно прочитать по порядку строк, кольцам, статусам и геометрии даже без подписей. Скрытие должно исключать такие подсказки.

Спецификация §3. После принятия нового дизайна в затронутых экранах. Одна ветка task-118.

Общие файлы и возможные конфликты — apps/web/src/modules/{dashboard,plan,income,expenses,budgets}/ui/** кроме InflowSheet.vue, apps/web/src/locales/*.json, сцена главной.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 Для Dashboard и всех сегментов Plan проведены проверки §3 с разными наборами данных. Строки не сортируются по суммам, остаются даты и названия. Нет подсказок в статусах, SVG и доступном дереве.
- [ ] #2 Если есть WebGL, в скрытом режиме сцена не получает финансовую модель. Кадр очищается, цикл остановлен, запоздалая загрузка не рисует значения. Без сцены проверяется обычный интерфейс.
- [ ] #3 Проверены открытые формы дохода, расхода и бюджета, подтверждения и переходы между сегментами в RU и EN. InflowSheet принадлежит TASK-117.

<!-- AC:END -->
