---
id: TASK-096
title: 'Валюты: невыбранная звезда почти не видна'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T21:38:38Z'
updated_date: '2026-12-03T21:39:42Z'
labels:
  - web
  - a11y
dependencies: []
priority: low
type: bug
ordinal: 94000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-095 (комментарий в TASK-095). Невыбранная звезда главной валюты в CurrenciesPage.vue (класс text-muted-foreground/60) даёт 2,27:1 на светлом полотне. Звезда — единственное, что показывает, что строку можно сделать главной, поэтому ей нужно 3:1 (WCAG 1.4.11).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Невыбранная звезда даёт не меньше 3:1 на всех своих фонах в обеих темах
- [ ] #2 Выбранная и невыбранная звезда по-прежнему ясно различаются не только цветом
- [ ] #3 Тест фиксирует контраст невыбранной звезды
<!-- AC:END -->
