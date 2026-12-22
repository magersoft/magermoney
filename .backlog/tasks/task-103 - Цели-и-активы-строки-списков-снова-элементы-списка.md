---
id: TASK-103
title: 'Цели и активы: строки списков снова элементы списка'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-22T09:17:40Z'
updated_date: '2026-12-22T09:17:49Z'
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
- [ ] #1 Дети списка целей и списка активов — элементы li, это проверяет тест
- [ ] #2 Нигде в apps/web не осталось Motion с пропом tag
- [ ] #3 bun run lint, bun run typecheck и bun run test проходят
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Тесты: в GoalsSegment.test.ts и AssetsSegment.test.ts проверить, что дети ul — LI (должны упасть: сейчас DIV).
2. Заменить tag="li" на as="li" в GoalsSegment.vue и AssetsSegment.vue.
3. Прогнать тесты, lint, typecheck; закоммитить.
<!-- SECTION:PLAN:END -->
