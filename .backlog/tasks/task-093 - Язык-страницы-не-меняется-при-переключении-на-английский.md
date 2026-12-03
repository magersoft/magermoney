---
id: TASK-093
title: Язык страницы не меняется при переключении на английский
status: To Do
assignee: []
created_date: '2026-12-03T21:04:27Z'
labels:
  - web
  - a11y
dependencies: []
priority: medium
type: bug
ordinal: 91000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Нашёл агент TASK-091 (комментарий в TASK-091). В apps/web/index.html прописано <html lang="ru">, и при смене языка в настройках атрибут остаётся ru. Экранная читалка читает английский интерфейс русским голосом на всех экранах; это WCAG 3.1.1 (уровень A). Язык интерфейса задаёт vue-i18n (apps/web/src/app/i18n).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Атрибут lang у страницы совпадает с языком интерфейса при старте и сразу после переключения языка
- [ ] #2 Тест фиксирует lang после смены языка
<!-- AC:END -->
