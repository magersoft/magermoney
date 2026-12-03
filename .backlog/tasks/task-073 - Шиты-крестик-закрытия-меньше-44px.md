---
id: TASK-073
title: 'Шиты: крестик закрытия меньше 44px'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T15:26:03Z'
updated_date: '2026-12-03T15:27:02Z'
labels:
  - ui
  - a11y
dependencies: []
references:
  - packages/ui/src/components/sheet/SheetContent.vue
type: bug
ordinal: 71000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено в TASK-071. Крестик в packages/ui SheetContent.vue — 28px (size-7), а docs/design/direction.md требует минимум 44px на касание; у QuickActionSheet и SheetFallback крестики уже 44px. Касается семи шитов приложения: по маленькой цели на телефоне легко промахнуться.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Зона касания крестика SheetContent не меньше 44×44px, видимая иконка может остаться прежнего размера
- [ ] #2 Крестики всех шитов выглядят и ведут себя одинаково
- [ ] #3 Тест проверяет размер зоны касания
<!-- AC:END -->
