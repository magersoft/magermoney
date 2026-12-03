---
id: TASK-069
title: 'Движение: пресеты не уважают prefers-reduced-motion'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T14:58:11Z'
updated_date: '2026-12-03T15:03:55Z'
labels:
  - ui
  - a11y
  - motion
dependencies: []
references:
  - packages/ui/src/motion/presets.ts
type: bug
ordinal: 67000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Найдено в TASK-066. Пресеты из packages/ui/src/motion, у которых transform задан строкой, не деградируют через MotionConfig: при включённом «Уменьшить движение» шит быстрого действия всё равно выезжает на 24px, и так же ведут себя остальные пресеты. Для людей, которых укачивает от анимации, это прямой вред, а docs/design/direction.md обещает спокойное движение.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 При prefers-reduced-motion ни один пресет не сдвигает и не масштабирует элементы, остаётся только смена прозрачности или ничего
- [ ] #2 Тест проверяет пресеты в режиме уменьшенного движения
<!-- AC:END -->
