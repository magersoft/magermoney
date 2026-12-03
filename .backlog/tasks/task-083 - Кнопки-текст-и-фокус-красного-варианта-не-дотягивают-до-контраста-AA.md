---
id: TASK-083
title: 'Кнопки: текст и фокус красного варианта не дотягивают до контраста AA'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T19:49:14Z'
updated_date: '2026-12-03T19:50:20Z'
labels:
  - ui
  - a11y
dependencies: []
references:
  - docs/design/direction.md
  - packages/ui/src/components/ui/button/index.ts
priority: medium
type: bug
ordinal: 81000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-080 при аудите /impeccable. Текст destructive-варианта кнопки (buttonVariants в packages/ui/src/components/ui/button/index.ts: text-destructive на bg-destructive/10 поверх подвала bg-muted/50) даёт 3,99:1 в светлой теме и 3,28:1 в тёмной; при 14 px/500 нужно 4,5:1 (WCAG 1.4.3 AA). Это «Удалить» в GoalPage и AssetPage и «Выйти» в SettingsPage. Кольцо фокуса этого варианта (focus-visible:ring-destructive/20, в тёмной /40) поверх розовой заливки почти не видно. Основной вариант (bg-primary, белый текст) — 4,499:1, ровно на пороге в обеих темах. Замер агента: композиция вычисленных цветов на canvas и пиксель снимка Chromium.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Текст красного варианта кнопки даёт не меньше 4,5:1 на всех фонах, где он стоит, в светлой и тёмной темах
- [ ] #2 Кольцо фокуса красного варианта заметно: не меньше 3:1 к соседним цветам (WCAG 1.4.11)
- [ ] #3 Основной вариант кнопки проходит 4,5:1 с запасом, а не на пороге
- [ ] #4 Тест или скрипт фиксирует контраст этих пар цветов
<!-- AC:END -->
