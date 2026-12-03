---
id: TASK-073
title: 'Шиты: крестик закрытия меньше 44px'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T15:26:03Z'
updated_date: '2026-12-03T15:29:43Z'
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

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. RED (packages/ui/test/sheet-content.test.ts): крестик SheetContent даёт цель 44px (size-11) и иконку size-5 с aria-hidden; «лицо» крестика (классы без позиционных) совпадает с крестиком QuickActionSheet. Плюс в apps/web/test/sheet-a11y.test.ts: крестик SheetFallback совпадает с крестиком шита на SheetContent (PeriodSheet). Убедиться, что падают из-за size-7/ghost-кнопки, а не из-за опечатки.
2. Живой RED: на 390x844 замерить getBoundingClientRect крестика и заголовков всех семи шитов с :close-label (MarkField, ManualRate, LinkAccount, AccountsFilter, Avatar, Period, Valuation) до правки — ожидается 28x28.
3. GREEN: в SheetContent.vue заменить Button ghost icon-sm на button с теми же классами, что у QuickActionSheet/SheetFallback (size-11, rounded-full, muted -> ink, hover surface-sunken, outline-фокус, XIcon size-5 aria-hidden), absolute top-3 right-2 — те же 12px/8px от угла панели, что у образцов. DialogClose и sr-only имя остаются.
4. Живой GREEN: те же замеры — крестик 44x44, заголовки не сдвинулись (координаты до/после совпадают), крестик не наезжает на заголовок; скриншоты.
5. ux-patterns MCP (touch target / close button), /impeccable аудит, lint + typecheck + test, money-invariants не нужен (нет сумм/дат/запросов).
<!-- SECTION:PLAN:END -->
