---
id: TASK-103
title: 'Цели и активы: строки списков снова элементы списка'
status: Done
assignee:
  - '@claude'
created_date: '2026-12-22T09:17:40Z'
updated_date: '2026-12-22T09:19:04Z'
labels:
  - web
  - a11y
dependencies: []
ordinal: 101000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Списки целей (GoalsSegment) и активов (AssetsSegment) оборачивают строки в `<Motion tag="li">`. motion-v не знает пропа `tag` (у него `as`), поэтому каждая строка рендерится как `<div tag="li">` внутри `<ul>`. Скринридер не видит элементов списка и не может их сосчитать — нарушение WCAG 1.3.1 (уровень A) на используемых экранах. Найдено агентом TASK-101, который исправил то же самое в бюджетах.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Дети списка целей и списка активов — элементы li, это проверяет тест
- [x] #2 Нигде в apps/web не осталось Motion с пропом tag
- [x] #3 bun run lint, bun run typecheck и bun run test проходят
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Тесты: в GoalsSegment.test.ts и AssetsSegment.test.ts проверить, что дети ul — LI (должны упасть: сейчас DIV).
2. Заменить tag="li" на as="li" в GoalsSegment.vue и AssetsSegment.vue.
3. Прогнать тесты, lint, typecheck; закоммитить.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Тесты в GoalsSegment.test.ts и AssetsSegment.test.ts сначала упали с [DIV] вместо [LI], после замены tag→as прошли. Кроме двух списков, ещё четыре Motion с tag="div" (SavingsPage, PlanPage, ExpensesSegment, IncomeSegment) переведены на as="div": они рендерились правильно, только оставляли лишний атрибут tag в DOM. grep по apps/web/src и packages/ui/src: Motion с пропом tag не осталось. bunx turbo run lint typecheck test --filter=@magermoney/web: 4/4, 125 файлов и 1005 тестов. Коммит 82f5a48.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Строки списков целей и активов снова элементы li: motion-v читает проп as, а не tag, поэтому раньше каждая строка рендерилась как div внутри ul, и скринридер не видел элементов списка (WCAG 1.3.1). Остальные Motion с tag="div" тоже переведены на as. Проверено тестами на структуру списков и полным прогоном web.
<!-- SECTION:FINAL_SUMMARY:END -->
