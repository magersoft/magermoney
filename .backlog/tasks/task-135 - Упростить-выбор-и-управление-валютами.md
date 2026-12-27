---
id: TASK-135
title: Упростить выбор и управление валютами
status: To Do
assignee: []
created_date: '2026-12-27T12:49:45Z'
labels:
  - redesign
  - после дизайна
milestone: m-3
dependencies:
  - TASK-133
references:
  - docs/design/ux-redesign-plan-2026-12.md
  - docs/design/direction.md
ordinal: 133000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Находки N-3, N-4. Оставить в строке читаемое название, код и одно очевидное действие. Разделить выбор для показа, назначение по умолчанию, порядок и отключение.

После дизайна. Внешняя зависимость — принятое направление design-direction и доступная в базе реализация затронутых образцов. Ветка task-135. После шапки TASK-133. Согласовать формат с TASK-109, переиспользовать в TASK-122 до сборки шага валют.

Общие файлы и возможные конфликты — modules/currencies/ui/CurrenciesPage, modules/currencies/ui/use-drag-reorder.ts, modules/rates/ui/CurrencySwitch, test/CurrenciesPage.test.ts, apps/web/src/locales/{ru,en}.json и тесты этих экранов.

Источник — ux-audit a95a1cc, docs/design/ux-audit-2026-12.md. Правила проверки и порядок с фазой 6 — в приложенной карте.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [ ] #1 N-3. На 320 названия валют читаются полностью, включая длинные RU и EN. У каждого значка понятное назначение и доступное имя. Вторичные действия открываются отдельно.
- [ ] #2 N-4. Замерить реальную зону касания выбора и соседних действий, минимум 44×44 CSS px. Касание края выбора не отключает валюту. Управление доступно клавиатурой.
- [ ] #3 Проверить изменение порядка, выбор по умолчанию, ограничение Reporting currencies и отказ для валюты в использовании. Повторное открытие сохраняет настройки.

<!-- AC:END -->
